# Changelog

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
