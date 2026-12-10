#!/usr/bin/env bash
set -euo pipefail

REGION="${REGION:-asia-south1}"
SERVICE_NAME="aegis-swarm"

echo "Deploying ${SERVICE_NAME} to Cloud Run in ${REGION}..."

gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --region "${REGION}" \
  --allow-unauthenticated \
  --max-instances 2 \
  --concurrency 60 \
  --memory 512Mi \
  --cpu 1 \
  --timeout 3600 \
  --set-env-vars NODE_ENV=production,MAP_PROVIDER=auto,PERSISTENCE=firestore \
  --set-secrets CLOUDFLARE_API_TOKEN=cf-token:latest,GEMINI_API_KEY=gemini-key:latest,MAPS_API_KEY=maps-key:latest,CLOUDFLARE_ACCOUNT_ID=cf-account:latest

SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --region "${REGION}" --format='value(status.url)')"

echo ""
echo "Deployed Service URL: ${SERVICE_URL}"
echo ""
echo "Verify endpoints:"
echo "  curl -fsS ${SERVICE_URL}/healthz"
echo "  Open ${SERVICE_URL}/demo"
echo "  Open ${SERVICE_URL}/live"
