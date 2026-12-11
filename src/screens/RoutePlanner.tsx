// Route planner: pick Ride or Run, Loop / Out & back / A to B, and a distance. The app finds a route on
// roads where that is legal in South Africa (never freeways or no-bike roads), checks every road on it,
// and lets you save it, export a GPX, or start the session with the route as a guide line.
// v1.3.0: keeps away from SAPS street-crime hotspots and your own avoid spots, avoids busy roads harder in rush hour,
// avoids gravel and broken roads, and has no down-a-dead-end-and-back stubs.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MapView, { Circle, Marker, Polyline } from 'react-native-maps';
import { MAP_LOOK, MAPS_OK, NO_MAP_NOTE, PathSketch } from '../ui/maps.tsx';
import Svg, { Path } from 'react-native-svg';
import * as Location from 'expo-location';
import * as Haptics from 'expo-haptics';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { BackBar, Btn, C, Hero, Segmented, Stat, T } from '../ui/kit.tsx';
import { getSettings, saveSettings } from '../lib/settings.ts';
import {
  cumulative, HOTSPOT_RADIUS, isRushHour, makePlan, routeGpx, RouteError,
  type FetchInit, type HotspotHit, type LegalCheck, type LL, type Plan, type PlanKind, type PlanSport, type RoadStyle, type RoutePt,
} from '../lib/planner.ts';
import { HOTSPOTS, HOTSPOT_SOURCE } from '../data/hotspots.ts';
import { findClimbs } from '../lib/climbs.ts';
import { countTurns } from '../lib/cues.ts';
import { deleteRoute, getRoutes, KIND_LABEL, loadRoutes, saveRoute, setActiveRoute, type SavedRoute } from '../lib/savedRoutes.ts';

type Dir = 'any' | 'N' | 'E' | 'S' | 'W';
const DIR_DEG: Record<Exclude<Dir, 'any'>, number> = { N: 0, E: 90, S: 180, W: 270 };
type StartMode = 'here' | 'home' | 'pin';

interface Shown {
  coords: RoutePt[];
  distanceM: number;
  ascentM: number;
  sport: PlanSport;
  kind: PlanKind;
  style: RoadStyle;
  check: LegalCheck | null; // null = a saved route (checked when it was saved)
  plan?: Plan;
  saved?: SavedRoute;
}

const fetcher = async (url: string, init?: FetchInit) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); } finally { clearTimeout(t); }
};

const toLL = (p: { latitude: number; longitude: number }): LL => ({ lat: p.latitude, lon: p.longitude });
const toMap = (p: LL) => ({ latitude: p.lat, longitude: p.lon });

/** Elevation chart (v1.5.0): height along the route, the climbs shaded, the biggest one named, km marks under it. */
function Elevation({ coords }: { coords: RoutePt[] }) {
  const [w, setW] = useState(0);
  const H = 120, B = 16; // chart height, room for the km marks
  const d = useMemo(() => {
    const pts = coords.filter((p) => p.ele != null);
    if (pts.length < 2 || !w) return null;
    const x = cumulative(pts);
    const total = x[x.length - 1] || 1;
    const es = pts.map((p) => p.ele as number);
    const lo = Math.min(...es), hi = Math.max(...es);
    const span = Math.max(30, hi - lo);
    const X = (m: number) => (m / total) * w;
    const Y = (e: number) => H - B - 4 - ((e - lo) / span) * (H - B - 16);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(x[i]).toFixed(1)},${Y(p.ele as number).toFixed(1)}`).join(' ');
    const climbs = findClimbs(coords);
    const shade = climbs.map((c) => {
      const seg = pts.map((p, i) => ({ m: x[i], e: p.ele as number })).filter((q) => q.m >= c.fromM && q.m <= c.toM);
      if (seg.length < 2) return null;
      return `M${X(seg[0].m).toFixed(1)},${H - B} ` + seg.map((q) => `L${X(q.m).toFixed(1)},${Y(q.e).toFixed(1)}`).join(' ') + ` L${X(seg[seg.length - 1].m).toFixed(1)},${H - B} Z`;
    }).filter(Boolean) as string[];
    const step = total > 60000 ? 20000 : total > 25000 ? 10000 : total > 8000 ? 5000 : total > 3000 ? 1000 : 500;
    const ticks: number[] = [];
    for (let m = step; m < total - step * 0.3; m += step) ticks.push(m);
    const big = climbs.slice().sort((a, b) => b.gainM - a.gainM)[0] ?? null;
    return { line, fill: `${line} L${w},${H - B} L0,${H - B} Z`, shade, lo, hi, ticks, X, step, big, count: climbs.length };
  }, [coords, w]);
  return (
    <View style={{ marginTop: 12 }}>
      <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: H }}>
        {d ? (
          <Svg width={w} height={H}>
            <Path d={d.fill} fill="rgba(255,107,107,0.08)" />
            {d.shade.map((p, i) => <Path key={i} d={p} fill="rgba(255,107,107,0.28)" />)}
            <Path d={d.line} stroke={C.coral} strokeWidth={2} fill="none" />
            <Path d={`M0,${H - B} L${w},${H - B}`} stroke={C.line} strokeWidth={1} />
            {d.ticks.map((m) => <Path key={m} d={`M${d.X(m).toFixed(1)},${H - B} L${d.X(m).toFixed(1)},${H - B + 4}`} stroke={C.dim} strokeWidth={1} />)}
          </Svg>
        ) : null}
        {d ? <Text style={[T.small, { position: 'absolute', left: 0, top: 0, fontSize: 10 }]}>{Math.round(d.hi)} m</Text> : null}
        {d ? <Text style={[T.small, { position: 'absolute', left: 0, top: H - B - 16, fontSize: 10 }]}>{Math.round(d.lo)} m</Text> : null}
        {d ? d.ticks.map((m) => (
          <Text key={m} style={[T.small, { position: 'absolute', top: H - B + 3, left: Math.max(0, d.X(m) - 14), width: 28, textAlign: 'center', fontSize: 9 }]}>{m / 1000}</Text>
        )) : null}
      </View>
      {d && d.big ? (
        <Text style={[T.small, { marginTop: 4 }]}>
          {d.count > 1 ? `${d.count} climbs. Biggest: ` : 'Climb: '}<Text style={{ color: C.text, fontWeight: '700' }}>{d.big.gainM} m</Text> over {((d.big.toM - d.big.fromM) / 1000).toFixed(1)} km at km {(d.big.fromM / 1000).toFixed(1)} · {d.big.avgPct} % average{d.big.maxPct > d.big.avgPct + 1 ? `, ${d.big.maxPct} % steepest` : ''}
        </Text>
      ) : d ? <Text style={[T.small, { marginTop: 4 }]}>No real climbs on this one.</Text> : null}
    </View>
  );
}

const Tag = ({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) => (
  <Pressable onPress={onPress} hitSlop={4}
    style={{ paddingVertical: 7, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: on ? C.red : C.line, backgroundColor: on ? '#1d1111' : C.card2 }}>
    <Text style={{ color: on ? C.text : C.dim, fontSize: 13, fontWeight: on ? '700' : '600' }}>{label}</Text>
  </Pressable>
);

export default function RoutePlanner({ onBack, onStart }: { onBack: () => void; onStart: (sport: PlanSport) => void }) {
  const s = getSettings();
  const [sport, setSport] = useState<PlanSport>(s.defaultSport === 'run' ? 'run' : 'bike');
  const [kind, setKind] = useState<PlanKind>('loop');
  const [style, setStyle] = useState<RoadStyle>('quiet');
  const [kmText, setKmText] = useState(sport === 'run' ? '10' : '40');
  const [dir, setDir] = useState<Dir>('any');
  const [startMode, setStartMode] = useState<StartMode>(s.home ? 'home' : 'here');
  const [here, setHere] = useState<LL | null>(null);
  const [pin, setPin] = useState<LL | null>(null);
  const [end, setEnd] = useState<LL | null>(null);
  const [endText, setEndText] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, setRoutesTick] = useState(0);
  const [spots, setSpots] = useState(s.avoidSpots ?? []);
  const [useHot, setUseHot] = useState(s.avoidHotspots !== false);
  const [addingSpot, setAddingSpot] = useState(false);
  const map = useRef<MapView>(null);

  useEffect(() => {
    loadRoutes().then(() => setRoutesTick((n) => n + 1));
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const last = await Location.getLastKnownPositionAsync().catch(() => null);
      if (last) setHere(toLL(last.coords));
      const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (now) setHere(toLL(now.coords));
    })();
  }, []);

  const home = getSettings().home;
  const start: LL | null = startMode === 'home' ? home : startMode === 'pin' ? pin : here;
  const km = Math.max(0, Number(kmText.replace(',', '.')) || 0);

  // Fit the map to the route, or centre it on the start.
  useEffect(() => {
    if (shown?.coords.length) {
      map.current?.fitToCoordinates(shown.coords.map(toMap), { edgePadding: { top: 30, right: 30, bottom: 30, left: 30 }, animated: true });
    } else if (start) {
      const pts = [start, ...(kind === 'ab' && end ? [end] : [])].map(toMap);
      if (pts.length > 1) map.current?.fitToCoordinates(pts, { edgePadding: { top: 50, right: 50, bottom: 50, left: 50 }, animated: true });
      else map.current?.animateToRegion({ ...pts[0], latitudeDelta: 0.08, longitudeDelta: 0.08 }, 300);
    }
  }, [shown, start?.lat, start?.lon, end?.lat, end?.lon, kind]);

  const changed = () => setShown(null);

  const addSpot = async (p: LL) => {
    const next = [...spots, { lat: p.lat, lon: p.lon, r: 400 }];
    setSpots(next);
    setAddingSpot(false);
    changed();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await saveSettings({ avoidSpots: next });
  };
  const removeSpot = (i: number) =>
    Alert.alert('Remove this avoid spot?', 'Routes may use these roads again.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => { const next = spots.filter((_, j) => j !== i); setSpots(next); changed(); await saveSettings({ avoidSpots: next }); } },
    ]);
  const toggleHot = async () => { const v = !useHot; setUseHot(v); changed(); await saveSettings({ avoidHotspots: v }); };
  const step = sport === 'run' ? 1 : 5;
  const bump = (d: number) => { setKmText(String(Math.max(step, Math.round((km + d) / step) * step))); changed(); };

  const findEnd = async () => {
    const q = endText.trim();
    if (!q) return;
    try {
      const r = await Location.geocodeAsync(/south africa|,\s*za$/i.test(q) ? q : `${q}, South Africa`);
      if (!r.length) { Alert.alert('Not found', 'Try a fuller address, or tap the map.'); return; }
      setEnd({ lat: r[0].latitude, lon: r[0].longitude });
      changed();
    } catch {
      Alert.alert('Search failed', 'Check your signal, or tap the map to set the end.');
    }
  };

  const make = async (again = false) => {
    if (!start) {
      Alert.alert('No start point', startMode === 'home' ? 'Save a Home first.' : startMode === 'pin' ? 'Press and hold the map to drop a start pin.' : 'Waiting for your location. Step outside or allow location.');
      return;
    }
    if (kind === 'ab' && !end) { Alert.alert('Where to?', 'Type a place, or tap the map to set the end.'); return; }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const prev = shown?.plan;
    let bearing: number | undefined = dir === 'any' ? undefined : DIR_DEG[dir];
    if (again && prev) bearing = dir === 'any' ? (prev.bearing + 75) % 360 : ((bearing ?? 0) + (Math.random() < 0.5 ? -35 : 35) + 360) % 360;
    setBusy('Finding legal roads…');
    try {
      const plan = await makePlan(
        {
          sport, kind, style, targetM: km * 1000, start, end: end ?? undefined, bearing, side: again && prev && kind === 'ab' ? (Math.random() < 0.5 ? 1 : -1) : 1,
          rush: isRushHour(new Date()), hotspots: useHot, avoid: spots,
        },
        fetcher,
        (n) => setBusy(n > 1 ? `Fitting the distance (try ${n})…` : 'Finding legal roads…'),
      );
      setShown({ coords: plan.coords, distanceM: plan.distanceM, ascentM: plan.ascentM, sport, kind, style, check: plan.check, plan });
      Haptics.notificationAsync(plan.check.ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning).catch(() => {});
    } catch (e) {
      Alert.alert('No route', e instanceof RouteError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const defaultName = (x: Shown) =>
    `${(x.distanceM / 1000).toFixed(0)} km ${x.sport === 'bike' ? 'ride' : 'run'} ${KIND_LABEL[x.kind].toLowerCase()} · ${new Date().toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })}`;

  const toSaved = (x: Shown, name: string): SavedRoute => ({
    id: x.saved?.id ?? `${Date.now()}`, name, sport: x.sport, kind: x.kind, style: x.style,
    distanceM: x.distanceM, ascentM: x.ascentM, coords: x.coords, createdAt: x.saved?.createdAt ?? Date.now(),
  });

  const legal = !shown || !shown.check || shown.check.ok;

  const save = () => {
    if (!shown || !legal) return;
    Alert.prompt('Save route', 'Name it', async (name) => {
      const r = toSaved(shown, (name || '').trim() || defaultName(shown));
      await saveRoute(r);
      setShown({ ...shown, saved: r });
      setRoutesTick((n) => n + 1);
    }, 'plain-text', shown.saved?.name ?? defaultName(shown));
  };

  const go = async () => {
    if (!shown || !legal) return;
    const r = shown.saved ?? toSaved(shown, defaultName(shown));
    await setActiveRoute(r);
    onStart(shown.sport);
  };

  const gpx = async () => {
    if (!shown) return;
    const name = shown.saved?.name ?? defaultName(shown);
    const f = new File(Paths.cache, `${name.replace(/[^\w\- ]+/g, '').trim() || 'Mzansi Go route'}.gpx`);
    f.create({ overwrite: true });
    f.write(routeGpx(name, shown.sport, shown.coords));
    await Sharing.shareAsync(f.uri, { mimeType: 'application/gpx+xml', UTI: 'com.topografix.gpx' });
  };

  const openSaved = (r: SavedRoute) => {
    setShown({ coords: r.coords, distanceM: r.distanceM, ascentM: r.ascentM, sport: r.sport, kind: r.kind, style: r.style, check: null, saved: r });
  };

  const removeSaved = (r: SavedRoute) =>
    Alert.alert('Delete route?', r.name, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => { await deleteRoute(r.id); if (shown?.saved?.id === r.id) setShown(null); setRoutesTick((n) => n + 1); } },
    ]);

  const saveHome = () => {
    const p = startMode === 'pin' ? pin : here;
    if (!p) return;
    Alert.alert('Save as Home?', 'Home is kept only on this phone and is used as the start of your routes.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: async () => { await saveSettings({ home: { lat: p.lat, lon: p.lon } }); setStartMode('home'); changed(); } },
    ]);
  };

  const saved = getRoutes();
  const turns = useMemo(() => (shown ? shown.plan?.turns ?? countTurns(shown.coords) : 0), [shown]);
  const busyKm = shown?.check ? shown.check.busyM / 1000 : 0;
  const privKm = shown?.check ? shown.check.privateM / 1000 : 0;
  const gravelKm = shown?.check && shown.sport === 'bike' ? shown.check.unpavedM / 1000 : 0;
  const roughKm = shown?.check && shown.sport === 'bike' ? shown.check.roughM / 1000 : 0;
  const hits: HotspotHit[] = shown?.plan?.hotspots ?? [];

  return (
    <SafeAreaView style={T.screen}>
      <BackBar onBack={onBack} title="Plan a route" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 6, gap: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {!MAPS_OK ? (
          <PathSketch height={270} note={shown ? undefined : NO_MAP_NOTE + ' Type the finish address for A to B.'}
            lines={shown ? [{ coords: shown.coords.map(toMap), color: C.coral }] : []}
            dots={[
              ...((shown ? shown.coords[0] : start) ? [{ at: toMap(shown ? shown.coords[0] : (start as LL)), color: '#44dd88' }] : []),
              ...(kind === 'ab' && (shown ? shown.coords.length : end) ? [{ at: toMap(shown ? shown.coords[shown.coords.length - 1] : (end as LL)), color: '#ff4444' }] : []),
            ]} />
        ) : (
        <MapView ref={map} style={{ height: 270, borderRadius: 12 }} showsUserLocation {...MAP_LOOK}
          initialRegion={{ latitude: start?.lat ?? -26.2, longitude: start?.lon ?? 28.04, latitudeDelta: start ? 0.08 : 8, longitudeDelta: start ? 0.08 : 8 }}
          onPress={(e) => {
            if ((e.nativeEvent as { action?: string }).action === 'marker-press') return; // a tap on a pin, not the map
            if (addingSpot) { addSpot(toLL(e.nativeEvent.coordinate)); return; }
            if (kind === 'ab' && !shown) { setEnd(toLL(e.nativeEvent.coordinate)); setEndText(''); }
          }}
          onLongPress={(e) => { setPin(toLL(e.nativeEvent.coordinate)); setStartMode('pin'); changed(); }}>
          {useHot ? HOTSPOTS.map(([lat, lon, level, , name]) => (
            <Circle key={`h${name}${lat}`} center={{ latitude: lat, longitude: lon }} radius={HOTSPOT_RADIUS[level]}
              strokeColor={level === 1 ? 'rgba(217,53,53,0.55)' : 'rgba(217,53,53,0.3)'} strokeWidth={1}
              fillColor={level === 1 ? 'rgba(217,53,53,0.16)' : 'rgba(217,53,53,0.08)'} />
          )) : null}
          {spots.map((p, i) => (
            <React.Fragment key={`s${i}${p.lat}`}>
              <Circle center={toMap(p)} radius={p.r} strokeColor="rgba(255,176,32,0.9)" strokeWidth={2} fillColor="rgba(255,176,32,0.18)" />
              <Marker coordinate={toMap(p)} pinColor="orange" title="Avoid spot" description="Tap to remove" onPress={() => removeSpot(i)} />
            </React.Fragment>
          ))}
          {shown ? <Polyline coordinates={shown.coords.map(toMap)} strokeColor={C.coral} strokeWidth={4} /> : null}
          {(shown ? shown.coords[0] : start) ? <Marker coordinate={toMap(shown ? shown.coords[0] : (start as LL))} pinColor="green" title="Start" /> : null}
          {kind === 'ab' && (shown ? shown.coords.length : end) ? (
            <Marker coordinate={toMap(shown ? shown.coords[shown.coords.length - 1] : (end as LL))} pinColor="red" title="Finish" />
          ) : null}
        </MapView>
        )}
        {addingSpot ? (
          <View style={{ marginTop: -6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#2a1f0d', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 }}>
            <Text style={{ color: '#ffb020', fontSize: 13, fontWeight: '700' }}>Tap the map where you never want to ride</Text>
            <Pressable onPress={() => setAddingSpot(false)} hitSlop={8}><Text style={{ color: C.dim, fontSize: 13 }}>Cancel</Text></Pressable>
          </View>
        ) : null}

        {shown ? (
          <Hero>
            <Text style={T.label}>{shown.saved ? shown.saved.name : `${KIND_LABEL[shown.kind]} · ${shown.sport === 'bike' ? 'Ride' : 'Run'}`}</Text>
            <View style={{ flexDirection: 'row', marginTop: 4 }}>
              <Stat label="Distance" value={(shown.distanceM / 1000).toFixed(1)} unit="km" big />
              <Stat label="Turns" value={`${turns}`} style={{ alignItems: 'center', justifyContent: 'flex-end' }} />
              <Stat label="Climb" value={`${shown.ascentM}`} unit="m" style={{ alignItems: 'flex-end', justifyContent: 'flex-end' }} />
            </View>
            {shown.plan && Math.abs(shown.distanceM - shown.plan.target) / shown.plan.target > 0.06 ? (
              <Text style={[T.small, { color: C.warn }]}>
                {shown.kind === 'ab' && shown.distanceM > shown.plan.target ? 'The shortest legal way is longer than your distance.' : `Closest legal route to ${km} km.`}
              </Text>
            ) : null}
            <Elevation coords={shown.coords} />
            <View style={{ marginTop: 10, gap: 4 }}>
              {shown.check == null ? (
                <Text style={{ color: C.ok, fontSize: 13, fontWeight: '700' }}>✓ Legal roads (checked when saved)</Text>
              ) : shown.check.ok ? (
                <Text style={{ color: C.ok, fontSize: 13, fontWeight: '700' }}>✓ Legal roads: no freeways, no roads closed to {shown.sport === 'bike' ? 'bikes' : 'runners'}</Text>
              ) : (
                <>
                  <Text style={{ color: C.bad, fontSize: 13, fontWeight: '700' }}>✕ Not legal: this route uses</Text>
                  {shown.check.reasons.map((r) => <Text key={r} style={{ color: C.bad, fontSize: 12 }}>• {r}</Text>)}
                  <Text style={T.small}>Tap New version for another route.</Text>
                </>
              )}
              {busyKm >= 0.5 ? <Text style={{ color: C.warn, fontSize: 12 }}>⚠ {busyKm.toFixed(1)} km on national roads (legal, but busy)</Text> : null}
              {privKm >= 0.2 ? <Text style={{ color: C.warn, fontSize: 12 }}>⚠ {privKm.toFixed(1)} km on private roads (estate or farm access needed)</Text> : null}
              {gravelKm >= 0.2 ? <Text style={{ color: C.warn, fontSize: 12 }}>⚠ {gravelKm.toFixed(1)} km gravel or dirt</Text> : null}
              {roughKm >= 0.2 ? <Text style={{ color: C.warn, fontSize: 12 }}>⚠ {roughKm.toFixed(1)} km of broken road (mapped as bad surface)</Text> : null}
              {shown.plan && shown.plan.avoidM >= 50 ? <Text style={{ color: C.bad, fontSize: 12 }}>⚠ Goes through one of your avoid spots ({(shown.plan.avoidM / 1000).toFixed(1)} km): no other way. Tap New version.</Text> : null}
              {hits.map((h) => (
                <Text key={h.name} style={{ color: h.level === 1 ? C.bad : C.warn, fontSize: 12 }}>⚠ {(h.m / 1000).toFixed(1)} km through a crime hotspot ({h.name} SAPS area)</Text>
              ))}
              {shown.plan && useHot && !hits.length ? <Text style={{ color: C.ok, fontSize: 12 }}>✓ Stays out of SAPS crime hotspots</Text> : null}
              {shown.plan?.rush && shown.sport === 'bike' ? <Text style={T.small}>Rush hour now: busy roads avoided harder.</Text> : null}
            </View>
          </Hero>
        ) : null}

        {busy ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'center', paddingVertical: 10 }}>
            <ActivityIndicator color={C.coral} />
            <Text style={T.small}>{busy}</Text>
          </View>
        ) : shown ? (
          <View style={{ gap: 10 }}>
            <Btn title={`${shown.sport === 'bike' ? 'Ride' : 'Run'} this route`} onPress={go} disabled={!legal} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Btn title={shown.saved ? 'Rename' : 'Save'} kind="ghost" onPress={save} disabled={!legal} style={{ flex: 1 }} />
              <Btn title="GPX" kind="ghost" onPress={gpx} style={{ flex: 1 }} />
              {shown.plan ? <Btn title="New version" kind="ghost" onPress={() => make(true)} style={{ flex: 1.4 }} /> : null}
            </View>
            <Pressable onPress={() => setShown(null)} hitSlop={8} style={{ alignSelf: 'center', padding: 6 }}>
              <Text style={{ color: C.coral, fontSize: 14, fontWeight: '600' }}>Change settings</Text>
            </Pressable>
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            <View style={{ gap: 10 }}>
              <Segmented options={[{ value: 'bike' as PlanSport, label: 'Ride' }, { value: 'run' as PlanSport, label: 'Run' }]} value={sport}
                onChange={(v) => { setSport(v); setKmText(v === 'run' ? '10' : '40'); }} />
              <Segmented pad={16} options={[{ value: 'loop' as PlanKind, label: 'Loop' }, { value: 'outback' as PlanKind, label: 'Out & back' }, { value: 'ab' as PlanKind, label: 'A to B' }]}
                value={kind} onChange={(v) => { setKind(v); changed(); }} />
            </View>

            <View style={[T.card, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
              <Pressable onPress={() => bump(-step)} hitSlop={10} style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: C.text, fontSize: 24 }}>−</Text>
              </Pressable>
              <View style={{ alignItems: 'center' }}>
                <Text style={T.label}>{kind === 'ab' ? 'Distance (at least)' : 'Distance'}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
                  <TextInput value={kmText} onChangeText={setKmText} keyboardType="decimal-pad" selectTextOnFocus
                    style={[T.big, { fontSize: 44, minWidth: 70, textAlign: 'center', padding: 0 }]} />
                  <Text style={{ color: C.dim, fontSize: 16, fontWeight: '600' }}> km</Text>
                </View>
              </View>
              <Pressable onPress={() => bump(step)} hitSlop={10} style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: C.text, fontSize: 24 }}>+</Text>
              </Pressable>
            </View>

            <View style={{ gap: 8 }}>
              <Text style={T.label}>Start</Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Tag label="My location" on={startMode === 'here'} onPress={() => { setStartMode('here'); changed(); }} />
                {home ? <Tag label="Home" on={startMode === 'home'} onPress={() => { setStartMode('home'); changed(); }} /> : null}
                {pin ? <Tag label="Map pin" on={startMode === 'pin'} onPress={() => { setStartMode('pin'); changed(); }} /> : null}
              </View>
              <Text style={T.small}>
                {startMode === 'here' && !here ? 'Finding your location… ' : ''}Press and hold the map to start somewhere else.
              </Text>
              {startMode !== 'home' && start ? (
                <Pressable onPress={saveHome} hitSlop={6} style={{ alignSelf: 'flex-start' }}>
                  <Text style={{ color: C.coral, fontSize: 13, fontWeight: '600' }}>{home ? 'Make this my new Home' : 'Save this start as Home'}</Text>
                </Pressable>
              ) : null}
            </View>

            {kind === 'ab' ? (
              <View style={{ gap: 8 }}>
                <Text style={T.label}>Finish</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput value={endText} onChangeText={setEndText} placeholder="Place or address" placeholderTextColor={C.dim}
                    onSubmitEditing={findEnd} returnKeyType="search"
                    style={{ flex: 1, color: C.text, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 }} />
                  <Btn title="Find" kind="ghost" onPress={findEnd} style={{ minHeight: 44 }} />
                </View>
                <Text style={T.small}>{end ? '✓ Finish set. ' : ''}Or tap the map. Longer than the direct way? The route takes a detour to make up the distance.</Text>
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                <Text style={T.label}>Head</Text>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  {(['any', 'N', 'E', 'S', 'W'] as Dir[]).map((d) => (
                    <Tag key={d} label={d === 'any' ? 'Any way' : d === 'N' ? 'North' : d === 'E' ? 'East' : d === 'S' ? 'South' : 'West'} on={dir === d} onPress={() => setDir(d)} />
                  ))}
                </View>
              </View>
            )}

            <View style={{ gap: 8 }}>
              <Text style={T.label}>Safety</Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Tag label="Avoid crime hotspots" on={useHot} onPress={toggleHot} />
                {MAPS_OK ? <Tag label={addingSpot ? 'Tap the map…' : '+ Avoid spot'} on={addingSpot} onPress={() => setAddingSpot(!addingSpot)} /> : null}
              </View>
              <Text style={T.small}>
                {useHot ? (MAPS_OK ? 'Red circles: the worst SAPS areas for street robbery (Jul-Sep 2025 and 2026). ' : 'Routes go around the worst SAPS areas for street robbery (Jul-Sep 2025 and 2026). ') : ''}
                {!MAPS_OK ? (spots.length ? `${spots.length} avoid spot${spots.length > 1 ? 's' : ''}: routes never go there.` : '') : spots.length ? `${spots.length} avoid spot${spots.length > 1 ? 's' : ''} (orange): routes never go there. Tap one to remove it.` : 'Add your own spots routes must never use.'}
              </Text>
            </View>

            {sport === 'bike' ? (
              <View style={{ gap: 8 }}>
                <Text style={T.label}>Roads</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Tag label="Quiet roads" on={style === 'quiet'} onPress={() => setStyle('quiet')} />
                  <Tag label="Straight & fast" on={style === 'fast'} onPress={() => setStyle('fast')} />
                </View>
              </View>
            ) : null}

            <Btn title="Make route" onPress={() => make(false)} disabled={!km} />
            <Text style={[T.small, { textAlign: 'center' }]}>
              Never uses freeways or roads closed to {sport === 'bike' ? 'bikes' : 'runners'}.{sport === 'bike' ? ' Prefers quiet tarred roads, more so in rush hour.' : ''} Map data: OpenStreetMap. Crime: {HOTSPOT_SOURCE}. Check the route before you go.
            </Text>

            {saved.length ? (
              <View style={{ gap: 8, marginTop: 6 }}>
                <Text style={T.label}>Saved routes</Text>
                {saved.map((r) => (
                  <Pressable key={r.id} onPress={() => openSaved(r)} onLongPress={() => removeSaved(r)} delayLongPress={500}
                    style={({ pressed }) => [T.card, { paddingVertical: 12, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.7 : 1 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[T.body, { fontWeight: '600' }]} numberOfLines={1}>{r.name}</Text>
                      <Text style={T.small}>{r.sport === 'bike' ? 'Ride' : 'Run'} · {KIND_LABEL[r.kind]} · {r.ascentM} m climb</Text>
                    </View>
                    <Text style={[T.num, { color: C.coral, fontSize: 18 }]}>{(r.distanceM / 1000).toFixed(1)}<Text style={T.small}> km</Text></Text>
                  </Pressable>
                ))}
                <Text style={[T.small, { textAlign: 'center' }]}>Hold a route to delete it.</Text>
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
