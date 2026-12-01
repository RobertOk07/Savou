#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

: "${JAVA_HOME:?Set JAVA_HOME to the Android build JDK}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
: "${EXPO_PUBLIC_SAVOU_API_URL:?Set the production HTTPS API origin}"
[[ "$EXPO_PUBLIC_SAVOU_API_URL" == https://* ]]

signing="${SAVOU_ANDROID_SIGNING_DIR:-$PWD/work/android-signing}"
umask 077
export ANDROID_USER_HOME="${ANDROID_USER_HOME:-$PWD/work/android-user}"
mkdir -p "$signing" "$ANDROID_USER_HOME"
if [[ ! -f "$signing/savou.p12" && ! -f "$signing/password" ]]; then
  openssl rand -hex 28 > "$signing/password"
  "$JAVA_HOME/bin/keytool" -genkeypair -storetype PKCS12 -keystore "$signing/savou.p12" \
    -storepass:file "$signing/password" -alias savou -keyalg RSA -keysize 3072 \
    -validity 10000 -dname 'CN=Savou Android Release'
fi
[[ -f "$signing/savou.p12" && -f "$signing/password" ]]
chmod 600 "$signing/savou.p12" "$signing/password"

node scripts/patch-expo-camera-android.cjs
CI=1 npx expo prebuild --platform android --no-install
# Expo's generated release uses the debug certificate. Sign separately with Savou's release key.
python3 - <<'PY'
from pathlib import Path
p = Path("android/app/build.gradle")
contents = p.read_text()
start = contents.index("        release {")
end = contents.index("            def enableShrinkResources", start)
p.write_text(contents[:start] + "        release {\n" + contents[end:])
PY
export EXPO_PUBLIC_SAVOU_VEHICLES=0
export EXPO_PUBLIC_SAVOU_CAMERA_GUIDANCE=1
(cd android && ./gradlew :app:assembleRelease --no-daemon --no-watch-fs --max-workers=2 \
  -PreactNativeArchitectures=arm64-v8a \
  "-Pandroid.enableMinifyInReleaseBuilds=${SAVOU_ANDROID_MINIFY:-false}")

tools="$ANDROID_HOME/build-tools/37.0.0"
version="$(node -p "require('./app.json').expo.version")"
mkdir -p outputs/android work
apk="outputs/android/Savou-$version-arm64-v8a.apk"
aligned="$(mktemp "$PWD/work/savou-android-aligned.XXXXXX")"
trap 'rm -f "$aligned"' EXIT
unsigned="android/app/build/outputs/apk/release/app-release-unsigned.apk"
"$tools/aapt" dump permissions "$unsigned" | grep -F "uses-permission: name='android.permission.CAMERA'" >/dev/null
"$tools/zipalign" -f -P 16 4 "$unsigned" "$aligned"
"$tools/apksigner" sign --v4-signing-enabled false --ks "$signing/savou.p12" --ks-key-alias savou --ks-pass "file:$signing/password" \
  --out "$apk" "$aligned"
"$tools/apksigner" verify --verbose --print-certs "$apk"
"$tools/zipalign" -c -P 16 4 "$apk"
printf '%s\n' "$PWD/$apk"
