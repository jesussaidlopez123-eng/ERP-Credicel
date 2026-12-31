#!/usr/bin/env bash
# Permite que la producción de erp-credicel en Vercel entre a Firebase sin claves descargadas.
# Se puede repetir: lo que ya existe se conserva.
set -euo pipefail
PROJECT=effective-airline-9gtt6
NUMBER=613534852490
TEAM=saids-projects-9ac8fea8
SUBJECT="owner:$TEAM:project:erp-credicel:environment:production"
ACCOUNT="firebase-adminsdk-fbsvc@$PROJECT.iam.gserviceaccount.com"

gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project="$PROJECT"
gcloud iam workload-identity-pools describe vercel --location=global --project="$PROJECT" >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create vercel --location=global --display-name=Vercel --project="$PROJECT"
gcloud iam workload-identity-pools providers describe vercel --workload-identity-pool=vercel --location=global --project="$PROJECT" >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools providers create-oidc vercel --workload-identity-pool=vercel --location=global --project="$PROJECT" \
    --issuer-uri="https://oidc.vercel.com/$TEAM" \
    --allowed-audiences="https://vercel.com/$TEAM" \
    --attribute-mapping="google.subject=assertion.sub" \
    --attribute-condition="assertion.sub == '$SUBJECT'"
gcloud iam service-accounts add-iam-policy-binding "$ACCOUNT" --project="$PROJECT" --role=roles/iam.workloadIdentityUser \
  --member="principal://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/vercel/subject/$SUBJECT" >/dev/null
echo "LISTO: Vercel ya puede entrar a Firebase."
