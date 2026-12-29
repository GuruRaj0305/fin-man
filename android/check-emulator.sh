#!/usr/bin/env bash
# Only for a disposable GitHub-hosted runner. Never attach to a personal device.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
# Keep avdmanager and the emulator on the same path across runner SDK updates.
export ANDROID_USER_HOME="$HOME/.android" ANDROID_EMULATOR_HOME="$HOME/.android"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd" ANDROID_SERIAL=emulator-5580
mkdir -p "$ANDROID_AVD_HOME"
image='system-images;android-35;google_apis;x86_64'
sdkmanager --install 'emulator' "$image" >/dev/null
device="$ANDROID_AVD_HOME/folio-ci.avd"
echo no | avdmanager create avd -n folio-ci -k "$image" -p "$device" --force
test -s "$device/config.ini"
if [[ ! -s "$ANDROID_AVD_HOME/folio-ci.ini" ]]; then
  printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-35\n' "$device" > "$ANDROID_AVD_HOME/folio-ci.ini"
fi
emulator -list-avds | grep -Fx folio-ci
sudo chown "$(id -u)" /dev/kvm
adb start-server
emulator -avd folio-ci -port 5580 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader -camera-back none > "$RUNNER_TEMP/folio-emulator.log" 2>&1 &
emulator_pid=$!
trap 'adb emu kill || true' EXIT
deadline=$((SECONDS + 240))
until timeout 5 adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1; do
  if ! kill -0 "$emulator_pid" 2>/dev/null || (( SECONDS >= deadline )); then
    tail -40 "$RUNNER_TEMP/folio-emulator.log"
    exit 1
  fi
  sleep 3
done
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

# Exercise Android's actual notification listener on synthetic data only.
"$ANDROID_HOME/build-tools/35.0.0/apksigner" sign --ks "$FOLIO_KEYSTORE" \
  --ks-pass env:FOLIO_KEY_PASSWORD --key-pass env:FOLIO_KEY_PASSWORD \
  --out "$RUNNER_TEMP/fixture.apk" .local/fixture-unsigned.apk
adb install -t -g "$RUNNER_TEMP/fixture.apk"
fixture=in.gururajhr.folio.detector.test
adb shell cmd notification allow_listener "$fixture/in.gururajhr.folio.Payments"
adb shell am start -W -n "$fixture/in.gururajhr.folio.DetectionTest"
for i in {1..45}; do
  result=$(adb logcat -d -s FolioFixture)
  if grep -q 'Payment notification captured' <<< "$result"; then
    echo 'Payment notification captured and verified in the encrypted review queue.'
    exit 0
  fi
  if grep -q 'Detection test failed' <<< "$result"; then break; fi
  sleep 1
done
echo "$result"
exit 1
