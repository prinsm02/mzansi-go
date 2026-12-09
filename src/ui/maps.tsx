// Map helpers for both phones.
// iPhone: Apple Maps (no key). Android: Google Maps, which needs an API key baked into the build
// (GitHub secret GOOGLE_MAPS_ANDROID_KEY, written into app.json by the build). Without that key the
// Google map would crash the app, so Android then draws the lines on a plain dark card instead (PathSketch).
import React, { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import Constants from 'expo-constants';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { C, T } from './kit.tsx';

type LL = { latitude: number; longitude: number };

export const MAPS_OK: boolean = Platform.OS !== 'android' || Constants.expoConfig?.extra?.androidMaps === true;

// Google's dark map style (Android). Apple Maps uses userInterfaceStyle instead.
const DARK_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#1d1f22' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a8f98' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#111214' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2c2f34' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#3a3e45' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0e1a24' }] },
];

// Spread onto every <MapView>: dark look on both platforms.
export const MAP_LOOK = Platform.OS === 'ios'
  ? ({ userInterfaceStyle: 'dark', mapType: 'mutedStandard' } as const)
  : ({ customMapStyle: DARK_STYLE, mapType: 'standard', toolbarEnabled: false } as const);

export type SketchLine = { coords: LL[]; color: string; width?: number };
export type SketchDot = { at: LL; color: string; r?: number };

// Lines on a plain card, fitted to the box. Used on Android until the Google Maps key is in the build.
export function PathSketch({ lines, dots = [], height, note }: { lines: SketchLine[]; dots?: SketchDot[]; height: number; note?: string }) {
  const [w, setW] = useState(0);
  const all = [...lines.flatMap((l) => l.coords), ...dots.map((d) => d.at)];
  let body: React.ReactNode = null;
  if (w > 0 && all.length) {
    const midLat = all.reduce((s, p) => s + p.latitude, 0) / all.length;
    const k = Math.cos((midLat * Math.PI) / 180);
    const xs = all.map((p) => p.longitude * k), ys = all.map((p) => -p.latitude);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const pad = 18;
    const span = Math.max(x1 - x0, y1 - y0, 1e-4);
    const s = Math.min((w - pad * 2) / Math.max(x1 - x0, span * 0.05), (height - pad * 2) / Math.max(y1 - y0, span * 0.05));
    const ox = (w - (x1 - x0) * s) / 2, oy = (height - (y1 - y0) * s) / 2;
    const px = (p: LL) => `${((p.longitude * k - x0) * s + ox).toFixed(1)},${((-p.latitude - y0) * s + oy).toFixed(1)}`;
    body = (
      <Svg width={w} height={height}>
        {lines.filter((l) => l.coords.length > 1).map((l, i) => (
          <Polyline key={i} points={l.coords.map(px).join(' ')} fill="none" stroke={l.color} strokeWidth={l.width ?? 4} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {dots.map((d, i) => {
          const [cx, cy] = px(d.at).split(',').map(Number);
          return <Circle key={`d${i}`} cx={cx} cy={cy} r={d.r ?? 6} fill={d.color} stroke="#0d0d0d" strokeWidth={2} />;
        })}
      </Svg>
    );
  }
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height, borderRadius: 12, overflow: 'hidden', backgroundColor: C.card, borderWidth: 1, borderColor: C.line }}>
      {body}
      {note ? (
        <View style={{ position: 'absolute', left: 10, right: 10, top: 8 }} pointerEvents="none">
          <Text style={[T.small, { color: C.dim }]} numberOfLines={2}>{note}</Text>
        </View>
      ) : null}
    </View>
  );
}

export const NO_MAP_NOTE = 'Street map on Android comes with the Google Maps key. Your route is drawn here meanwhile.';
