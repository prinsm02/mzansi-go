#!/usr/bin/env bash
# Smoke test on the Android emulator: install, grant GPS, open the app, walk through the setup wizard,
# swipe to Stats and History, take a screenshot at every step, and fail if the app crashed.
set -u
APK="$1"
OUT="$2"
PKG=com.mzansigo.app
mkdir -p "$OUT"

# Every adb call has a time limit, so a frozen emulator fails the test instead of hanging the job.
A() { timeout 60 adb "$@"; }
shot() { timeout 30 adb exec-out screencap -p > "$OUT/$1.png" || echo "screenshot $1 timed out"; echo "screenshot $1"; }
# Tap the first on-screen element whose text is exactly $1 (uses the UI tree, no fixed coordinates).
tap_text() {
  A shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  local b
  b=$(A shell cat /sdcard/ui.xml | tr '>' '\n' | grep -m1 "text=\"$1\"" | sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p')
  [ -z "$b" ] && return 1
  set -- $b
  A shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
}
crashed() { A logcat -d -b crash > "$OUT/crash.txt"; grep -q "$PKG" "$OUT/crash.txt"; }

A logcat -c
A install -r "$APK" || exit 1
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION ACCESS_BACKGROUND_LOCATION ACTIVITY_RECOGNITION POST_NOTIFICATIONS; do
  A shell pm grant $PKG android.permission.$p 2>/dev/null || true
done
A shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 25
shot 01-open

for i in 1 2 3 4 5 6 7 8; do
  if tap_text "NEXT"; then sleep 3; shot "02-wizard-$i"; continue; fi
  if tap_text "ALLOW + START"; then sleep 8; shot 03-after-wizard; fi
  break
done

SIZE=$(A shell wm size | tail -1 | tr -d '\r' | sed 's/.*: //')
W=${SIZE%x*}; H=${SIZE#*x}
echo "screen $W x $H"
sleep 3; shot 04-home
A logcat -d > "$OUT/logcat-home.txt"
# Live log + CPU to the host, so a freeze still leaves a record.
timeout 300 adb logcat -v time > "$OUT/live-logcat.txt" 2>&1 &
timeout 300 adb shell top -b -d 2 -m 12 > "$OUT/live-top.txt" 2>&1 &
sleep 2
# Swipe in the middle of the screen: the outer edges are Android's own back gesture.
echo "swipe left to History"
A shell input swipe $((W*4/5)) $((H*2/5)) $((W/5)) $((H*2/5)) 350; sleep 4; shot 05-history
echo "swipe right back to Home"
A shell input swipe $((W/5)) $((H*2/5)) $((W*4/5)) $((H*2/5)) 350; sleep 4; shot 06-home-again
echo "tap the weekly totals (opens Stats without a swipe)"
A shell input tap $((W/2)) $((H/6)); sleep 6; shot 07-stats
echo "swipe left back to Home"
A shell input swipe $((W*4/5)) $((H*2/5)) $((W/5)) $((H*2/5)) 350; sleep 4; shot 08-home-from-stats

A logcat -d > "$OUT/logcat.txt" || echo "logcat timed out"
if crashed || grep -q "FATAL EXCEPTION" "$OUT/logcat.txt" "$OUT/logcat-home.txt"; then
  echo "APP CRASHED"; exit 1
fi
A shell pidof $PKG >/dev/null || { echo "app is not running (or the emulator stopped answering)"; exit 1; }
echo "SMOKE TEST PASSED"
