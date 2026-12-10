import type { Agent, AgentContext } from '../bus/messageBus.js';
import { polylineIntersectsPolygon } from '../geo/polygon.js';
import { planFulfillment, reserveStock, type HazardExposure } from '../inventory/ledger.js';
import type { Answer, DecisionRequest, QuestionSpec } from '../schemas/decision.js';
import type { PurchaseOrder, ReliefRequest } from '../schemas/domain.js';
import type { AgentEvent } from '../schemas/events.js';
import type { WorldSnapshot } from '../schemas/world.js';
import { newId } from '../utils/id.js';

const BROKER_POLICY =
  'Select the best relief supply fulfillment plan across Hyderabad depots balancing ETA, fill percentage, and flood hazard exposure.';

const URGENCY_CRITERIA = ['Routine', 'Elevated', 'Urgent', 'Life-critical'];

export class BrokerAgent implements Agent {
  readonly id = 'broker' as const;
  readonly name = 'Supply & Inventory Broker';

  private readonly handledRequests = new Set<string>();

  async onEvent(event: AgentEvent, ctx: AgentContext): Promise<void> {
    if (event.type === 'order.requested') {
      const reqId = event.payload.requestId;
      if (typeof reqId === 'string') {
        const world = ctx.getWorld();
        const req = world.requests.find((r) => r.id === reqId);
        if (req !== undefined) {
          await this.planRequest(req, world, ctx, event.id);
        }
      }
    } else if (event.type === 'hazard.cleared') {
      // Re-evaluate previously held requests now that a flood corridor cleared
      const world = ctx.getWorld();
      const heldReqIds = new Set(
        world.orders
          .filter((o) => o.status === 'held' && o.lines.length === 0)
          .map((o) => o.requestId),
      );
      for (const req of world.requests) {
        if (req.status === 'pending' && heldReqIds.has(req.id)) {
          this.handledRequests.delete(req.id);
          await this.planRequest(req, ctx.getWorld(), ctx, event.id);
        }
      }
    }
  }

  async onTick(world: WorldSnapshot, ctx: AgentContext): Promise<void> {
    for (const req of world.requests) {
      if (
        (req.status === undefined || req.status === 'pending') &&
        !this.handledRequests.has(req.id)
      ) {
        await this.planRequest(req, world, ctx);
      }
    }
  }

  private async planRequest(
    request: ReliefRequest,
    world: WorldSnapshot,
    ctx: AgentContext,
    parentEventId?: string,
  ): Promise<void> {
    if (this.handledRequests.has(request.id)) return;
    this.handledRequests.add(request.id);

    const camp = world.camps.find((c) => c.id === request.campId);
    if (camp === undefined) return;

    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'evaluating',
        updatedSim: world.simTimeS,
      },
    });

    const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
    const exposureFn = (depotId: string): HazardExposure => {
      const depot = world.depots.find((d) => d.id === depotId);
      if (depot === undefined || activeHazards.length === 0) return 'none';
      const hit = activeHazards.some((h) =>
        polylineIntersectsPolygon([depot.loc, camp.loc], h.polygon),
      );
      return hit ? 'high' : 'none';
    };

    const { candidates, backordered } = planFulfillment(request, world.depots, camp, exposureFn);

    if (candidates.length === 0) {
      ctx.dispatch({
        type: 'update_request_status',
        requestId: request.id,
        status: 'backordered',
      });
      ctx.dispatch({
        type: 'update_agent_card',
        card: {
          id: this.id,
          name: this.name,
          status: 'idle',
          lastSummary: `Request ${request.id} backordered (no stock)`,
          updatedSim: world.simTimeS,
        },
      });
      return;
    }

    const criteria: Record<string, string> = {};
    for (const c of candidates) {
      criteria[c.id] =
        `${c.depots.join('+')} (${String(c.fillPct)}% fill, ${String(c.etaMin)}m ETA, ${c.hazardExposure} risk)`;
    }
    criteria.hold_for_clearance = 'Hold fulfillment until flood corridor clears';

    const questions: Record<string, QuestionSpec> = {
      plan_choice: {
        type: 'choice',
        instructions: 'Choose the best feasible fulfillment plan for this relief request',
        criteria,
      },
      urgency: {
        type: 'score',
        instructions: 'Rate fulfillment urgency for this relief request',
        criteria: URGENCY_CRITERIA,
      },
    };

    const bestCandidate = candidates[0];
    if (bestCandidate === undefined) return;

    const urgencyLevel =
      request.priority === 'critical'
        ? 3
        : request.priority === 'high'
          ? 2
          : request.priority === 'normal'
            ? 1
            : 0;

    const ruleProbs: Record<string, number> = { hold_for_clearance: 0.05 };
    for (const c of candidates) {
      ruleProbs[c.id] = c.id === bestCandidate.id ? 0.85 : 0.05;
    }
    const urgencyProbs = [0.05, 0.05, 0.05, 0.05];
    urgencyProbs[urgencyLevel] = 0.85;

    const req: DecisionRequest = {
      purpose: 'broker',
      state: {
        policy: BROKER_POLICY,
        request: {
          camp: camp.id,
          priority: request.priority,
          items: request.items,
        },
        candidates: candidates.map((c) => ({
          id: c.id,
          depots: c.depots,
          eta_min: c.etaMin,
          fill_pct: c.fillPct,
          hazard_exposure: c.hazardExposure,
        })),
      },
      questions,
      safeDefaults: {
        plan_choice: 'hold_for_clearance',
        urgency: Math.max(urgencyLevel, 2),
      },
      rules: (): Record<string, Answer> => ({
        plan_choice: {
          type: 'choice',
          top: bestCandidate.id,
          probs: ruleProbs,
          confidence: 0.85,
        },
        urgency: {
          type: 'score',
          level: urgencyLevel,
          probs: urgencyProbs,
          confidence: 0.85,
        },
      }),
      sessionId: world.sessionId,
    };

    const decision = await ctx.decide(req);
    const planAns = decision.answers.plan_choice;
    const chosenId = planAns?.type === 'choice' ? planAns.top : bestCandidate.id;

    // Validate Clef choice against feasible candidates; if invalid or hold_for_clearance -> hold
    const chosen = candidates.find((c) => c.id === chosenId);
    if (chosen === undefined) {
      const heldOrder: PurchaseOrder = {
        id: newId('po'),
        requestId: request.id,
        campId: camp.id,
        lines: [],
        shortfall: request.items,
        rationale: `Held for clearance (${decision.provider})`,
        decisionId: decision.id,
        status: 'held',
      };
      ctx.dispatch({ type: 'upsert_order', order: heldOrder });
      ctx.dispatch({
        type: 'update_agent_card',
        card: {
          id: this.id,
          name: this.name,
          status: 'idle',
          lastSummary: `Held order for ${camp.name}`,
          lastDecisionId: decision.id,
          lastProvider: decision.provider,
          lastCached: decision.cached,
          lastLatencyMs: decision.latencyMs,
          lastConfidence: planAns?.confidence,
          updatedSim: ctx.getWorld().simTimeS,
        },
      });
      return;
    }

    // Reserve stock atomically in world depots, keeping only lines that actually reserved
    let currentWorld = ctx.getWorld();
    const reservedLines: PurchaseOrder['lines'] = [];
    for (const line of chosen.lines) {
      const depot = currentWorld.depots.find((d) => d.id === line.depotId);
      if (depot === undefined) continue;
      const res = reserveStock(depot, { [line.item]: line.qty });
      if (res.ok) {
        reservedLines.push(line);
        ctx.dispatch({ type: 'update_depot', depot: res.depot });
        currentWorld = ctx.getWorld();
      }
    }

    if (reservedLines.length === 0) {
      ctx.dispatch({
        type: 'update_request_status',
        requestId: request.id,
        status: 'backordered',
      });
      ctx.dispatch({
        type: 'update_agent_card',
        card: {
          id: this.id,
          name: this.name,
          status: 'idle',
          lastSummary: `Request ${request.id} backordered (stock reserved concurrently)`,
          lastDecisionId: decision.id,
          lastProvider: decision.provider,
          lastCached: decision.cached,
          lastLatencyMs: decision.latencyMs,
          lastConfidence: planAns?.confidence,
          updatedSim: currentWorld.simTimeS,
        },
      });
      return;
    }

    const reservedDepots = Array.from(new Set(reservedLines.map((l) => l.depotId)));
    const isSplit = reservedDepots.length > 1;
    if (isSplit) {
      ctx.dispatch({
        type: 'patch_kpis',
        patch: { splitOrdersCount: currentWorld.kpis.splitOrdersCount + 1 },
      });
    }

    let rationale = isSplit
      ? `Split fulfillment across ${reservedDepots.join(' & ')} (${String(chosen.fillPct)}% fill, ETA ${String(chosen.etaMin)} min) via ${decision.provider}.`
      : `Single-depot fulfillment from ${reservedDepots.join(', ')} (${String(chosen.fillPct)}% fill, ETA ${String(chosen.etaMin)} min) via ${decision.provider}.`;

    const draftOrder: PurchaseOrder = {
      id: newId('po'),
      requestId: request.id,
      campId: camp.id,
      lines: reservedLines,
      shortfall: chosen.shortfall,
      rationale,
      decisionId: decision.id,
      planId: chosen.id,
      etaMin: chosen.etaMin,
      fillPct: chosen.fillPct,
      status: backordered && reservedLines.length === 0 ? 'backordered' : 'planned',
    };

    if (ctx.brief?.generateOrderRationale !== undefined) {
      try {
        rationale = await ctx.brief.generateOrderRationale({
          order: draftOrder,
          request,
          provider: decision.provider,
          campName: camp.name,
          hazardExposure: chosen.hazardExposure,
        });
        draftOrder.rationale = rationale;
      } catch {
        // Keep deterministic template rationale on brief failure
      }
    }

    ctx.dispatch({ type: 'upsert_order', order: draftOrder });
    ctx.dispatch({
      type: 'update_request_status',
      requestId: request.id,
      status: 'planned',
    });

    const plannedEvt = ctx.emit({
      agent: this.id,
      type: 'order.planned',
      summary: `Planned ${draftOrder.id} for ${camp.name} (${chosen.depots.join(' + ')})`,
      payload: {
        orderId: draftOrder.id,
        requestId: request.id,
        split: isSplit,
        depots: chosen.depots,
      },
      parentId: parentEventId,
      decisionId: decision.id,
    });

    ctx.handoff({
      from: this.id,
      to: 'commander',
      reason: `PurchaseOrder ${draftOrder.id} ready for dispatch`,
      entityId: draftOrder.id,
      parentId: plannedEvt.id,
    });

    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'idle',
        lastSummary: `Planned ${draftOrder.id} (${String(chosen.fillPct)}% fill)`,
        lastDecisionId: decision.id,
        lastProvider: decision.provider,
        lastCached: decision.cached,
        lastLatencyMs: decision.latencyMs,
        lastConfidence: planAns?.confidence,
        updatedSim: ctx.getWorld().simTimeS,
      },
    });
  }
}
