import { useSwarmStore } from '../store/useSwarmStore.js';
import type { WeatherCellObs } from '../types/contracts.js';
import { IconAlert } from './Icons.js';

const CHART_WIDTH = 240;
const CHART_HEIGHT = 64;
const PAD_X = 6;
const PAD_Y = 6;

function buildPolylinePoints(values: readonly number[], maxVal: number): string {
  if (values.length === 0) return '';
  const usableW = CHART_WIDTH - PAD_X * 2;
  const usableH = CHART_HEIGHT - PAD_Y * 2;
  const safeMax = maxVal > 0 ? maxVal : 1;

  if (values.length === 1) {
    const val = values[0] ?? 0;
    const y = CHART_HEIGHT - PAD_Y - (val / safeMax) * usableH;
    return `${String(PAD_X)},${y.toFixed(1)} ${String(CHART_WIDTH - PAD_X)},${y.toFixed(1)}`;
  }

  return values
    .map((val, idx) => {
      const x = PAD_X + (idx / (values.length - 1)) * usableW;
      const y = CHART_HEIGHT - PAD_Y - (val / safeMax) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function buildAreaPoints(values: readonly number[], maxVal: number): string {
  const line = buildPolylinePoints(values, maxVal);
  if (line.length === 0) return '';
  const bottomY = (CHART_HEIGHT - PAD_Y).toFixed(1);
  return `${String(PAD_X)},${bottomY} ${line} ${String(CHART_WIDTH - PAD_X)},${bottomY}`;
}

export function WeatherCharts() {
  const snapshot = useSwarmStore((s) => s.snapshot);

  const weatherCells = snapshot?.weatherCells ?? [];
  const riverObs = snapshot?.riverObs ?? null;
  const isStale = weatherCells.some((c) => c.stale === true) || riverObs?.stale === true;

  const cellsWithHourly = weatherCells.filter(
    (c): c is WeatherCellObs & { hourlyRainMm: number[] } =>
      Array.isArray(c.hourlyRainMm) && c.hourlyRainMm.length > 0,
  );

  const rainSeries: number[] = [];
  if (cellsWithHourly.length > 0) {
    const maxLen = Math.max(...cellsWithHourly.map((c) => c.hourlyRainMm.length));
    for (let i = 0; i < maxLen; i += 1) {
      let peak = 0;
      for (const cell of cellsWithHourly) {
        const val = cell.hourlyRainMm[i] ?? 0;
        if (val > peak) peak = val;
      }
      rainSeries.push(peak);
    }
  }

  const rainMax = rainSeries.length > 0 ? Math.max(...rainSeries, 10) : 10;
  const rainPeak = rainSeries.length > 0 ? Math.max(...rainSeries) : 0;
  const rainLatest = rainSeries[0] ?? 0;

  const ratioSeries = riverObs?.dailyRatios ?? [];
  const currentRatio = riverObs?.dischargeRatio ?? 0;
  const ratioMax =
    ratioSeries.length > 0 ? Math.max(...ratioSeries, currentRatio, 2) : Math.max(currentRatio, 2);
  const ratioPeak = ratioSeries.length > 0 ? Math.max(...ratioSeries) : currentRatio;

  const rainPolyline = buildPolylinePoints(rainSeries, rainMax);
  const rainArea = buildAreaPoints(rainSeries, rainMax);
  const ratioPolyline = buildPolylinePoints(ratioSeries, ratioMax);
  const ratioArea = buildAreaPoints(ratioSeries, ratioMax);

  return (
    <section
      aria-label="Hydrometeorological Forecast Charts"
      style={{ display: 'grid', gap: '0.6rem' }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
        }}
      >
        <h3
          style={{
            margin: 0,
            fontSize: '0.82rem',
            fontWeight: 700,
            color: 'var(--text-secondary)',
          }}
        >
          Hydromet Telemetry
        </h3>
        {isStale ? (
          <span className="badge badge-warn" title="Cached Open-Meteo telemetry may be stale">
            <IconAlert size={12} />
            stale: true
          </span>
        ) : null}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '0.6rem',
        }}
      >
        <div
          style={{
            background: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.5rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '0.75rem',
              marginBlockEnd: '0.3rem',
              color: 'var(--text-secondary)',
            }}
          >
            <span>48h Precipitation</span>
            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--status-info)' }}>
              Peak {rainPeak.toFixed(1)} mm/h
            </span>
          </div>

          <svg
            role="img"
            viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
            width="100%"
            height={CHART_HEIGHT}
            style={{ display: 'block', overflow: 'visible' }}
          >
            <title>48-hour Precipitation Forecast</title>
            <desc>
              {rainSeries.length > 0
                ? `Hourly peak precipitation across ${String(weatherCells.length)} Hyderabad weather cells. Current: ${rainLatest.toFixed(1)} mm/h, peak: ${rainPeak.toFixed(1)} mm/h over ${String(rainSeries.length)} intervals.`
                : 'No 48-hour hourly precipitation forecast data available.'}
            </desc>
            <line
              x1={PAD_X}
              y1={CHART_HEIGHT - PAD_Y}
              x2={CHART_WIDTH - PAD_X}
              y2={CHART_HEIGHT - PAD_Y}
              stroke="var(--border-subtle)"
              strokeWidth={1}
            />
            {rainSeries.length > 0 ? (
              <>
                <polygon points={rainArea} fill="rgba(56, 189, 248, 0.16)" />
                <polyline
                  fill="none"
                  stroke="var(--status-info)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={rainPolyline}
                />
              </>
            ) : (
              <text
                x={CHART_WIDTH / 2}
                y={CHART_HEIGHT / 2}
                textAnchor="middle"
                fill="var(--text-muted)"
                fontSize="10"
              >
                No forecast data
              </text>
            )}
          </svg>
        </div>

        <div
          style={{
            background: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.5rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '0.75rem',
              marginBlockEnd: '0.3rem',
              color: 'var(--text-secondary)',
            }}
          >
            <span>GloFAS 7-Day Discharge</span>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                color: currentRatio >= 5 ? 'var(--status-crit)' : 'var(--status-warn)',
              }}
            >
              {riverObs ? `${currentRatio.toFixed(2)}x` : 'N/A'}
            </span>
          </div>

          <svg
            role="img"
            viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
            width="100%"
            height={CHART_HEIGHT}
            style={{ display: 'block', overflow: 'visible' }}
          >
            <title>GloFAS 7-Day River Discharge Ratio</title>
            <desc>
              {riverObs
                ? `Musi river station ${riverObs.stationId} current discharge ratio is ${currentRatio.toFixed(2)} times median. 7-day peak ratio: ${ratioPeak.toFixed(2)}x.`
                : 'No GloFAS river discharge telemetry available.'}
            </desc>
            <line
              x1={PAD_X}
              y1={CHART_HEIGHT - PAD_Y}
              x2={CHART_WIDTH - PAD_X}
              y2={CHART_HEIGHT - PAD_Y}
              stroke="var(--border-subtle)"
              strokeWidth={1}
            />
            {ratioSeries.length > 0 ? (
              <>
                <polygon points={ratioArea} fill="rgba(251, 146, 60, 0.16)" />
                <polyline
                  fill="none"
                  stroke="var(--status-warn)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={ratioPolyline}
                />
              </>
            ) : (
              <text
                x={CHART_WIDTH / 2}
                y={CHART_HEIGHT / 2}
                textAnchor="middle"
                fill="var(--text-muted)"
                fontSize="10"
              >
                No river data
              </text>
            )}
          </svg>
        </div>
      </div>

      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textAlign: 'end' }}>
        <a
          href="https://open-meteo.com/"
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: 'var(--accent-primary)', textDecoration: 'underline' }}
        >
          Weather data by Open-Meteo.com
        </a>
      </div>
    </section>
  );
}
