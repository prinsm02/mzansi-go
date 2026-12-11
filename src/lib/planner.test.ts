// Run with: node --test src/lib/planner.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ascent, bearing, clearOf, dist, hotspotsNear, insideCircles, isRushHour, legalCheck, loopWaypoints, makePlan, move, parseBrouter, profileFor, profileParams,
  resetRideProfile, reuseShare, rideProfileId, routeGpx, routeUrl, trimSpurs, type Fetcher, type LL, type Way,
  setRouteServer, routeServer, triangleWaypoints, TRIANGLE_PERIM, TURN_COST, BROUTER, overlapShare, trail, cutExcursions,
} from './planner.ts';
import { HOTSPOTS } from '../data/hotspots.ts';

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

// ---------- v1.3.0 ----------
test('dead-end stubs are cut out of the route', () => {
  const P = (lat: number, lon: number) => ({ lat, lon, ele: null });
  // along a road, down a dead end (3 points) and back, then on
  const c = [P(0, 0), P(0, 1), P(1, 1), P(2, 1), P(1, 1), P(0, 1), P(0, 2)];
  assert.deepEqual(trimSpurs(c).map((p) => [p.lat, p.lon]), [[0, 0], [0, 1], [0, 2]]);
  // a real loop is left alone
  const loop = [P(0, 0), P(0, 1), P(1, 1), P(1, 0), P(0, 0)];
  assert.equal(trimSpurs(loop).length, 5);
});

test('reuse share: a loop is 0, the same road there and back is 1', () => {
  const a = { lat: -26, lon: 28 }, b = { lat: -26, lon: 28.01 }, c = { lat: -26.01, lon: 28.01 };
  assert.equal(reuseShare([a, b, c, a]), 0);
  assert.ok(Math.abs(reuseShare([a, b, c, b, a]) - 1) < 1e-9);
});

test('rush hour is weekday mornings and afternoons only', () => {
  assert.equal(isRushHour(new Date(2026, 11, 8, 7, 15)), true); // Tue 07:15
  assert.equal(isRushHour(new Date(2026, 11, 8, 12, 0)), false);
  assert.equal(isRushHour(new Date(2026, 11, 8, 17, 0)), true);
  assert.equal(isRushHour(new Date(2026, 11, 12, 7, 15)), false); // Saturday
});

test('profile settings: quiet roads avoid traffic more, rush hour more again', () => {
  const q = profileParams('bike', 'quiet', false, true), qr = profileParams('bike', 'quiet', true, true), f = profileParams('bike', 'fast', false, true);
  assert.ok(qr.consider_traffic > q.consider_traffic && q.consider_traffic > f.consider_traffic);
  assert.ok(qr.busy_extra > q.busy_extra);
  assert.equal(profileParams('bike', 'quiet', false, false).busy_extra, undefined); // stock profile does not know it
  assert.equal(profileParams('run', 'quiet', true, false).correctMisplacedViaPoints, 1);
  const u = routeUrl([START, { lat: -26.1, lon: 28.05 }], 'custom_1', { consider_traffic: 2.5 }, [{ lat: -26.2, lon: 28.04, r: 400 }, { lat: -26.19, lon: 28.03, r: 2000, weight: 4 }]);
  assert.match(u, /&profile:consider_traffic=2\.5/);
  assert.match(u, /&nogos=28\.04000,-26\.20000,400%7C28\.03000,-26\.19000,2000,4/);
});

test('hotspots: data is sane and the nearest are picked', () => {
  assert.ok(HOTSPOTS.length > 100);
  for (const [lat, lon] of HOTSPOTS) assert.ok(lat < -22 && lat > -35 && lon > 16 && lon < 33);
  const jhb = hotspotsNear({ lat: -26.2041, lon: 28.0473 }, 5000);
  assert.ok(jhb.some((h) => h.name === 'JHB Central' && h.weight === 4));
  assert.ok(jhb.length <= 40);
  assert.equal(hotspotsNear({ lat: -33.0, lon: 22.0 }, 3000).length, 0); // the Karoo
  const m = insideCircles([{ lat: -26.2, lon: 28.0 }, { lat: -26.2, lon: 28.02 }], [{ lat: -26.2, lon: 28.01, r: 500 }]);
  assert.ok(m[0] > 0 && m[0] < 2100);
});

test('gravel and broken roads are counted', () => {
  const c = legalCheck([
    { tags: { highway: 'residential', surface: 'gravel' }, distM: 300 },
    { tags: { highway: 'track', tracktype: 'grade3' }, distM: 200 },
    { tags: { highway: 'tertiary', surface: 'asphalt', smoothness: 'bad' }, distM: 150 },
    { tags: { highway: 'tertiary', surface: 'asphalt' }, distM: 900 },
  ], 'bike');
  assert.equal(c.unpavedM, 500);
  assert.equal(c.roughM, 150);
  assert.equal(c.ok, true);
});

test('our ride profile is uploaded once and used; stock profile if the upload fails', async () => {
  resetRideProfile();
  const seen: string[] = [];
  const base = fakeBrouter();
  const f: Fetcher = async (url, init) => {
    seen.push(init?.method === 'POST' ? 'UPLOAD' : url);
    if (init?.method === 'POST') return { ok: true, status: 200, text: async () => JSON.stringify({ profileid: 'custom_42' }) };
    return base(url);
  };
  await makePlan({ sport: 'bike', kind: 'loop', style: 'quiet', targetM: 20000, start: START, bearing: 0, rush: true }, f);
  await makePlan({ sport: 'bike', kind: 'loop', style: 'quiet', targetM: 20000, start: START, bearing: 0 }, f);
  assert.equal(seen.filter((x) => x === 'UPLOAD').length, 1);
  assert.ok(seen.filter((x) => x !== 'UPLOAD').every((u) => u.includes('profile=custom_42')));
  resetRideProfile();
  assert.equal(await rideProfileId(async () => { throw new Error('offline'); }), null);
  resetRideProfile();
});

test('a loop in central Joburg keeps hotspots as no-go circles and reports what it passes', async () => {
  resetRideProfile();
  let last = '';
  const base = fakeBrouter();
  const f: Fetcher = async (url, init) => { if (init?.method === 'POST') throw new Error('no upload'); last = url; return base(url); };
  const p = await makePlan({ sport: 'bike', kind: 'loop', style: 'quiet', targetM: 15000, start: { lat: -26.2041, lon: 28.0473 }, bearing: 0, avoid: [{ lat: -26.19, lon: 28.06, r: 400 }] }, f);
  assert.match(last, /nogos=28\.06000,-26\.19000,400%7C/); // own spot first, hard (no weight)
  assert.match(last, /profile=fastbike-lowtraffic/); // upload failed: stock profile
  assert.ok(Array.isArray(p.hotspots));
  const none = await makePlan({ sport: 'bike', kind: 'loop', style: 'quiet', targetM: 15000, start: { lat: -26.2041, lon: 28.0473 }, bearing: 0, hotspots: false }, f);
  assert.doesNotMatch(last, /,2000,4|,1500,2/); // no hotspot circles (circles on roads already ridden are fine)
  assert.equal(none.hotspots.length, 0);
  resetRideProfile();
});

test('a turn point inside a hotspot is moved out of it', () => {
  const c = [{ lat: -26.2, lon: 28.04, r: 2000, weight: 4 }, { lat: -26.2, lon: 28.08, r: 1500, weight: 2 }];
  const q = clearOf({ lat: -26.205, lon: 28.045 }, c);
  for (const k of c) assert.ok(dist(q, k) >= k.r);
  const free = { lat: -26.0, lon: 28.0 };
  assert.deepEqual(clearOf(free, c), free);
});

test('few turns: our profiles get a turn cost, straight & fast more than quiet, runs too', () => {
  const q = profileParams('bike', 'quiet', false, true), f = profileParams('bike', 'fast', false, true), r = profileParams('run', 'quiet', false, true);
  assert.equal(q.turn_cost, TURN_COST.quiet);
  assert.ok(f.turn_cost > q.turn_cost && q.turn_cost > 90);
  assert.ok(f.road_change_cost > q.road_change_cost);
  assert.equal(r.turn_cost, TURN_COST.run);
  assert.equal(profileParams('bike', 'quiet', false, false).turn_cost, undefined); // stock profile does not know it
});

test('loop triangle: 2 turn points, perimeter as planned', () => {
  const w = triangleWaypoints(START, 0, 5000);
  assert.equal(w.length, 2);
  const per = dist(START, w[0]) + dist(w[0], w[1]) + dist(w[1], START);
  assert.ok(Math.abs(per - TRIANGLE_PERIM * 5000) < 50);
});

test('own route server first, public server as fallback', () => {
  setRouteServer('https://route.example.com/brouter/');
  assert.equal(routeServer(), 'https://route.example.com/brouter');
  assert.match(routeUrl([START, START], 'x'), /^https:\/\/route\.example\.com\/brouter\?/);
  setRouteServer('http://insecure.example.com'); // only https is accepted
  assert.equal(routeServer(), BROUTER);
  setRouteServer(null);
  assert.equal(routeServer(), BROUTER);
});

test('own server down: the plan is made on the public server', async () => {
  resetRideProfile();
  setRouteServer('https://down.example.com/brouter');
  const seen: string[] = [];
  const base = fakeBrouter();
  const f: Fetcher = async (u, i) => { seen.push(u); if (u.startsWith('https://down.example.com')) throw new Error('offline'); return base(u, i); };
  const p = await makePlan({ sport: 'bike', kind: 'outback', style: 'quiet', targetM: 10000, start: START, bearing: 0 }, f);
  assert.ok(p.distanceM > 0);
  assert.ok(seen.some((u) => u.startsWith(BROUTER)));
  setRouteServer(null);
});

test('the same road twice is seen, also on the other side of a dual carriageway', () => {
  const out = Array.from({ length: 100 }, (_, i) => ({ lat: -26 + 0.0001 * i, lon: 28 }));
  const back = out.slice().reverse().map((p) => ({ lat: p.lat, lon: p.lon + 0.0002 })); // 20 m to the side
  assert.ok(overlapShare([...out, ...back]) > 0.8);
  // a real loop (square) has no overlap
  const sq = [
    ...Array.from({ length: 50 }, (_, i) => ({ lat: -26 + 0.0002 * i, lon: 28 })),
    ...Array.from({ length: 50 }, (_, i) => ({ lat: -25.99, lon: 28 + 0.0002 * i })),
    ...Array.from({ length: 50 }, (_, i) => ({ lat: -25.99 - 0.0002 * i, lon: 28.01 })),
    ...Array.from({ length: 51 }, (_, i) => ({ lat: -26, lon: 28.01 - 0.0002 * i })),
  ];
  assert.ok(overlapShare(sq) < 0.03, String(overlapShare(sq)));
  const c = trail(out, 100, 100);
  assert.ok(c.length > 3 && c.every((k) => k.weight === 12));
});

test('a turn point down a driveway with a turning circle is cut out, the loop itself is not', () => {
  const road = Array.from({ length: 60 }, (_, i) => ({ lat: -26, lon: 28 + 0.0001 * i })); // 600 m east
  const j = road[30];
  const drive = Array.from({ length: 15 }, (_, i) => ({ lat: j.lat - 0.0001 * (i + 1), lon: j.lon })); // 165 m south
  const circle = Array.from({ length: 8 }, (_, k) => ({ lat: drive[14].lat - 0.0002 * Math.sin((k / 8) * 2 * Math.PI), lon: j.lon + 0.0002 * Math.cos((k / 8) * 2 * Math.PI) - 0.0002 }));
  const back = drive.slice().reverse().map((p) => ({ lat: p.lat, lon: p.lon + 0.00003 })); // back up the other side
  const route = [...road.slice(0, 31), ...drive, ...circle, ...back, ...road.slice(31)];
  const cut = cutExcursions(route);
  assert.ok(cut.length <= road.length + 2, String(cut.length));
  // a 5 km square loop keeps its start and finish
  const sq = [
    ...Array.from({ length: 50 }, (_, i) => ({ lat: -26 + 0.0002 * i, lon: 28 })),
    ...Array.from({ length: 50 }, (_, i) => ({ lat: -25.99, lon: 28 + 0.0002 * i })),
    ...Array.from({ length: 50 }, (_, i) => ({ lat: -25.99 - 0.0002 * i, lon: 28.01 })),
    ...Array.from({ length: 51 }, (_, i) => ({ lat: -26, lon: 28.01 - 0.0002 * i })),
  ];
  assert.equal(cutExcursions(sq).length, sq.length);
});
