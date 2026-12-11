// Live: the time is the hero, distance + pace under it, then time and pace per km. Nothing else.
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MapView, { Polyline } from 'react-native-maps';
import { MAP_LOOK, MAPS_OK, NO_MAP_NOTE, PathSketch } from '../ui/maps.tsx';
import { useKeepAwake } from 'expo-keep-awake';
import { BackBar, Btn, C, Hero, HoldBtn, Stat, T } from '../ui/kit.tsx';
import { activeSeconds, currentSpeed, getLive, onLive, pause, resume, finish, type Live } from '../tracking/tracker.ts';
import { getSettings, onSettings, saveSettings } from '../lib/settings.ts';
import type { TurnDir } from '../lib/cues.ts';
import { getActiveRoute } from '../lib/savedRoutes.ts';
import { fmtDuration, fmtPace, kmh, SPORT_LABEL } from '../lib/geo.ts';

function KeepAwake() {
  useKeepAwake();
  return null;
}

const ARROW: Record<TurnDir, string> = { left: '←', right: '→', 'sharp left': '↙', 'sharp right': '↘', 'slight left': '↖', 'slight right': '↗', around: '↶' };
const DIR_WORD: Record<TurnDir, string> = { left: 'Turn left', right: 'Turn right', 'sharp left': 'Sharp left', 'sharp right': 'Sharp right', 'slight left': 'Keep left', 'slight right': 'Keep right', around: 'Turn around' };
const far = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);

const Toggle = ({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) => (
  <Pressable onPress={onPress} hitSlop={6}
    style={{ paddingVertical: 5, paddingHorizontal: 11, borderRadius: 999, borderWidth: 1, borderColor: on ? C.red : C.line, backgroundColor: on ? '#1d1111' : C.card }}>
    <Text style={{ color: on ? C.text : C.dim, fontSize: 12, fontWeight: '700' }}>{label} {on ? 'on' : 'off'}</Text>
  </Pressable>
);

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

export default function LiveScreen({ onFinished, onBack }: { onFinished: (id: string | null) => void; onBack: () => void }) {
  const [s, setS] = useState(getSettings());
  useEffect(() => { const off = onSettings(setS); return () => { off(); }; }, []);
  const [live, setLive] = useState<Live>(getLive());
  const [, setNow] = useState(0);
  const map = useRef<MapView>(null);
  const guide = getActiveRoute(); // route from the planner, drawn under your own line (read every render: a new course replaces it)
  const guideLine = guide ? guide.coords.map((p) => ({ latitude: p.lat, longitude: p.lon })) : null;
  const rejoinLine = live.nav?.rejoin ? live.nav.rejoin.map((p) => ({ latitude: p.lat, longitude: p.lon })) : null;

  useEffect(() => {
    const off = onLive(setLive);
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => { off(); clearInterval(t); };
  }, []);

  useEffect(() => {
    const last = live.path[live.path.length - 1];
    if (last && map.current) map.current.animateCamera({ center: last }, { duration: 500 });
  }, [live.path.length]);

  const secs = activeSeconds();
  const speedNow = currentSpeed();
  const swim = live.sport.startsWith('swim');
  const bike = live.sport === 'bike';
  const per = swim ? 100 : 1000;
  const paused = live.status === 'paused' || live.autoPaused;
  const gpsOk = live.gpsAccuracy != null && live.gpsAccuracy <= 15;

  const splitLine = (sec: number) => (bike ? `${kmh(per / sec).toFixed(1)} km/h` : `${fmtPace(per / sec, per)} ${swim ? 'min/100m' : 'min/km'}`);
  const recent = live.splits.map((sec, i) => ({ n: i + 1, sec })).slice(-4).reverse();
  const best = live.splits.length ? Math.min(...live.splits) : 0;

  return (
    <SafeAreaView style={T.screen}>
      {s.keepScreenOn ? <KeepAwake /> : null}
      <BackBar onBack={onBack} title="still recording" />
      <View style={{ flex: 1, padding: 20, gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <Text style={[T.label, { flex: 1, color: !live.gpsReady || paused ? C.warn : C.coral }]} numberOfLines={1}>● {live.status === 'paused' ? 'Paused' : live.autoPaused ? 'Auto-paused' : !live.gpsReady ? 'Finding GPS' : SPORT_LABEL[live.sport]}</Text>
          <Text style={[T.label, { color: !live.gpsReady ? C.warn : gpsOk ? C.ok : C.warn }]}>{!live.gpsReady ? (Date.now() - live.startedAt > 30000 ? 'Go outside' : 'Stand still') : gpsOk ? 'GPS good' : 'Weak GPS'}</Text>
        </View>

        {guide ? (
          <Text style={[T.small, { marginTop: -6 }]} numberOfLines={1}>Route: <Text style={{ color: C.text }}>{guide.name}</Text> · {(guide.distanceM / 1000).toFixed(1)} km{live.nav ? ` · ${far(live.nav.leftM)} to go` : ''}</Text>
        ) : null}
        {live.nav ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: -4, backgroundColor: live.nav.off ? '#2a1f0d' : C.card, borderRadius: 12, borderWidth: 1, borderColor: live.nav.off ? '#ffb020' : C.line, paddingVertical: 8, paddingHorizontal: 12 }}>
            <Text style={{ color: live.nav.off ? '#ffb020' : C.coral, fontSize: 30, fontWeight: '800', width: 34, textAlign: 'center' }}>{live.nav.off ? '!' : live.nav.nextDir ? ARROW[live.nav.nextDir] : '↑'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.text, fontSize: 16, fontWeight: '800' }} numberOfLines={1}>
                {live.nav.off ? `Off route · ${far(live.nav.offM)} away` : live.nav.nextDir ? DIR_WORD[live.nav.nextDir] : 'Straight on'}
              </Text>
              <Text style={T.small} numberOfLines={1}>
                {live.nav.off ? (live.nav.rejoin ? 'Follow the blue line back to the route' : 'Head back to the route') : live.nav.nextInM != null ? `in ${far(live.nav.nextInM)}` : 'to the finish'}
              </Text>
            </View>
            <View style={{ gap: 6 }}>
              <Toggle label="Voice" on={s.routeVoice} onPress={() => saveSettings({ routeVoice: !s.routeVoice })} />
              <Toggle label="Buzz" on={s.routeBuzz} onPress={() => saveSettings({ routeBuzz: !s.routeBuzz })} />
            </View>
          </View>
        ) : null}
        {s.showMap || guide ? (
          live.path.length > 0 || guideLine ? (
            !MAPS_OK ? (
              <PathSketch height={guide ? 200 : 150} note={live.path.length < 2 ? NO_MAP_NOTE : undefined}
                lines={[...(guideLine ? [{ coords: guideLine, color: 'rgba(240,240,240,0.45)', width: 6 }] : []), ...(rejoinLine ? [{ coords: rejoinLine, color: '#4a9eff', width: 4 }] : []), { coords: live.path, color: C.coral, width: 4 }]}
                dots={live.path.length ? [{ at: live.path[live.path.length - 1], color: '#4a9eff', r: 7 }] : []} />
            ) :
            <MapView ref={map} style={{ height: guide ? 200 : 150, borderRadius: 12 }} showsUserLocation followsUserLocation={!live.path.length} {...MAP_LOOK}
              initialCamera={{ center: live.path[0] ?? guideLine![0], zoom: guide ? 15 : 16, heading: 0, pitch: 0 }}>
              {guideLine ? <Polyline coordinates={guideLine} strokeColor="rgba(240,240,240,0.55)" strokeWidth={6} /> : null}
              {rejoinLine ? <Polyline coordinates={rejoinLine} strokeColor="#4a9eff" strokeWidth={4} lineDashPattern={[8, 6]} /> : null}
              {live.path.length > 1 ? <Polyline coordinates={live.path} strokeColor={C.coral} strokeWidth={4} /> : null}
            </MapView>
          ) : (
            <View style={{ height: 150, borderRadius: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
              <Text style={[T.small, { textAlign: 'center' }]}>Map starts when GPS locks on.</Text>
            </View>
          )
        ) : null}

        <Hero>
          <Text style={T.label}>Time</Text>
          <Text style={[T.big, { fontSize: s.showBigNumbers ? 68 : 52 }]} adjustsFontSizeToFit numberOfLines={1}>{fmtDuration(secs)}</Text>
          <View style={{ flexDirection: 'row', marginTop: 8 }}>
            <Stat label="Distance" value={swim ? `${Math.round(live.distanceM)}` : (live.distanceM / 1000).toFixed(2)} unit={swim ? 'm' : 'km'} />
            {bike
              ? <Stat label="Speed" value={kmh(speedNow).toFixed(1)} unit="km/h" />
              : <Stat label="Pace" value={fmtPace(speedNow, per)} unit={swim ? 'min/100m' : 'min/km'} />}
          </View>
        </Hero>

        {recent.length ? (
          <View>
            <Text style={[T.label, { marginBottom: 6 }]}>{swim ? 'Per 100 m' : 'Per km'}</Text>
            {recent.map((r) => (
              <View key={r.n} style={{ flexDirection: 'row', paddingVertical: 7, borderBottomWidth: 1, borderColor: C.line }}>
                <Text style={[T.small, { width: 56 }]}>{swim ? `${r.n * 100} m` : `Km ${r.n}`}</Text>
                <Text style={[T.num, { flex: 1, fontSize: 15, fontWeight: '600' }]}>{mmss(r.sec)}</Text>
                <Text style={[T.num, { fontSize: 15, color: r.sec === best ? C.coral : C.text }]} numberOfLines={1}>{splitLine(r.sec)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {!live.gpsReady && Date.now() - live.startedAt > 30000 ? (
          <Text style={[T.small, { color: C.warn }]}>No GPS lock yet. Step outside, away from buildings and trees, and hold the phone still for a few seconds.</Text>
        ) : null}
        {live.mode === 'foreground' ? <Text style={[T.small, { color: C.warn }]}>Test mode: keep the screen on.</Text> : null}
        <View style={{ flex: 1 }} />

        <View style={{ flexDirection: 'row', gap: 12 }}>
          {live.status === 'paused'
            ? <Btn title="Resume" kind="gold" onPress={resume} style={{ flex: 1, minHeight: 66 }} />
            : <Btn title="Pause" kind="ghost" onPress={pause} style={{ flex: 1, minHeight: 66 }} />}
          <HoldBtn title="Finish" onDone={async () => { const r = await finish(); onFinished(r?.id ?? null); }} style={{ flex: 1, minHeight: 66 }} />
        </View>
      </View>
    </SafeAreaView>
  );
}
