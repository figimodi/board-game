#!/usr/bin/env bash
# Publish everything: prepare the Lambda, apply Terraform, build the game with the server address, upload it to S3.
# Usage:  ./deploy.sh you@example.com     (the email is only needed the first time, for the cost alert)
set -euo pipefail
cd "$(dirname "$0")"
[ -f backend.hcl ] || { echo "Missing backend.hcl: copy backend.hcl.example and fill in the state bucket"; exit 1; }
./prepare.sh
terraform init -input=false -backend-config=backend.hcl >/dev/null
if [ -n "${1:-}" ]; then terraform apply -auto-approve -var "alert_email=$1"; else terraform apply -auto-approve; fi
BUCKET=$(terraform output -raw site_bucket)
DIST=$(terraform output -raw cloudfront_distribution_id)
API=$(terraform output -raw api_url)
(cd ../app && npm ci && VITE_API="$API" npx vite build)
aws s3 sync ../app/dist "s3://$BUCKET" --delete
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" >/dev/null
echo "Published: $(terraform output -raw site_url)"
