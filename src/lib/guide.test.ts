import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Guide } from './guide.ts';

const line = (lat: number, lon: number, dLat: number, dLon: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({ lat: lat + dLat * i, lon: lon + dLon * i }));
// 1 km north (points every ~11 m), then right (east) for 1 km
const north = line(-26, 28, 0.0001, 0, 91);
const east = line(north[90].lat, north[90].lon + 0.0001, 0, 0.0001, 90);
const route = [...north, ...east];

function ride(g: Guide, pts: { lat: number; lon: number }[], t0 = 0, stepS = 2) {
  const all: string[] = [];
  pts.forEach((p, i) => g.update(p, t0 + i * stepS * 1000).forEach((e) => all.push(`${e.kind}:${e.text}:${e.buzz}`)));
  return all;
}

test('turn alerts: "in 300 metres" then "now", right turn buzzes right, then finish', () => {
  const g = new Guide(route, { sport: 'bike' });
  const ev = ride(g, route);
  const soon = ev.findIndex((e) => e.startsWith('soon:In 300 metres, turn right') || /soon:In (2|3)\d0 metres, turn right/.test(e));
  const now = ev.findIndex((e) => e === 'now:Turn right now.:right');
  assert.ok(soon >= 0 && now > soon, ev.join('\n'));
  assert.ok(ev[ev.length - 1].startsWith('finish:'));
  assert.equal(ev.filter((e) => e.startsWith('now:')).length, 1);
});

test('off route: alert after 10 s, back on: "back on the route"; no new course before 5 minutes', () => {
  const g = new Guide(route, { sport: 'bike' });
  ride(g, north.slice(0, 30));
  // wander 100 m west of the route for 60 s
  const offPts = Array.from({ length: 30 }, (_, i) => ({ lat: north[30].lat + 0.00005 * i, lon: 27.999 }));
  const ev = ride(g, offPts, 60_000);
  assert.ok(ev.some((e) => e.startsWith('off:Off route.')), ev.join('\n'));
  assert.ok(!ev.some((e) => e.startsWith('reroute:')));
  assert.ok(g.isOff);
  const t = g.rejoinTarget();
  assert.ok(t.lat > north[30].lat - 0.0002); // ahead of where you left, not back at the start
  const back = ride(g, north.slice(40, 50), 200_000);
  assert.ok(back.some((e) => e.startsWith('back:')), back.join('\n'));
  assert.ok(!g.isOff);
});

test('off route for 5 minutes: asks for a new course once', () => {
  const g = new Guide(route, { sport: 'run' });
  ride(g, north.slice(0, 20));
  const offPts = Array.from({ length: 200 }, () => ({ lat: north[20].lat, lon: 27.998 }));
  const ev = ride(g, offPts, 100_000, 2); // 400 s off
  assert.equal(ev.filter((e) => e.startsWith('reroute:')).length, 1);
});

test('a road path back to the route gives its own turn cues', () => {
  const g = new Guide(route, { sport: 'bike' });
  ride(g, north.slice(0, 30));
  const west = line(north[30].lat, 27.999, 0, 0, 8);
  ride(g, west, 60_000);
  assert.ok(g.isOff);
  // path back: north 200 m, then right (east) to the route
  const up = line(north[30].lat, 27.999, 0.0001, 0, 20);
  const across = line(up[19].lat, 27.999 + 0.0001, 0, 0.0001, 10);
  g.setRejoin([...up, ...across]);
  const ev = ride(g, up, 80_000);
  assert.ok(ev.some((e) => /turn right/i.test(e)), ev.join('\n'));
  assert.ok(g.state(up[5]).rejoin);
});

test('screen state: next turn and what is left', () => {
  const g = new Guide(route, { sport: 'bike' });
  ride(g, north.slice(0, 50));
  const s = g.state(north[49]);
  assert.equal(s.nextDir, 'right');
  assert.ok(s.nextInM! > 300 && s.nextInM! < 500);
  assert.ok(s.leftM > 1250 && s.leftM < 1450, String(s.leftM));
});
