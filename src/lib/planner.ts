// Route planner: makes a loop, an out-and-back or an A-to-B route of a chosen length on roads where
// cycling (or running) is legal in South Africa.
//
// Routes come from BRouter (brouter.de), a free bike router built on OpenStreetMap. Its bike and hiking
// profiles never use freeways (highway=motorway: cyclists and pedestrians are banned on SA freeways) or
// roads tagged bicycle=no / foot=no. On top of that, legalCheck() reads the road tags of EVERY piece of
// the finished route and flags anything that slipped through, so the app can refuse to save it.
//
// Pure TypeScript (no React Native imports), so it runs in node tests too. Network calls go through
// the `fetcher` you pass in.

export type PlanSport = 'bike' | 'run';
export type PlanKind = 'loop' | 'outback' | 'ab';
export type RoadStyle = 'quiet' | 'fast';

export interface LL { lat: number; lon: number }
export interface RoutePt extends LL { ele: number | null }
export interface Way { tags: Record<string, string>; distM: number }
export interface Leg { coords: RoutePt[]; lengthM: number; ways: Way[] }

export interface LegalCheck {
  ok: boolean; // false = the route uses a road where this sport is not allowed
  illegalM: number;
  reasons: string[]; // e.g. 'Freeway (cyclists banned) · 120 m'
  busyM: number; // national/trunk roads: legal, but busy
  privateM: number; // private or closed roads (estates, farms): legal to cycle, but you need access
}

export interface Plan {
  sport: PlanSport;
  kind: PlanKind;
  style: RoadStyle;
  target: number; // metres asked for
  start: LL;
  end: LL;
  coords: RoutePt[];
  distanceM: number;
  ascentM: number;
  ways: Way[];
  check: LegalCheck;
  bearing: number; // direction used (degrees), so 'New version' can turn it
}

export type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export class RouteError extends Error {
  code: 'noroad' | 'busy' | 'network' | 'toolong';
  constructor(code: 'noroad' | 'busy' | 'network' | 'toolong', message: string) { super(message); this.code = code; }
}

// ---------- geometry ----------
const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function dist(a: LL, b: LL): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The point `m` metres from `p` in direction `bearingDeg` (0 = north, 90 = east). */
export function move(p: LL, bearingDeg: number, m: number): LL {
  const d = m / R;
  const b = rad(bearingDeg);
  const la1 = rad(p.lat);
  const lo1 = rad(p.lon);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return { lat: deg(la2), lon: ((deg(lo2) + 540) % 360) - 180 };
}

export function bearing(a: LL, b: LL): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Loop: a circle of radius r that passes through the start, its centre in direction `b`. 3 turn points. */
export function loopWaypoints(start: LL, b: number, r: number): LL[] {
  const c = move(start, b, r);
  const back = (b + 180) % 360; // direction from the centre to the start
  return [90, 180, 270].map((a) => move(c, back + a, r));
}

/** A to B with a detour: a point beside the half-way mark, `h` metres off the straight line. */
export function detourPoint(a: LL, b: LL, h: number, side: 1 | -1): LL {
  const mid = move(a, bearing(a, b), dist(a, b) / 2);
  return move(mid, bearing(a, b) + 90 * side, h);
}

/** Climb in metres, ignoring wobbles under 4 m (map elevation is noisy). */
export function ascent(pts: RoutePt[]): number {
  let gain = 0;
  let ref: number | null = null;
  for (const p of pts) {
    if (p.ele == null) continue;
    if (ref == null) { ref = p.ele; continue; }
    if (p.ele - ref >= 4) { gain += p.ele - ref; ref = p.ele; }
    else if (ref - p.ele >= 4) ref = p.ele;
  }
  return Math.round(gain);
}

// ---------- BRouter ----------
export const BROUTER = 'https://brouter.de/brouter';

/** BRouter profile per sport and road choice. All of them stay off freeways and no-bike / no-walking roads. */
export function profileFor(sport: PlanSport, style: RoadStyle): string {
  if (sport === 'run') return 'hiking-mountain';
  return style === 'fast' ? 'fastbike' : 'fastbike-lowtraffic';
}

export function routeUrl(points: LL[], profile: string): string {
  const lonlats = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join('%7C');
  return `${BROUTER}?lonlats=${lonlats}&profile=${encodeURIComponent(profile)}&alternativeidx=0&format=geojson`;
}

/** Reads BRouter's GeoJSON: the line, its length and the road tags of every piece. */
export function parseBrouter(text: string): Leg {
  let j: any;
  try { j = JSON.parse(text); } catch { throw explain(text); }
  const f = j?.features?.[0];
  if (!f?.geometry?.coordinates?.length) throw new RouteError('noroad', 'No route came back.');
  const coords: RoutePt[] = f.geometry.coordinates.map((c: number[]) => ({ lon: c[0], lat: c[1], ele: c.length > 2 && Number.isFinite(c[2]) ? c[2] : null }));
  const ways: Way[] = [];
  const msgs: string[][] = f.properties?.messages ?? [];
  if (msgs.length > 1) {
    const h = msgs[0];
    const wi = h.indexOf('WayTags');
    const di = h.indexOf('Distance');
    for (const row of msgs.slice(1)) {
      const tags: Record<string, string> = {};
      for (const kv of String(row[wi] ?? '').split(/\s+/)) {
        const i = kv.indexOf('=');
        if (i > 0) tags[kv.slice(0, i)] = kv.slice(i + 1);
      }
      ways.push({ tags, distM: Number(row[di]) || 0 });
    }
  }
  const lengthM = Number(f.properties?.['track-length']) || ways.reduce((s, w) => s + w.distM, 0);
  return { coords, lengthM, ways };
}

function explain(text: string): RouteError {
  const t = (text || '').toLowerCase();
  if (/island|not mapped|no track found|position not/.test(t)) return new RouteError('noroad', 'No road found near one of the points. Move it closer to a road.');
  if (/retry later|watchdog|timeout|killed/.test(t)) return new RouteError('busy', 'The route server is busy. Try again in a minute.');
  if (/too long|distance/.test(t)) return new RouteError('toolong', 'That route is too long for the route server.');
  return new RouteError('noroad', `Route server: ${text.slice(0, 120)}`);
}

export async function routeVia(points: LL[], profile: string, fetcher: Fetcher): Promise<Leg> {
  let res;
  try { res = await fetcher(routeUrl(points, profile)); }
  catch { throw new RouteError('network', 'No internet. The route planner needs signal.'); }
  const text = await res.text();
  if (!res.ok) throw explain(text);
  return parseBrouter(text);
}

// ---------- the legal check ----------
const OK_ACCESS = ['yes', 'designated', 'permissive', 'destination'];

/**
 * South African rules the route must follow:
 * - Freeways (highway=motorway and its ramps): no cyclists, no pedestrians.
 * - Roads signed as expressways / motor roads (motorroad=yes): same.
 * - Any road tagged bicycle=no (bike) or foot=no (run).
 */
export function legalCheck(ways: Way[], sport: PlanSport): LegalCheck {
  const bad = new Map<string, number>();
  let busyM = 0;
  let privateM = 0;
  for (const w of ways) {
    const t = w.tags;
    const hw = t.highway ?? '';
    const own = sport === 'bike' ? t.bicycle : t.foot;
    let why: string | null = null;
    if (hw === 'motorway' || hw === 'motorway_link') why = sport === 'bike' ? 'Freeway (cyclists banned)' : 'Freeway (pedestrians banned)';
    else if (t.motorroad === 'yes') why = 'Expressway (no bikes or walkers)';
    else if (own === 'no' || own === 'use_sidepath') why = sport === 'bike' ? 'Road closed to bicycles' : 'Road closed to pedestrians';
    if (why) { bad.set(why, (bad.get(why) ?? 0) + w.distM); continue; }
    if (hw === 'trunk' || hw === 'trunk_link') busyM += w.distM;
    if ((t.access === 'no' || t.access === 'private') && !OK_ACCESS.includes(own ?? '')) privateM += w.distM;
  }
  const illegalM = [...bad.values()].reduce((a, b) => a + b, 0);
  return {
    ok: illegalM === 0,
    illegalM,
    reasons: [...bad.entries()].map(([k, m]) => `${k} · ${Math.round(m)} m`),
    busyM,
    privateM,
  };
}

// ---------- making a route of the right length ----------
export interface PlanRequest {
  sport: PlanSport;
  kind: PlanKind;
  style: RoadStyle;
  targetM: number;
  start: LL;
  end?: LL; // A to B only
  bearing?: number; // loop / out-and-back direction; random when left out
  side?: 1 | -1; // A to B detour side
}

const CLOSE = 0.04; // within 4 % of the distance asked for is good enough
const TRIES = 4;
const ROAD_FACTOR = 1.3; // roads are about 30 % longer than the straight line

function finish(req: PlanRequest, legs: Leg[], end: LL, b: number, mirror: boolean): Plan {
  let coords = legs.flatMap((l, i) => (i ? l.coords.slice(1) : l.coords));
  let ways = legs.flatMap((l) => l.ways);
  let distanceM = legs.reduce((s, l) => s + l.lengthM, 0);
  if (mirror) {
    coords = [...coords, ...coords.slice(0, -1).reverse()];
    ways = [...ways, ...ways];
    distanceM *= 2;
  }
  return {
    sport: req.sport, kind: req.kind, style: req.style, target: req.targetM, start: req.start, end,
    coords, distanceM, ascentM: ascent(coords), ways, check: legalCheck(ways, req.sport), bearing: b,
  };
}

const off = (p: Plan) => Math.abs(p.distanceM - p.target) / p.target;

export async function makePlan(req: PlanRequest, fetcher: Fetcher, onTry?: (n: number) => void): Promise<Plan> {
  const profile = profileFor(req.sport, req.style);
  const T = req.targetM;
  if (!(T >= 500)) throw new RouteError('toolong', 'Pick a distance of at least 0.5 km.');
  if (T > 300000) throw new RouteError('toolong', 'Pick 300 km or less.');

  if (req.kind === 'ab') {
    if (!req.end) throw new RouteError('noroad', 'Choose where the route ends.');
    const A = req.start, B = req.end;
    const D = dist(A, B);
    let n = 0;
    onTry?.(++n);
    const direct = finish(req, [await routeVia([A, B], profile, fetcher)], B, bearing(A, B), false);
    // The shortest legal way is already long enough (or longer): use it.
    if (direct.distanceM >= T * (1 - CLOSE)) return direct;
    const side = req.side ?? 1;
    let f = direct.distanceM / Math.max(D, 1); // how much longer roads are than the straight line here
    let best = direct;
    for (let i = 0; i < TRIES; i++) {
      const half = T / (2 * f);
      const h = Math.sqrt(Math.max(0, half * half - (D / 2) ** 2));
      const W = detourPoint(A, B, h, side);
      onTry?.(++n);
      let p: Plan;
      try { p = finish(req, [await routeVia([A, W, B], profile, fetcher)], B, bearing(A, B), false); }
      catch (e) { if (e instanceof RouteError && e.code === 'noroad') { f *= 1.15; continue; } throw e; }
      if (off(p) < off(best)) best = p;
      if (off(p) <= CLOSE) break;
      f = p.distanceM / (2 * Math.sqrt((D / 2) ** 2 + h * h));
    }
    return best;
  }

  // Loop or out-and-back: scale the shape until the road distance matches.
  const b0 = req.bearing ?? Math.floor(Math.random() * 360);
  const loop = req.kind === 'loop';
  let best: Plan | null = null;
  let n = 0;
  let turn = 0;
  let size = loop ? T / (2 * Math.PI * ROAD_FACTOR) : T / (2 * ROAD_FACTOR);
  for (let i = 0; i < TRIES + 3 && n < 8; i++) {
    const b = (b0 + turn) % 360;
    const pts = loop ? [req.start, ...loopWaypoints(req.start, b, size), req.start] : [req.start, move(req.start, b, size)];
    onTry?.(++n);
    let p: Plan;
    try {
      const leg = await routeVia(pts, profile, fetcher);
      p = finish(req, [leg], loop ? req.start : pts[1], b, !loop);
      if (!loop) p.end = req.start;
    } catch (e) {
      // A turn point in the sea or on a mountain: try another direction.
      if (e instanceof RouteError && e.code === 'noroad') { turn += 70; continue; }
      throw e;
    }
    if (!best || off(p) < off(best)) best = p;
    if (off(p) <= CLOSE) break;
    size *= Math.max(0.5, Math.min(1.8, T / p.distanceM));
  }
  if (!best) throw new RouteError('noroad', 'No legal route found from here. Try another direction or a shorter distance.');
  return best;
}

// ---------- GPX ----------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function routeGpx(name: string, sport: PlanSport, coords: RoutePt[]): string {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Mzansi Go" xmlns="http://www.topografix.com/GPX/1/1">',
    `<trk><name>${esc(name)}</name><type>${sport === 'bike' ? 'cycling' : 'running'}</type><trkseg>`,
  ];
  for (const p of coords) {
    out.push(`<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : ''}</trkpt>`);
  }
  out.push('</trkseg></trk></gpx>');
  return out.join('\n');
}

/** Distance along the route of each point, for the elevation chart. */
export function cumulative(coords: LL[]): number[] {
  const out = [0];
  for (let i = 1; i < coords.length; i++) out.push(out[i - 1] + dist(coords[i - 1], coords[i]));
  return out;
}
