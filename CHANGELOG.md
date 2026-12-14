# Changelog

## 1.5.7

- **Distance marks on the session map.** After a run or ride the route map shows a small numbered circle at every 2 km (sessions up to 15 km), 5 km (up to 50 km) or 10 km (longer), counted the same way as the session distance. A mark right next to the finish is left out so it does not cover the finish pin.
- **Version in Settings** (bottom of the page), so you can see which version is on the phone.

## 1.5.6

- **Clean session charts.** Speed / pace and elevation over a whole ride are now a thin sharp line instead of a row of glowing dots that smudged together; the dot only shows where you touch the chart. Short charts (Stats) keep their dots.
- **No GPS spikes in the speed line.** A 100 m stretch where the GPS jumped (it showed 80 to 90 km/h on a 25 km/h ride) is replaced by the speed around it; real slow climbs and fast descents stay.

## 1.5.5

- **Come-back detours caught everywhere.** The check now looks every 5 m with a 30 m margin, so a side road or driveway ridden in and out (also when in and out are on the two sides of its mouth) is cut out, up to 3 km long. Six test loops from Linden: the 400 to 900 m in-and-out side trips at turn points are gone.

## 1.5.4

- **No more detours into driveways or dead ends.** Any part of a route that leaves a spot and comes back to it (within 20 m) after up to 3 km is cut out: a turn point down a school driveway with a turning circle, a dead end, a block ridden round and back.
- **No shared road at the start and finish.** The roads ridden at the start are now protected right up to 50 m from the start (was 150 m), so the way home uses other roads. Linden 80 km loop: shared start under 50 m, repeated road under 1 %.

## 1.5.3

- **Loops are full loops: never the same road twice.** A loop is now built in three parts, and each part pays a lot to use any road the parts before it used (also the other side of a dual carriageway), so there is no stem ridden out and back at the start and finish, and no going down a road and back up it. Any down-and-back left where two parts meet is cut out, and a loop that still repeats more than 4 % of its road is thrown away and tried in another direction. Measured on an 80 km loop from Linden: 9.4 km of repeated road before, none now (only a few crossings of its own path). A to B detours work the same way.
- Busy route server: the app waits longer and tries up to 4 more times, and keeps the best route found so far if the server stops answering half way.
- Opening screen: the developer credit comes from a private build setting, never from the public code.

## 1.5.1

- **Battery saver** (on by default, Settings > Live screen > Battery saver), for rides and runs with the app open on screen:
  - The live screen **dims after 15 s** without a touch. A tap, or a turn / off-route alert, brings it back to full brightness for another 15 s. The phone's own brightness comes back when you leave the live screen or finish.
  - **True black** live screen (an OLED screen uses almost no power for black).
  - **Lighter map:** it catches up every 10 s instead of on every GPS fix (every 2 s near a turn or when off the route), your line is thinned to a point every 15 m, and the map no longer runs its own second GPS for the blue dot (a dot is drawn from the recording instead).
  - **GPS in its normal best mode** instead of the car-navigation mode. Still about one fix a second, so distance, splits and auto-pause are as accurate as before.

## 1.5.0

- **Routes with far fewer turns.** The route maker now charges a lot for every turn and for every change onto another kind of road, so it keeps you on long straight roads. Runs get this too (the old running profile counted turns as free). Loops go through 2 turn points (a long triangle) instead of 3, and every route is tried in a few directions and the one with the fewest turns per km wins. Measured on 11 Dec 2026: Melville to Bryanston 21 turns before, 12 on Quiet roads, 4 on Straight & fast; a 10 km run loop in Parkhurst 24 turns before, 11 now.
  - **Quiet roads** keeps quiet roads first and cuts turns where it can. **Straight & fast** (was Fast roads) takes the long straight roads even when they are busier.
  - The route card shows the number of **Turns** next to Distance and Climb.
- **Elevation chart** on the route card: taller, km marks, every climb shaded, and the biggest climb named (height gained, length, where it starts, average and steepest gradient). Hills are never avoided.
- **Turn alerts while you follow a route**, by voice and by buzz, each with its own switch (Settings > Following a route, and on the live screen): "In 300 metres, turn left" and "Turn left now" (runs: 150 m and 20 m). Buzzes you can feel in a pocket: 2 = left, 3 = right, long = turn around or off route. A banner on the live screen shows the next turn and how far.
- **Off the route: led back to it, not sent somewhere new.** After 10 s more than 40 m off (runs 30 m), it says so and fetches a short road path back to the route about 150 m ahead of where you left it (a dashed blue line on the map, with its own turn alerts; without signal the voice gives the direction). "Back on the route" when you are. Only when you stay off for 5 minutes does it make a new course from where you are to the finish, about as long as what was left.
- **Lock screen numbers** while recording: on iPhone a Live Activity (time ticking, distance, average pace or speed, next turn; also in the Dynamic Island), on Android a quiet notification with the same numbers. Switch: Settings > Following a route > Lock screen numbers.
- **Own route server, ready to switch on.** The app can use its own route server (Settings > Route server) and falls back to the free public one when it is down or busy. The server itself (BRouter with South Africa's maps) is packaged in the project's `tools/route-server`; it is not running anywhere yet.

## 1.4.0

- **Android version.** Same app on Android phones (package `com.mzansigo.app`), built by GitHub Actions next to the iPhone build and signed with the private Mzansi Go key, so later Android updates install over it.
  - Records with the screen off through a "Recording your session" notification (Android's rule for background GPS).
  - Running cadence: Android counts steps live during the run (the iPhone reads them from the motion chip afterwards).
  - Maps: Google Maps on Android, Apple Maps on iPhone. Google Maps needs a Maps SDK for Android key from the owner's Google Cloud account (GitHub secret `GOOGLE_MAPS_ANDROID_KEY`); until it exists, Android draws your routes on a plain dark card, and the route planner takes the finish as a typed address (avoid spots need the map).
  - MG race bib icon as the Android round icon.
- Every build is installed on an Android emulator, clicked through (setup, swipe to Stats and History) and checked for crashes before it is published.
- Releases: one tag publishes the iPhone .ipa and the Android .apk together, and older releases are removed automatically.

## 1.3.0

- **Swipe right on Home opens Stats** (Stats | Home | History). Swipe left is still History; tapping the weekly totals still opens Stats too.
- **Profile photo no longer disappears after an update.** iPhone gives the app a new storage path on every reinstall, and the app used to save the full path. It now saves only the photo's file name, and on the first start it finds the old photo again by itself.
- Route planner:
  - **No more down-a-road-and-back-again.** The route server now cuts the stubs where a turn point sat in a dead end (up to 2.5 km each way), the app trims any that are left, and a loop that mostly rides the same road twice is retried in another direction.
  - **Crime hotspots.** The 176 worst police station areas for street crime (SAPS figures July to September 2025 and 2026: street robbery with a weapon, common robbery, murder, attempted murder) are no-go circles the route keeps out of when there is a sensible way round. Turn points are moved out of them, and a route that still crosses one is retried in another direction. The card says which hotspot a route passes and for how far. Switch: Safety > Avoid crime hotspots.
  - **Your own avoid spots.** Safety > + Avoid spot, then tap the map: routes never go there (400 m circle). Tap a spot to remove it. Kept only on the phone.
  - **Traffic.** Rides use our own route profile: busy main roads cost more, and more again in weekday rush hours (06:00 to 09:00 and 15:30 to 18:30). BRouter has no live traffic; this uses its traffic estimate per road.
  - **Roadworthy roads.** Gravel, dirt, farm tracks and roads mapped with a bad surface are avoided hard on rides; the card shows any km that are left.
  - The route server is retried when it is busy.

## 1.2.0

- New **route planner** (Route pill on Home, or the menu): Ride or Run, Loop / Out & back / A to B, pick a distance and the app makes the route.
- Legal roads only: routes come from BRouter (free OpenStreetMap bike router) and never use freeways or roads closed to bikes (or to runners). Every road on the finished route is then checked again: freeway, expressway (motorroad) or bicycle=no / foot=no means the route cannot be saved or ridden. Busy national roads and private estate roads get a warning.
- Distance is fitted to within about 4 %; A to B adds a detour when you ask for more than the direct way. Elevation line and climb shown.
- Start from your location, a saved Home (kept only on the phone) or a map pin (press and hold). Head North / East / South / West or any way; New version gives another route.
- Save routes, export GPX, or tap "Ride this route": the route shows as a light guide line under your red line on the live screen.

## 1.1.4

- Old name removed everywhere: the results repo is now mzansi-go-data (the app switches a saved iron-man-data setting over by itself), app slug mzansi-go.

## 1.1.3

- History now sits to the RIGHT of Home: swipe left on Home to open it, swipe right (or Back) to return.

## 1.1.2

- Softer, cleaner red glow: the hero card glow no longer fades through a dark band on iPhone, and the coral numbers' glow is tighter so iOS does not cut it off in hard edges.
- GitHub repo renamed to mzansi-go.

## 1.1.1

- Logo letters now read MGo (M black, G and o red), same race bib.

## 1.1.0 (Mzansi Go)

- New name: **Mzansi Go**, with the race-bib logo now reading MG (MGo from 1.1.1).
- Opening screen credits the developer and the first version date (14 Nov 2026).
- GitHub upload fixed: plain-JS UTF-8 (no TextEncoder/TextDecoder), accepts a pasted repo link, clear "Not ready" status in Settings, real error messages. Upload now works even when automatic upload is off.
- Automatic upload: when you tap Save on a session, or 5 minutes after finishing, and when the app opens.
- Summary map is fixed (no drag, zoom or rotate), so swiping over it scrolls the pages. Tap it to play the route coloured by pace: red fast, yellow medium, green slow.
- Route name fills in from the suburbs (or roads) along the way; still editable.
- Session type is a clear red pill, saved the moment you tap it, and shown next to the sport.
- Home: Run, Bike and Swim each get their own tile with a colour line; sport switch moved up, away from Start; initials under the profile picture; swipe right for History (no link).
- Stats look like the Running Dashboard: hero numbers, load cards with the red bar, personal bests, smooth red lines with white glowing points, red gradient bars with a white dot.
- Only "Swim" anywhere: Settings and set-up show one Swim; pool or open water is chosen when starting.

## 1.0.4

- 3-second logo screen when the app opens.
- One Swim tab: open water (GPS) or pool (log lengths) is chosen when you start.
- Bottom left shows only your avatar; the bottom Stats link is gone (tap the week card for Stats).
- History has one Swim filter covering open water and pool.
- Centred Run | Bike | Swim switch right above the Start button.
- Tidier week card: month in one row with the total, training load as a small coloured pill.
- Haptics: buzz on start, pause, resume, finish, GPS lock, every km split and when switching sport.
- Live screen tells you to step outside if GPS has not locked after 30 seconds.

## 1.0.3

- Stats charts label every bar and point, with units, period titles, sport legends, and week or month comparisons.
- Bar and trend charts have tick marks, gridlines, and a tap callout for the exact values.
- Training load (acute:chronic workload) on Stats for all sports together, and for run, bike, and swim, with zone colours and an 8-week trend. Home shows the combined ratio when there is enough history.
- Clearer units, dates, and empty states on History, Live, Pool, Profile, Session, Events, and Settings.
