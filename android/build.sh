#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set ANDROID_HOME to an Android SDK with platform 35 and build-tools 35.0.0}"
tools="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.0}"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
version="${GITHUB_RUN_NUMBER:-1}"
mkdir -p .local
out=$(mktemp -d "$PWD/.local/android-build-XXXXXX")
mkdir -p "$out"/{classes,dex,tests}
src=android/src/in/gururajhr/folio
javac --release 8 -d "$out/tests" "$src/PaymentAlert.java" android/test/*.java
java -ea -cp "$out/tests" in.gururajhr.folio.PaymentAlertTest
javac --release 8 -encoding UTF-8 -classpath "$platform" -d "$out/classes" "$src"/*.java
"$tools/d8" --release --min-api 28 --lib "$platform" --output "$out/dex" "$out/classes"/in/gururajhr/folio/*.class
"$tools/aapt2" compile --dir android/res -o "$out/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest android/AndroidManifest.xml \
  --version-code "$version" --version-name "1.0.$version" -o "$out/base.apk" "$out/resources.zip"
(cd "$out/dex" && zip -q -0 "$out/base.apk" classes.dex)
"$tools/zipalign" -f 4 "$out/base.apk" .local/folio-unsigned.apk
"$tools/zipalign" -c 4 .local/folio-unsigned.apk
echo "Built unsigned Folio Smart 1.0.$version"

# This additional APK reuses the exact production dex, plus a test-only activity.
if [[ "${1:-}" == --test-device ]]; then
  mkdir -p "$out"/{fixture,fixture-dex}
  javac --release 8 -classpath "$platform:$out/classes" -d "$out/fixture" android/test/device/DetectionTest.java
  "$tools/d8" --release --min-api 28 --lib "$platform" --classpath "$out/classes" \
    --output "$out/fixture-dex" "$out/fixture"/in/gururajhr/folio/*.class
  "$tools/aapt2" link -I "$platform" --manifest android/test/device/AndroidManifest.xml -o "$out/fixture.apk"
  cp "$out/fixture-dex/classes.dex" "$out/dex/classes2.dex"
  (cd "$out/dex" && zip -q -0 "$out/fixture.apk" classes.dex classes2.dex)
  "$tools/zipalign" -f 4 "$out/fixture.apk" .local/fixture-unsigned.apk
fi
