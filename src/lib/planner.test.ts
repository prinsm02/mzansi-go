// Run with: node --test src/lib/planner.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { ascent, bearing, dist, legalCheck, loopWaypoints, makePlan, move, parseBrouter, profileFor, routeGpx, routeUrl, type Fetcher, type LL, type Way } from './planner.ts';

const START: LL = { lat: -26.157, lon: 28.028 };

test('move and dist agree', () => {
  const p = move(START, 90, 5000);
  assert.ok(Math.abs(dist(START, p) - 5000) < 1);
  assert.ok(Math.abs(bearing(START, p) - 90) < 0.5);
});

test('loop waypoints sit on a circle through the start', () => {
  const r = 3000;
  const c = move(START, 45, r);
  for (const w of loopWaypoints(START, 45, r)) assert.ok(Math.abs(dist(c, w) - r) < 2);
  assert.ok(Math.abs(dist(c, START) - r) < 2);
});

test('legal check: freeways, expressways and no-bike roads are illegal; trunk is only busy', () => {
  const ways: Way[] = [
    { tags: { highway: 'residential' }, distM: 1000 },
    { tags: { highway: 'motorway' }, distM: 200 },
    { tags: { highway: 'motorway_link' }, distM: 50 },
    { tags: { highway: 'trunk', motorroad: 'yes' }, distM: 300 },
    { tags: { highway: 'primary', bicycle: 'no' }, distM: 100 },
    { tags: { highway: 'trunk' }, distM: 700 },
    { tags: { highway: 'service', access: 'private' }, distM: 80 },
  ];
  const c = legalCheck(ways, 'bike');
  assert.equal(c.ok, false);
  assert.equal(c.illegalM, 650);
  assert.equal(c.busyM, 700);
  assert.equal(c.privateM, 80);
  assert.ok(c.reasons.some((r) => r.startsWith('Freeway')));
  // bicycle=no does not stop a runner, foot=no does
  const run = legalCheck([{ tags: { highway: 'primary', bicycle: 'no' }, distM: 100 }, { tags: { highway: 'path', foot: 'no' }, distM: 40 }], 'run');
  assert.equal(run.illegalM, 40);
  assert.equal(legalCheck([{ tags: { highway: 'tertiary' }, distM: 500 }], 'bike').ok, true);
});

test('profiles and url', () => {
  assert.equal(profileFor('bike', 'quiet'), 'fastbike-lowtraffic');
  assert.equal(profileFor('bike', 'fast'), 'fastbike');
  assert.equal(profileFor('run', 'quiet'), 'hiking-mountain');
  const u = routeUrl([START, { lat: -26.1, lon: 28.05 }], 'fastbike');
  assert.match(u, /^https:\/\/brouter\.de\/brouter\?lonlats=28\.028000,-26\.157000%7C28\.050000,-26\.100000&profile=fastbike/);
});

test('ascent ignores small wobbles', () => {
  const pts = [100, 102, 99, 110, 108, 120, 100].map((e, i) => ({ lat: 0, lon: i * 0.001, ele: e }));
  assert.equal(ascent(pts), 20); // 100 -> 110 -> 120 (the 2-3 m wobbles do not count)
});

// A fake BRouter: draws a straight line through the points; road distance = 1.3 x straight line.
function fakeBrouter(highway = 'residential'): Fetcher {
  return async (url: string) => {
    const ll = decodeURIComponent(url.split('lonlats=')[1].split('&')[0]).split('|').map((s) => s.split(',').map(Number));
    let len = 0;
    for (let i = 1; i < ll.length; i++) len += dist({ lat: ll[i - 1][1], lon: ll[i - 1][0] }, { lat: ll[i][1], lon: ll[i][0] }) * 1.3;
    const body = {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {
          'track-length': String(Math.round(len)),
          messages: [['Longitude', 'Latitude', 'Elevation', 'Distance', 'WayTags'], ['0', '0', '0', String(Math.round(len)), `highway=${highway} surface=asphalt`]],
        },
        geometry: { type: 'LineString', coordinates: ll.map(([lon, lat], i) => [lon, lat, 1500 + i * 10]) },
      }],
    };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
}

test('parse a BRouter answer', () => {
  const leg = parseBrouter(JSON.stringify({ features: [{ properties: { 'track-length': '1234', messages: [['Distance', 'WayTags'], ['1234', 'highway=primary bicycle=yes']] }, geometry: { coordinates: [[28, -26, 1600], [28.01, -26]] } }] }));
  assert.equal(leg.lengthM, 1234);
  assert.equal(leg.coords[1].ele, null);
  assert.deepEqual(leg.ways[0].tags, { highway: 'primary', bicycle: 'yes' });
});

test('loop, out-and-back and A to B come out close to the distance asked', async () => {
  const f = fakeBrouter();
  const loop = await makePlan({ sport: 'bike', kind: 'loop', style: 'quiet', targetM: 40000, start: START, bearing: 0 }, f);
  assert.ok(Math.abs(loop.distanceM - 40000) / 40000 <= 0.05, `loop ${loop.distanceM}`);
  const a = loop.coords[0], z = loop.coords[loop.coords.length - 1];
  assert.deepEqual([a.lat, a.lon], [z.lat, z.lon]); // ends where it starts
  const ob = await makePlan({ sport: 'run', kind: 'outback', style: 'quiet', targetM: 12000, start: START, bearing: 90 }, f);
  assert.ok(Math.abs(ob.distanceM - 12000) / 12000 <= 0.05, `outback ${ob.distanceM}`);
  assert.equal(ob.end, START);
  const B = move(START, 30, 8000);
  const ab = await makePlan({ sport: 'bike', kind: 'ab', style: 'fast', targetM: 25000, start: START, end: B }, f);
  assert.ok(Math.abs(ab.distanceM - 25000) / 25000 <= 0.05, `ab ${ab.distanceM}`);
  const short = await makePlan({ sport: 'bike', kind: 'ab', style: 'fast', targetM: 2000, start: START, end: B }, f);
  assert.ok(short.distanceM > 10000); // shortest legal way is longer than asked: use it
});

test('a freeway from the router is caught', async () => {
  const p = await makePlan({ sport: 'bike', kind: 'outback', style: 'fast', targetM: 10000, start: START, bearing: 0 }, fakeBrouter('motorway'));
  assert.equal(p.check.ok, false);
});

test('GPX has every point', () => {
  const g = routeGpx('Test & loop', 'bike', [{ lat: -26, lon: 28, ele: 1600 }, { lat: -26.01, lon: 28.01, ele: null }]);
  assert.equal((g.match(/<trkpt/g) || []).length, 2);
  assert.match(g, /Test &amp; loop/);
});
