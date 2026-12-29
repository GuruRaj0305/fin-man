#!/usr/bin/env bash
# Only for a disposable GitHub-hosted runner. Never attach to a personal device.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
image='system-images;android-35;google_apis;x86_64'
sdkmanager --install 'emulator' "$image" >/dev/null
echo no | avdmanager create avd -n folio-ci -k "$image" --force
sudo chown "$(id -u)" /dev/kvm
emulator -avd folio-ci -port 5580 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -camera-back none > "$RUNNER_TEMP/folio-emulator.log" 2>&1 &
export ANDROID_SERIAL=emulator-5580
trap 'adb emu kill || true' EXIT
timeout 240 bash -c 'adb wait-for-device; until adb shell getprop sys.boot_completed | grep -q 1; do sleep 3; done' || {
  tail -40 "$RUNNER_TEMP/folio-emulator.log"
  exit 1
}
# The test install has a throwaway key. Only the deployment job can sign releases.
export FOLIO_KEYSTORE="$RUNNER_TEMP/test.p12"
export FOLIO_KEY_PASSWORD="disposable-test-only"
keytool -genkeypair -alias folio-smart -storetype PKCS12 -keystore "$FOLIO_KEYSTORE" \
  -storepass:env FOLIO_KEY_PASSWORD -keyalg RSA -keysize 2048 -validity 1 -dname 'CN=Test'
bash android/sign.sh
adb install .local/folio-smart.apk
app=in.gururajhr.folio.smart
adb shell am start -W -n "$app/in.gururajhr.folio.MainActivity"
sleep 6
adb shell pidof "$app"
adb shell dumpsys activity activities > "$RUNNER_TEMP/activities.txt"
grep -E "(ResumedActivity|topResumedActivity).*in.gururajhr.folio" "$RUNNER_TEMP/activities.txt"
