#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${FOLIO_KEYSTORE:?Supply the dedicated signing keystore}"
: "${FOLIO_KEY_PASSWORD:?Supply the signing password}"
tools="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.0}"
"$tools/apksigner" sign --ks "$FOLIO_KEYSTORE" --ks-key-alias folio-smart \
  --ks-pass env:FOLIO_KEY_PASSWORD --key-pass env:FOLIO_KEY_PASSWORD \
  --v4-signing-enabled false --out .local/folio-smart.apk .local/folio-unsigned.apk
"$tools/apksigner" verify --verbose --print-certs .local/folio-smart.apk
