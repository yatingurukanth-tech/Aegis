# AEGIS SWARM — Deployment Guide

Concise runbook for building and deploying the **AEGIS SWARM** autonomous emergency response and supply chain coordination platform via Docker (`Dockerfile`) to Google Cloud Run (`asia-south1` or `us-central1`) or container hosts.

---

## 1. Prerequisites & GCP Setup

1. **Authenticate & select project:**
   ```bash
   gcloud auth login
   gcloud config set project <PROJECT_ID>
   ```
2. **Enable required APIs:**
   ```bash
   gcloud services enable \
     run.googleapis.com \
     cloudbuild.googleapis.com \
     secretmanager.googleapis.com \
     firestore.googleapis.com
   ```
3. **Billing Budget Alert (Recommended):**
   - In GCP Console → **Billing → Budgets & alerts**, create a budget alert (e.g., \$10–\$25 threshold with 50% / 90% / 100% email notifications) before enabling public traffic.
   - Cloud Run is capped at `--max-instances 2` in `scripts/deploy.sh` to bound costs.

---

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:387ae7aaed5972c1d798108639b5ff2480caa0e1c284a3108a1e8f2adf1e2bec -->

## 2. Persistence Status

Sessions and the default budget store are in memory. The deployment script currently sets `PERSISTENCE=firestore`, but this is a configuration hook: a Firestore adapter has not been implemented. The health response reports the configured value and does not prove a Firestore connection. Expect session and budget state to be lost on process restart.

The planned Firestore setup, ADC access and write limits are described in [ADR-002](ADR.md#adr-002-firestore-via-adc-with-memory-fallback). Implement and verify that adapter before relying on durable state.

<!-- /coderabbit-ai-generated:v1 -->

---

## 3. Secret Manager Setup

Create the four required secrets (`cf-token`, `cf-account`, `gemini-key`, `maps-key`) in Secret Manager:

```bash
printf '%s' "<CLOUDFLARE_API_TOKEN>" | gcloud secrets create cf-token --data-file=-
printf '%s' "<CLOUDFLARE_ACCOUNT_ID>" | gcloud secrets create cf-account --data-file=-
printf '%s' "<GEMINI_API_KEY>" | gcloud secrets create gemini-key --data-file=-
printf '%s' "<MAPS_API_KEY>" | gcloud secrets create maps-key --data-file=-
```

Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on each secret (or at the project level).

---

## 4. Local Docker Build & Smoke Test

Build and run the production multi-stage container locally:

```bash
docker build -t aegis-swarm .
docker run --rm -p 8080:8080 -e PORT=8080 aegis-swarm
```

In another terminal, verify the local container:

```bash
curl -fsS http://localhost:8080/healthz
curl -fsS http://localhost:8080/api/config
```

---

## 5. Deploy to Cloud Run

Run the deployment script (defaults to `REGION=asia-south1`; override with `REGION=us-central1 ./scripts/deploy.sh`):

```bash
chmod +x scripts/deploy.sh
./scripts/deploy.sh
```

Or run `gcloud run deploy` directly:

```bash
gcloud run deploy aegis-swarm \
  --source . \
  --region "${REGION:-asia-south1}" \
  --allow-unauthenticated \
  --max-instances 2 \
  --concurrency 60 \
  --memory 512Mi \
  --cpu 1 \
  --timeout 3600 \
  --set-env-vars NODE_ENV=production,MAP_PROVIDER=auto,PERSISTENCE=firestore \
  --set-secrets CLOUDFLARE_API_TOKEN=cf-token:latest,GEMINI_API_KEY=gemini-key:latest,MAPS_API_KEY=maps-key:latest,CLOUDFLARE_ACCOUNT_ID=cf-account:latest
```

---

## 6. Deployment Record & Smoke Test Verification

- **Deployed Service URL:** `https://aegis-cuyy.onrender.com` (Docker Web Service, `Dockerfile`)
- **Endpoints:** `/demo` · `/live` · `/healthz` · `/api/config`
- **Date / Operator:** 2026-12-10

### Verification Checklist

- [x] `GET /healthz` returns `200 OK` with `"status":"ok"`
- [x] `GET /api/config` returns `200 OK` with expected runtime config
- [x] `GET /demo` loads the UI and runs the scripted Hyderabad cloudburst simulation
- [x] `GET /live` loads the UI with live Open-Meteo / GloFAS data
