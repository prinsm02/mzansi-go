#!/usr/bin/env bash
# Smoke test on the Android emulator: install, grant GPS, open the app, walk through the setup wizard,
# swipe to Stats and History, take a screenshot at every step, and fail if the app crashed.
set -u
APK="$1"
OUT="$2"
PKG=com.mzansigo.app
mkdir -p "$OUT"

shot() { adb exec-out screencap -p > "$OUT/$1.png"; echo "screenshot $1"; }
# Tap the first on-screen element whose text is exactly $1 (uses the UI tree, no fixed coordinates).
tap_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  local b
  b=$(adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -m1 "text=\"$1\"" | sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p')
  [ -z "$b" ] && return 1
  set -- $b
  adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
}
crashed() { adb logcat -d -b crash | grep -q "$PKG"; }

adb logcat -c
adb install -r "$APK" || exit 1
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION ACCESS_BACKGROUND_LOCATION ACTIVITY_RECOGNITION POST_NOTIFICATIONS; do
  adb shell pm grant $PKG android.permission.$p 2>/dev/null || true
done
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 25
shot 01-open

for i in 1 2 3 4 5 6 7 8; do
  if tap_text "NEXT"; then sleep 3; shot "02-wizard-$i"; continue; fi
  if tap_text "ALLOW + START"; then sleep 8; shot 03-after-wizard; fi
  break
done

W=$(adb shell wm size | sed -n 's/.*: \([0-9]*\)x\([0-9]*\)/\1/p'); H=$(adb shell wm size | sed -n 's/.*x\([0-9]*\)/\1/p')
sleep 3; shot 04-home
adb shell input swipe $((W/10)) $((H/2)) $((W*9/10)) $((H/2)) 300; sleep 3; shot 05-swipe-right-stats
adb shell input swipe $((W*9/10)) $((H/2)) $((W/10)) $((H/2)) 300; sleep 2
adb shell input swipe $((W*9/10)) $((H/2)) $((W/10)) $((H/2)) 300; sleep 3; shot 06-swipe-left-history

adb logcat -d > "$OUT/logcat.txt"
if crashed || grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
  echo "APP CRASHED"; adb logcat -d -b crash > "$OUT/crash.txt"; exit 1
fi
adb shell pidof $PKG >/dev/null || { echo "app is not running"; exit 1; }
echo "SMOKE TEST PASSED"
