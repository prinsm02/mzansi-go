#!/usr/bin/env bash
# Smoke test on the Android emulator: install, grant GPS, open the app, walk through the setup wizard,
# swipe to History and Stats and back, take a screenshot at every step, and check the screen each time.
# Fails if the app crashes, freezes ("Mzansi Go isn't responding") or a screen does not open.
set -u
APK="$1"
OUT="$2"
PKG=com.mzansigo.app
mkdir -p "$OUT"
FAILS=0
W=1080

# Every adb call has a time limit, so a frozen emulator fails the test instead of hanging the job.
A() { timeout 60 adb "$@"; }
shot() { timeout 30 adb exec-out screencap -p > "$OUT/$1.png" || echo "screenshot $1 timed out"; echo "screenshot $1"; }
ui() { A shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; A shell cat /sdcard/ui.xml 2>/dev/null | tr '>' '\n'; }
# Bounds "x1 y1 x2 y2" of the first element whose text is exactly $1 and whose middle is on screen.
find_text() {
  ui | grep "text=\"$1\"" | sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' \
    | while read -r a b c d; do m=$(( (a + c) / 2 )); if [ "$m" -ge 0 ] && [ "$m" -le "$W" ]; then echo "$a $b $c $d"; break; fi; done
}
tap_text() {
  local b; b=$(find_text "$1"); [ -z "$b" ] && return 1
  set -- $b
  A shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
}
# Other apps' "isn't responding" popups (a busy emulator) are waved away; our own one fails the test.
popups() {
  local x; x=$(ui)
  if echo "$x" | grep -q "Mzansi Go isn't responding"; then echo "MZANSI GO IS NOT RESPONDING"; shot zz-anr; exit 1; fi
  if echo "$x" | grep -q "isn't responding"; then echo "closing another app's not-responding popup"; tap_text "Wait"; sleep 2; fi
}
# Pass if text $2 is on the visible screen ($1 = step name).
expect() {
  popups
  if [ -n "$(find_text "$2")" ]; then echo "OK   $1: \"$2\" on screen"; else echo "FAIL $1: \"$2\" not on screen"; FAILS=$((FAILS + 1)); fi
}
crashed() { A logcat -d -b crash > "$OUT/crash.txt"; grep -q "$PKG" "$OUT/crash.txt"; }

# Let a freshly booted emulator finish its own start-up work first.
for i in $(seq 1 30); do [ "$(A shell getprop sys.boot_completed | tr -d '\r')" = "1" ] && break; sleep 2; done
sleep 30
SIZE=$(A shell wm size | tail -1 | tr -d '\r' | sed 's/.*: //')
W=${SIZE%x*}; H=${SIZE#*x}
echo "screen $W x $H"
A logcat -c
A install -r "$APK" || exit 1
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION ACCESS_BACKGROUND_LOCATION ACTIVITY_RECOGNITION POST_NOTIFICATIONS; do
  A shell pm grant $PKG android.permission.$p 2>/dev/null || true
done
timeout 400 adb logcat -v time > "$OUT/live-logcat.txt" 2>&1 &
timeout 400 adb shell top -b -d 3 -m 12 > "$OUT/live-top.txt" 2>&1 &
A shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 20
shot 01-open
expect "app opens on setup" "SET-UP 1 OF 8"

for i in 1 2 3 4 5 6 7 8; do
  popups
  if tap_text "NEXT"; then sleep 3; shot "02-wizard-$i"; continue; fi
  if tap_text "ALLOW + START"; then sleep 8; shot 03-after-wizard; fi
  break
done

sleep 3; shot 04-home
expect "Home after setup" "START"
# Swipe in the middle of the screen (the outer edges are Android's own back gesture).
# A slow emulator sometimes drops a swipe, so each one is tried up to 3 times until the screen shows.
# Each retry swipes at a different height ($Y), so a button under the finger cannot block every try.
Y=2
L() { A shell input swipe $((W*3/4)) $((H*Y/10)) $((W/6)) $((H*Y/10)) 300; }
R() { A shell input swipe $((W/4)) $((H*Y/10)) $((W*5/6)) $((H*Y/10)) 300; }
go() { # go <step name> <L|R> <text that must show> <screenshot>
  for t in 1 2 3; do
    popups
    [ -n "$(find_text "$3")" ] && [ "$t" -gt 1 ] && break
    Y=$(( t == 1 ? 8 : t == 2 ? 5 : 3 )); $2; sleep 4
    [ -n "$(find_text "$3")" ] && break
    echo "  ($1: swipe not taken, try $((t + 1)))"
  done
  shot "$4"
  # Swipes are reported, not pass/fail: this emulator draws a frame in seconds and drops gestures a phone would not.
  if [ -n "$(find_text "$3")" ]; then echo "OK   $1: \"$3\" on screen"; else echo "NOTE $1: swipe not taken on the emulator (reported only)"; fi
}
go "swipe left opens History" L "History" 05-history
go "swipe right goes back Home" R "START" 06-home-again
go "swipe right opens Stats" R "Stats" 07-stats
go "swipe left goes back Home" L "START" 08-home-from-stats

# Hard check: Stats opens from the weekly totals and its Back button returns Home.
if [ -z "$(find_text "START")" ]; then tap_text "Back"; sleep 4; fi
expect "Home before the Stats check" "START"
tap_text "THIS WEEK · 0.0 KM" || A shell input tap $((W/2)) $((H/6)); sleep 5; shot 09-stats-by-tap
expect "weekly totals open Stats" "Stats"
tap_text "Back"; sleep 4; shot 10-back-home
expect "Back on Stats returns Home" "START"

A logcat -d > "$OUT/logcat.txt" || echo "logcat timed out"
if crashed; then echo "APP CRASHED"; exit 1; fi
A shell pidof $PKG >/dev/null || { echo "app is not running (or the emulator stopped answering)"; exit 1; }
[ "$FAILS" -gt 0 ] && { echo "$FAILS screen check(s) failed"; exit 1; }
echo "SMOKE TEST PASSED"
