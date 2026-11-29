#!/usr/bin/env bash
# Build only committed application inputs, then deploy an IAM-private staging service.
set -euo pipefail
: "${PROJECT_ID:?Set the personal GCP project ID}"
region=${REGION:-europe-west1}
revision=$(git rev-parse --short=12 HEAD)
image="$region-docker.pkg.dev/$PROJECT_ID/bunny-geo/app:$revision"
source_dir=$(mktemp -d)
trap 'rm -r -- "$source_dir"' EXIT
git archive HEAD Dockerfile .dockerignore package.json package-lock.json index.html tsconfig.json vite.config.ts src public server data/places.json data/approved-facts.json data/vocabulary.json scripts/geo.mjs scripts/local-api.mjs | tar -x -C "$source_dir"
gcloud builds submit "$source_dir" --project="$PROJECT_ID" --region="$region" --tag="$image" --quiet
gcloud run deploy bunny-geo --project="$PROJECT_ID" --region="$region" \
  --image="$image" --service-account="bunny-geo@$PROJECT_ID.iam.gserviceaccount.com" \
  --no-allow-unauthenticated --min=0 --max=1 --cpu-throttling --memory=512Mi \
  --set-env-vars="TZ=Europe/Berlin" --quiet
url=$(gcloud run services describe bunny-geo --project="$PROJECT_ID" --region="$region" --format='value(status.url)')
gcloud run services update bunny-geo --project="$PROJECT_ID" --region="$region" --update-env-vars="GEO_ORIGIN=$url" --quiet
