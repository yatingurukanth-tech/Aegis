# AEGIS SWARM — Deployment Guide

Runbook for building and deploying **AEGIS SWARM** via Docker (`Dockerfile`) to Google Cloud Run (`asia-south1` or `us-central1`) or standard container platforms (e.g., Render Docker Web Service).

---

## 1. Prerequisites & GCP Setup

1. **Authenticate & select project:**
   ```bash
   gcloud auth login
   gcloud config set project <PROJECT_ID>
   ```
2. **Enable required APIs (Cloud Run, Cloud Build, Secret Manager):**
   ```bash
   gcloud services enable \
     run.googleapis.com \
     cloudbuild.googleapis.com \
     secretmanager.googleapis.com
   ```
3. **Billing Budget Alert (Recommended):**
   - In GCP Console → **Billing → Budgets & alerts**, set a budget alert (e.g., \$10–\$25) before enabling public traffic.
   - `scripts/deploy.sh` caps Cloud Run at `--max-instances 2` to bound costs.

---

## 2. Persistence & Runtime State

Sessions, event ring buffers, and daily quota counters are stored in **in-memory** bounded maps (`PERSISTENCE=memory`). `PERSISTENCE=firestore` is reserved as a configuration hook for future Cloud Firestore ADC integration; `/healthz` reports the configured `PERSISTENCE` value and does not imply a durable database connection. Process restarts or scale-to-zero events clear active in-memory sessions.

---

## 3. Secret Manager Setup

Store provider API keys in Secret Manager (never in Git):

```bash
printf '%s' "<CLOUDFLARE_API_TOKEN>" | gcloud secrets create cf-token --data-file=-
printf '%s' "<CLOUDFLARE_ACCOUNT_ID>" | gcloud secrets create cf-account --data-file=-
printf '%s' "<GEMINI_API_KEY>" | gcloud secrets create gemini-key --data-file=-
printf '%s' "<MAPS_API_KEY>" | gcloud secrets create maps-key --data-file=-
```

Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on those secrets. (Any unset provider key falls back gracefully to deterministic rules / template briefs / tactical SVG map.)

---

## 4. Local Docker Build & Smoke Test

Build and run the multi-stage container locally:

```bash
docker build -t aegis-swarm .
docker run --rm -p 8080:8080 -e PORT=8080 aegis-swarm
```

Verify endpoints in another terminal:

```bash
curl -fsS http://localhost:8080/healthz
curl -fsS http://localhost:8080/api/config
```

---

## 5. Deploy to Cloud Run

Run `scripts/deploy.sh` (defaults to `REGION=asia-south1`):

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
  --set-env-vars NODE_ENV=production,MAP_PROVIDER=auto,PERSISTENCE=memory \
  --set-secrets CLOUDFLARE_API_TOKEN=cf-token:latest,GEMINI_API_KEY=gemini-key:latest,MAPS_API_KEY=maps-key:latest,CLOUDFLARE_ACCOUNT_ID=cf-account:latest
```

---

## 6. Live Deployment Record & Smoke Verification

- **Live Hosted URL:** `https://aegis-cuyy.onrender.com` (Docker Web Service built from root `Dockerfile`)
- **Endpoints:** `/demo` · `/live` · `/healthz` · `/api/config`

### Verification Checklist

- [x] `GET /healthz` returns `200 OK` with `"status":"ok"`
- [x] `GET /api/config` returns `200 OK` with expected runtime config
- [x] `GET /demo` loads Mission Control and runs the seeded Hyderabad `cloudburst` simulation
- [x] `GET /live` loads Mission Control with live Open-Meteo / GloFAS hydromet telemetry
