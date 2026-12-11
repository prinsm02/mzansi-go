// Route planner: makes a loop, an out-and-back or an A-to-B route of a chosen length on roads where
// cycling (or running) is legal in South Africa.
//
// Routes come from BRouter (brouter.de), a free bike router built on OpenStreetMap. Its bike and hiking
// profiles never use freeways (highway=motorway: cyclists and pedestrians are banned on SA freeways) or
// roads tagged bicycle=no / foot=no. On top of that, legalCheck() reads the road tags of EVERY piece of
// the finished route and flags anything that slipped through, so the app can refuse to save it.
//
// v1.3.0 (8 Dec 2026): rides use our own BRouter profile (rideProfile.ts): busy roads avoided
// harder (more in weekday rush hours), gravel / dirt / broken roads avoided, and no dead-end detours: the server
// cuts the down-a-road-and-back-again stubs at turn points, and trimSpurs() removes any that are left.
// Street-crime hotspots (SAPS figures, data/hotspots.ts) and the rider's own avoid spots are sent as no-go circles.
//
// v1.5.0 (11 Dec 2026): few turns. Rides AND runs use our own profiles with a high turn cost (and, for rides, a cost
// for moving onto another kind of road); loops go through 2 turn points (a long triangle) instead of 3; every try is
// scored on its turns per km (cues.ts) and a couple of extra directions are tried to find the straightest route.
// The route server can be our own (setRouteServer); the public brouter.de server is the fallback.
//
// Pure TypeScript (no React Native imports), so it runs in node tests too. Network calls go through
// the `fetcher` you pass in.
import { HOTSPOTS, type Hotspot } from '../data/hotspots.ts';
import { RIDE_PROFILE } from './rideProfile.ts';
import { RUN_PROFILE } from './runProfile.ts';
import { countTurns } from './cues.ts';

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
  unpavedM: number; // gravel, dirt, tracks
  roughM: number; // roads tagged with bad smoothness (potholes, broken tar)
}

/** A circle the route should stay out of. No weight = never enter (your own spots); a weight = avoid if possible. */
export interface Avoid { lat: number; lon: number; r: number; weight?: number; name?: string; level?: 1 | 2 }

/** How much of the route runs through a crime hotspot. */
export interface HotspotHit { name: string; m: number; level: 1 | 2 }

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
  hotspots: HotspotHit[]; // SAPS hotspots the route still passes through (only when there was no sensible way round)
  avoidM: number; // metres inside your own avoid spots (should be 0)
  rush: boolean; // planned for weekday rush hour: busy roads avoided harder
  reuse: number; // share of the route ridden twice on the same road (0..1); an out-and-back is about 1 by design
  turns: number; // real turns (slight bends not counted); fewer is better
}

export interface FetchInit { method?: string; body?: string; headers?: Record<string, string> }
export type Fetcher = (url: string, init?: FetchInit) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

type ErrCode = 'noroad' | 'busy' | 'network' | 'toolong' | 'profile';
export class RouteError extends Error {
  code: ErrCode;
  constructor(code: ErrCode, message: string) { super(message); this.code = code; }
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

/** Loop (v1.5.0): a long thin triangle, start at the tip, 2 turn points `L` metres away either side of direction `b`. */
export const TRIANGLE_HALF = 25; // degrees either side of the direction
export const TRIANGLE_PERIM = 2 * (1 + Math.sin((TRIANGLE_HALF * Math.PI) / 180)); // perimeter / L
export function triangleWaypoints(start: LL, b: number, L: number): LL[] {
  return [move(start, b - TRIANGLE_HALF, L), move(start, b + TRIANGLE_HALF, L)];
}

/** Loop (until v1.4.0): a circle of radius r that passes through the start, its centre in direction `b`. 3 turn points. */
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
// Route servers in the order they are tried: our own first (when set), then the public one.
let servers: string[] = [BROUTER];
let cur = 0;
export function setRouteServer(url: string | null | undefined) {
  const own = (url || '').trim().replace(/\/+$/, '');
  servers = own && /^https:\/\//.test(own) && own !== BROUTER ? [own, BROUTER] : [BROUTER];
  cur = 0;
}
export const routeServer = () => servers[Math.min(cur, servers.length - 1)];
/** Moves to the next server after a network or busy error; false when there is none left. */
function nextServer(): boolean {
  if (cur >= servers.length - 1) return false;
  cur++;
  return true;
}

/** BRouter profile per sport and road choice. All of them stay off freeways and no-bike / no-walking roads. */
export function profileFor(sport: PlanSport, style: RoadStyle): string {
  if (sport === 'run') return 'hiking-mountain';
  return style === 'fast' ? 'fastbike' : 'fastbike-lowtraffic';
}

/** Weekday rush hours (06:00-09:00 and 15:30-18:30, Monday to Friday): busy roads are avoided harder. */
export function isRushHour(d: Date): boolean {
  const day = d.getDay();
  if (day === 0 || day === 6) return false;
  const m = d.getHours() * 60 + d.getMinutes();
  return (m >= 360 && m < 540) || (m >= 930 && m < 1110);
}

// Few turns (v1.5.0), tuned live 11 Dec 2026. In SA cities the quiet roads are the side-street grid, so there is a
// real trade-off: 'quiet' keeps quiet roads first and cuts turns where it can (Melville to Bryanston 21 -> 12 turns),
// 'fast' ("Straight & fast" in the app) takes the long straight roads even when they are busier (21 -> 4 turns).
// Stock profiles: turn cost 90 (bike), 0 (run).
export const TURN_COST = { quiet: 800, fast: 1500, run: 1200 };
export const ROAD_CHANGE_COST = { quiet: 200, fast: 300 };

/** Profile settings sent with every request. `custom` = our own ride / run profile is in use (it knows the extra settings). */
export function profileParams(sport: PlanSport, style: RoadStyle, rush: boolean, custom: boolean): Record<string, number> {
  const p: Record<string, number> = { correctMisplacedViaPoints: 1, correctMisplacedViaPointsDistance: 2500 };
  const quiet = style === 'quiet';
  if (sport === 'bike') {
    // Quiet roads are pushed harder than in v1.3.0, so the higher turn cost cannot pull the route onto busy roads.
    p.consider_traffic = custom ? (quiet ? (rush ? 3 : 2) : (rush ? 1 : 0.3)) : (quiet ? (rush ? 2.5 : 1) : (rush ? 1 : 0.3));
    if (custom) p.busy_extra = quiet ? (rush ? 4 : 2.5) : (rush ? 0.6 : 0);
  }
  if (custom) {
    p.turn_cost = sport === 'run' ? TURN_COST.run : TURN_COST[style];
    if (sport === 'bike') p.road_change_cost = ROAD_CHANGE_COST[style];
  }
  return p;
}

export interface RouteCtx { profile: string; params?: Record<string, number>; avoid?: Avoid[] }

export function routeUrl(points: LL[], profile: string, params: Record<string, number> = {}, avoid: Avoid[] = [], base = routeServer()): string {
  const lonlats = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join('%7C');
  const extra = Object.entries(params).map(([k, v]) => `&profile:${k}=${v}`).join('');
  const nogos = avoid.length
    ? `&nogos=${avoid.map((a) => [a.lon.toFixed(5), a.lat.toFixed(5), Math.round(a.r), ...(a.weight != null ? [a.weight] : [])].join(',')).join('%7C')}`
    : '';
  return `${base}?lonlats=${lonlats}&profile=${encodeURIComponent(profile)}${extra}${nogos}&alternativeidx=0&format=geojson`;
}

// ---------- our own ride and run profiles on the server ----------
const custom = new Map<string, { id: string; at: number }>(); // key: server|sport
const customFailedAt = new Map<string, number>();
export function resetRideProfile() { custom.clear(); customFailedAt.clear(); }

/** Uploads our profile for this sport once (the server keeps it for a while) and returns its id, or null (then stock profiles are used). */
export async function profileId(sport: PlanSport, fetcher: Fetcher, now = Date.now()): Promise<string | null> {
  const key = `${routeServer()}|${sport}`;
  const have = custom.get(key);
  if (have && now - have.at < 20 * 60000) return have.id;
  if (now - (customFailedAt.get(key) ?? -1e12) < 2 * 60000) return null;
  try {
    const body = sport === 'bike' ? RIDE_PROFILE : RUN_PROFILE;
    const res = await fetcher(`${routeServer()}/profile`, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } });
    const j = JSON.parse(await res.text());
    if (res.ok && typeof j?.profileid === 'string' && /^custom_\w+$/.test(j.profileid) && !j.error) {
      custom.set(key, { id: j.profileid, at: now });
      return j.profileid;
    }
  } catch { /* falls back to the stock profile */ }
  customFailedAt.set(key, now);
  return null;
}
export const rideProfileId = (fetcher: Fetcher, now = Date.now()) => profileId('bike', fetcher, now);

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
  if (/profile/.test(t)) return new RouteError('profile', 'The route profile was not found on the server.');
  if (/too long|distance/.test(t)) return new RouteError('toolong', 'That route is too long for the route server.');
  return new RouteError('noroad', `Route server: ${text.slice(0, 120)}`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function routeVia(points: LL[], ctx: RouteCtx | string, fetcher: Fetcher): Promise<Leg> {
  const c: RouteCtx = typeof ctx === 'string' ? { profile: ctx } : ctx;
  for (let attempt = 0; ; attempt++) {
    let res;
    try { res = await fetcher(routeUrl(points, c.profile, c.params, c.avoid)); }
    catch { throw new RouteError('network', 'No internet. The route planner needs signal.'); }
    const text = await res.text();
    if (res.ok) {
      try {
        const leg = parseBrouter(text);
        return trimLeg(leg);
      } catch (e) {
        if (!(e instanceof RouteError && e.code === 'busy' && attempt < 4)) throw e;
      }
    } else {
      const err = explain(text);
      // The free server sometimes stops a request when it is busy: wait and try again (4 times, longer each time).
      if (!(err.code === 'busy' && attempt < 4)) throw err;
    }
    await pause(2000 * (attempt + 1));
  }
}

// ---------- no down-and-back-again stubs ----------
const same = (a: LL, b: LL) => Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;

/** Removes stubs where the route goes down a road and straight back the same way (e.g. to reach a turn point in a dead end). */
export function trimSpurs<P extends LL>(coords: P[]): P[] {
  const st: P[] = [];
  for (const p of coords) {
    if (st.length >= 2 && same(st[st.length - 2], p)) { st.pop(); continue; }
    if (st.length >= 1 && same(st[st.length - 1], p)) continue;
    st.push(p);
  }
  return st;
}

function trimLeg(leg: Leg): Leg {
  const coords = trimSpurs(leg.coords);
  if (coords.length === leg.coords.length) return leg;
  const before = pathLength(leg.coords);
  const after = pathLength(coords);
  // keep the router's own length, minus what was cut
  return { ...leg, coords, lengthM: Math.max(0, leg.lengthM - (before - after)) };
}

function pathLength(c: LL[]): number {
  let m = 0;
  for (let i = 1; i < c.length; i++) m += dist(c[i - 1], c[i]);
  return m;
}

/** Share of the route's distance that runs over the same stretch of road twice (either way). */
export function reuseShare(coords: LL[]): number {
  const seen = new Map<string, number>();
  const key = (a: LL, b: LL) => {
    const ka = `${a.lat.toFixed(5)},${a.lon.toFixed(5)}`, kb = `${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };
  let total = 0, twice = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = dist(coords[i - 1], coords[i]);
    total += d;
    const k = key(coords[i - 1], coords[i]);
    const n = seen.get(k) ?? 0;
    if (n >= 1) twice += d * (n === 1 ? 2 : 1); // count both passes once the second one shows up
    seen.set(k, n + 1);
  }
  return total ? Math.min(1, twice / total) : 0;
}

// ---------- crime hotspots and avoid spots ----------
export const HOTSPOT_RADIUS: Record<1 | 2, number> = { 1: 2000, 2: 1500 };
export const HOTSPOT_WEIGHT: Record<1 | 2, number> = { 1: 4, 2: 2 };
const MAX_NOGOS = 40;

/** SAPS hotspots within `radiusM` of `center` (nearest first), as weighted no-go circles. */
export function hotspotsNear(center: LL, radiusM: number, list: Hotspot[] = HOTSPOTS): Avoid[] {
  return list
    .map(([lat, lon, level, , name]) => ({ lat, lon, level, name, r: HOTSPOT_RADIUS[level], weight: HOTSPOT_WEIGHT[level], d: dist(center, { lat, lon }) }))
    .filter((h) => h.d <= radiusM + h.r)
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_NOGOS)
    .map(({ d, ...h }) => h);
}

/**
 * Moves a turn point out of every no-go circle it falls in (to 300 m past the edge, straight away from the centre).
 * Needed because the route server ignores a no-go circle that holds one of the route's own points.
 */
export function clearOf(p: LL, circles: Avoid[]): LL {
  let q = p;
  for (let round = 0; round < 4; round++) {
    const hit = circles.find((c) => dist(q, c) < c.r);
    if (!hit) return q;
    const d = dist(hit, q);
    q = move(hit, d < 1 ? 0 : bearing(hit, q), hit.r + 300);
  }
  return q;
}

/** How much of a route runs through hotspots, as a share of its length (level 1 counts full, level 2 half). */
export const exposure = (p: Plan) => p.hotspots.reduce((s2, h) => s2 + h.m * (h.level === 1 ? 1 : 0.5), 0) / Math.max(1, p.distanceM) + p.avoidM / Math.max(1, p.distanceM) * 5;

/** Metres of the route inside each circle. */
export function insideCircles(coords: LL[], circles: Avoid[]): number[] {
  const out = circles.map(() => 0);
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1], b = coords[i];
    const mid = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
    const d = dist(a, b);
    circles.forEach((c, j) => { if (dist(mid, c) <= c.r) out[j] += d; });
  }
  return out;
}

// ---------- the legal check ----------
const OK_ACCESS = ['yes', 'designated', 'permissive', 'destination'];
const PAVED = ['asphalt', 'paved', 'concrete', 'concrete:plates', 'paving_stones', 'sett', 'chipseal'];
const UNPAVED = ['unpaved', 'gravel', 'fine_gravel', 'compacted', 'dirt', 'earth', 'ground', 'grass', 'sand', 'mud', 'pebblestone', 'rock', 'woodchips'];
const ROUGH = ['bad', 'very_bad', 'horrible', 'very_horrible', 'impassable'];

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
  let unpavedM = 0;
  let roughM = 0;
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
    if (UNPAVED.includes(t.surface ?? '') || (hw === 'track' && !PAVED.includes(t.surface ?? '') && t.tracktype !== 'grade1')) unpavedM += w.distM;
    else if (ROUGH.includes(t.smoothness ?? '')) roughM += w.distM;
    if ((t.access === 'no' || t.access === 'private') && !OK_ACCESS.includes(own ?? '')) privateM += w.distM;
  }
  const illegalM = [...bad.values()].reduce((a, b) => a + b, 0);
  return {
    ok: illegalM === 0,
    illegalM,
    reasons: [...bad.entries()].map(([k, m]) => `${k} · ${Math.round(m)} m`),
    busyM,
    privateM,
    unpavedM,
    roughM,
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
  rush?: boolean; // weekday rush hour: busy roads avoided harder
  hotspots?: boolean; // keep away from SAPS crime hotspots (default yes)
  avoid?: Avoid[]; // the rider's own avoid spots: never entered
}

const CLOSE = 0.04; // within 4 % of the distance asked for is good enough
const TRIES = 4;
const ROAD_FACTOR = 1.3; // roads are about 30 % longer than the straight line

// ---------- never the same road twice (v1.5.3, 11 Dec 2026) ----------
// His rule: a loop is a full loop. No stem ridden out and back at the start, no going down a road and back up it.
// reuseShare() only sees the exact same road pieces; overlapShare() also sees the other side of a dual carriageway.

/** Share of the route (0..1) that runs within `near` m of a part ridden more than `gap` m earlier. */
export function overlapShare(coords: LL[], near = 25, gap = 300): number {
  // points every ~15 m
  const pts: { p: LL; m: number }[] = [];
  let m = 0;
  for (let i = 0; i < coords.length; i++) {
    if (i) m += dist(coords[i - 1], coords[i]);
    if (!pts.length || m - pts[pts.length - 1].m >= 15) pts.push({ p: coords[i], m });
  }
  if (pts.length < 3) return 0;
  const cell = 0.0004; // about 40 m
  const grid = new Map<string, number[]>();
  const keyOf = (p: LL, dx = 0, dy = 0) => `${Math.floor(p.lat / cell) + dy},${Math.floor(p.lon / cell) + dx}`;
  let over = 0;
  let j = 0; // points added to the grid so far (only those more than `gap` behind)
  for (let i = 0; i < pts.length; i++) {
    while (j < i && pts[i].m - pts[j].m > gap) {
      const k = keyOf(pts[j].p);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(j);
      j++;
    }
    let hit = false;
    for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) {
      for (const q of grid.get(keyOf(pts[i].p, dx, dy)) ?? []) if (dist(pts[q].p, pts[i].p) <= near) { hit = true; break; }
    }
    if (hit && i) over += pts[i].m - pts[i - 1].m;
  }
  return Math.min(1, (2 * over) / Math.max(1, pts[pts.length - 1].m));
}

/**
 * Cuts out detours that leave a spot and come back to it (within 20 m) after 60 m to `maxM`: a turn point down a
 * driveway or a dead end with a turning circle, or a block ridden round and back. The route's own start / finish join
 * is never cut (the limit is also at most a quarter of the whole route).
 */
export function cutExcursions<P extends LL>(coords: P[], maxM = 3000, near = 30): P[] {
  let c = coords;
  for (let pass = 0; pass < 8; pass++) {
    // points every 5 m, each knowing the route piece it sits on (so the two sides of a driveway mouth also match)
    const d: { lat: number; lon: number; m: number; seg: number }[] = [{ lat: c[0].lat, lon: c[0].lon, m: 0, seg: 0 }];
    for (let i = 1; i < c.length; i++) {
      const L = dist(c[i - 1], c[i]);
      const n = Math.max(1, Math.ceil(L / 5));
      for (let k = 1; k <= n; k++) {
        d.push({ lat: c[i - 1].lat + ((c[i].lat - c[i - 1].lat) * k) / n, lon: c[i - 1].lon + ((c[i].lon - c[i - 1].lon) * k) / n, m: d[d.length - 1].m + L / n, seg: i - 1 });
      }
    }
    const total = d[d.length - 1].m;
    const limit = Math.min(maxM, total * 0.25);
    const cell = 0.0004; // about 40 m
    const grid = new Map<string, number[]>();
    const key = (p: LL, dx = 0, dy = 0) => `${Math.floor(p.lat / cell) + dy},${Math.floor(p.lon / cell) + dx}`;
    d.forEach((p, i) => { const k = key(p); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });
    let cut: [number, number] | null = null;
    for (let i = 0; i < d.length && !cut; i++) {
      let far = -1; // the furthest point that comes back to within `near` m, more than 60 m and at most `limit` further on
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        for (const j of grid.get(key(d[i], dx, dy)) ?? []) {
          const m = d[j].m - d[i].m;
          if (j > far && m >= 60 && m <= limit && dist(d[i], d[j]) <= near) far = j;
        }
      }
      if (far > i && d[far].seg > d[i].seg) cut = [i, far];
    }
    if (!cut) break;
    const [i, j] = cut;
    const a = d[i].seg, b = d[j].seg;
    c = [...c.slice(0, a + 1), { ...c[a], lat: d[i].lat, lon: d[i].lon }, { ...c[b + 1], lat: d[j].lat, lon: d[j].lon }, ...c.slice(b + 1)];
  }
  return c;
}

/** Weighted no-go circles along a road already ridden, so the next part of the route takes other roads. */
export function trail(coords: LL[], skipStartM: number, skipEndM: number, maxN = 60, r = 35, weight = 12): Avoid[] {
  const x = cumulative(coords);
  const total = x[x.length - 1] ?? 0;
  const span = total - skipStartM - skipEndM;
  if (span <= 0) return [];
  const step = Math.max(200, span / maxN);
  const out: Avoid[] = [];
  let i = 0;
  for (let m = skipStartM; m <= total - skipEndM; m += step) {
    while (i < x.length - 1 && x[i] < m) i++;
    out.push({ lat: coords[i].lat, lon: coords[i].lon, r, weight });
  }
  return out;
}

function finish(req: PlanRequest, legs: Leg[], end: LL, b: number, mirror: boolean, hot: Avoid[] = []): Plan {
  let coords = legs.flatMap((l, i) => (i ? l.coords.slice(1) : l.coords));
  let ways = legs.flatMap((l) => l.ways);
  let distanceM = legs.reduce((s, l) => s + l.lengthM, 0);
  if (!mirror) {
    // down-and-back stubs and come-back-to-the-same-spot detours (a turn point in a driveway) are cut out
    const cut = cutExcursions(trimSpurs(coords));
    if (cut.length < coords.length) { distanceM = Math.max(0, distanceM - (pathLength(coords) - pathLength(cut))); coords = cut; }
  }
  if (mirror) {
    coords = [...coords, ...coords.slice(0, -1).reverse()];
    ways = [...ways, ...ways];
    distanceM *= 2;
  }
  const hotM = insideCircles(coords, hot);
  const hotspots = hot.map((h, i) => ({ name: h.name ?? 'Hotspot', level: h.level ?? 2, m: Math.round(hotM[i]) }))
    .filter((h) => h.m >= 300).sort((x, y) => y.m - x.m);
  const own = req.avoid ?? [];
  const avoidM = Math.round(insideCircles(coords, own).reduce((s2, m) => s2 + m, 0));
  return {
    sport: req.sport, kind: req.kind, style: req.style, target: req.targetM, start: req.start, end,
    coords, distanceM, ascentM: ascent(coords), ways, check: legalCheck(ways, req.sport), bearing: b,
    hotspots, avoidM, rush: !!req.rush, reuse: mirror ? reuseShare(coords) : Math.max(reuseShare(coords), overlapShare(coords)), turns: countTurns(coords),
  };
}

/** Profile, settings and no-go circles for one planning run. */
async function context(req: PlanRequest, fetcher: Fetcher, center: LL, reachM: number): Promise<{ ctx: RouteCtx; hot: Avoid[] }> {
  const id = await profileId(req.sport, fetcher);
  const profile = id ?? profileFor(req.sport, req.style);
  const hot = req.hotspots === false ? [] : hotspotsNear(center, reachM);
  const own = (req.avoid ?? []).map(({ weight, ...a }) => a); // own spots: hard no-go
  return { ctx: { profile, params: profileParams(req.sport, req.style, !!req.rush, !!id), avoid: [...own, ...hot] }, hot };
}

/** routeVia, but if our uploaded profile has gone from the server, upload it again once. */
async function via(points: LL[], cx: { ctx: RouteCtx }, req: PlanRequest, fetcher: Fetcher, depth = 0): Promise<Leg> {
  try { return await routeVia(points, cx.ctx, fetcher); }
  catch (e) {
    if (!(e instanceof RouteError)) throw e;
    const lost = e.code === 'profile' && cx.ctx.profile.startsWith('custom_');
    // Our own server down or busy: carry on with the public one.
    const down = (e.code === 'network' || e.code === 'busy') && nextServer();
    if ((!lost && !down) || depth >= 2) throw e;
    if (lost) resetRideProfile();
    const id = await profileId(req.sport, fetcher);
    cx.ctx = { ...cx.ctx, profile: id ?? profileFor(req.sport, req.style), params: profileParams(req.sport, req.style, !!req.rush, !!id) };
    return via(points, cx, req, fetcher, depth + 1);
  }
}

/** A plain road path from a to b (the live guide's way back to the route), same rules as planned routes. */
export async function routeBetween(sport: PlanSport, a: LL, b: LL, fetcher: Fetcher, avoid: Avoid[] = []): Promise<RoutePt[]> {
  cur = 0;
  const req: PlanRequest = { sport, kind: 'ab', style: 'quiet', targetM: dist(a, b), start: a, end: b, avoid };
  const cx = await context(req, fetcher, a, dist(a, b) + 2000);
  return (await via([a, b], cx, req, fetcher)).coords;
}

/** A route through `points`, one part at a time: each part keeps off the roads of the parts before it. */
async function legsAvoiding(points: LL[], cx: { ctx: RouteCtx }, req: PlanRequest, fetcher: Fetcher, closed: boolean): Promise<Leg[]> {
  const legs: Leg[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const last = closed && i + 2 === points.length; // the part back to the start
    const extra = legs.flatMap((l, k) => trail(l.coords, k === 0 && last ? 50 : 0, k === legs.length - 1 ? 50 : 0));
    // the start of the first part stays open (the route starts there); circles never touch the start or turn points
    const pts = [points[i], points[i + 1]];
    const safe = extra.filter((c) => pts.every((q) => dist(q, c) > c.r + 15)); // a circle holding a route point is ignored by the server
    const sub = { ctx: { ...cx.ctx, avoid: [...(cx.ctx.avoid ?? []), ...safe] } };
    legs.push(await via(pts, sub, req, fetcher));
    cx.ctx = { ...sub.ctx, avoid: cx.ctx.avoid }; // keep a re-uploaded profile, not the extra circles
  }
  return legs;
}

const off = (p: Plan) => Math.abs(p.distanceM - p.target) / p.target;
/** Turns per km, weighted so that 1 extra turn per km counts like being 4 % off the distance. */
export const TURN_WEIGHT = 0.04;
export const turniness = (p: Plan) => TURN_WEIGHT * (p.turns / Math.max(0.5, p.distanceM / 1000));

export async function makePlan(req: PlanRequest, fetcher: Fetcher, onTry?: (n: number) => void): Promise<Plan> {
  const T = req.targetM;
  if (!(T >= 500)) throw new RouteError('toolong', 'Pick a distance of at least 0.5 km.');
  if (T > 300000) throw new RouteError('toolong', 'Pick 300 km or less.');
  cur = 0; // try our own route server first again

  if (req.kind === 'ab') {
    if (!req.end) throw new RouteError('noroad', 'Choose where the route ends.');
    const A = req.start, B = req.end;
    const D = dist(A, B);
    const cx = await context(req, fetcher, move(A, bearing(A, B), D / 2), D / 2 + T / 4 + 3000);
    let n = 0;
    onTry?.(++n);
    const direct = finish(req, [await via([A, B], cx, req, fetcher)], B, bearing(A, B), false, cx.hot);
    // The shortest legal way is already long enough (or longer): use it.
    if (direct.distanceM >= T * (1 - CLOSE)) return direct;
    let side = req.side ?? 1;
    let flipped = false;
    const scoreAB = (p: Plan) => off(p) + 2 * exposure(p) + turniness(p) + 3 * Math.max(0, p.reuse - 0.01);
    let f = direct.distanceM / Math.max(D, 1); // how much longer roads are than the straight line here
    let best = direct;
    for (let i = 0; i < TRIES; i++) {
      const half = T / (2 * f);
      const h = Math.sqrt(Math.max(0, half * half - (D / 2) ** 2));
      const W = clearOf(detourPoint(A, B, h, side), cx.ctx.avoid ?? []);
      onTry?.(++n);
      let p: Plan;
      try { p = finish(req, await legsAvoiding([A, W, B], cx, req, fetcher, false), B, bearing(A, B), false, cx.hot); }
      catch (e) {
        if (e instanceof RouteError && e.code === 'noroad') { f *= 1.15; continue; }
        if (e instanceof RouteError && (e.code === 'busy' || e.code === 'network')) break; // keep the best so far
        throw e;
      }
      if (best === direct || scoreAB(p) < scoreAB(best)) best = p;
      // Through a crime hotspot: try the detour on the other side once.
      if (exposure(p) > 0.05 && !flipped) { flipped = true; side = side === 1 ? -1 : 1; continue; }
      if (off(p) <= CLOSE) {
        // Close enough: try the detour on the other side once, and keep whichever has fewer turns.
        if (flipped) break;
        flipped = true; side = side === 1 ? -1 : 1;
        continue;
      }
      f = p.distanceM / (2 * Math.sqrt((D / 2) ** 2 + h * h));
    }
    return best;
  }

  // Loop or out-and-back: scale the shape until the road distance matches, then try a couple of other
  // directions at that size and keep the one with the fewest turns.
  const b0 = req.bearing ?? Math.floor(Math.random() * 360);
  const loop = req.kind === 'loop';
  const cx = await context(req, fetcher, req.start, T / 2 + 3000);
  // A loop that rides the same road out and back is not a loop: such tries count as worse.
  // The same road twice counts very badly on a loop (his rule: a full loop, nothing ridden there and back).
  const score = (p: Plan) => off(p) + (loop ? 3 * Math.max(0, p.reuse - 0.01) : 0) + 2 * exposure(p) + turniness(p);
  const no = cx.ctx.avoid ?? [];
  let best: Plan | null = null;
  let n = 0;
  let turn = 0;
  let size = loop ? T / (TRIANGLE_PERIM * ROAD_FACTOR) : T / (2 * ROAD_FACTOR);
  let closeAt = -1; // try number when the distance was first right
  const EXTRA = [35, -70]; // after that: 35 degrees one way, then 35 the other way from the first good direction
  for (let i = 0; i < TRIES + 5 && n < 10; i++) {
    const b = (b0 + turn) % 360;
    const pts = loop
      ? [req.start, ...triangleWaypoints(req.start, b, size).map((w) => clearOf(w, no)), req.start]
      : [req.start, clearOf(move(req.start, b, size), no)];
    onTry?.(++n);
    let p: Plan;
    try {
      const legs = loop ? await legsAvoiding(pts, cx, req, fetcher, true) : [await via(pts, cx, req, fetcher)];
      p = finish(req, legs, loop ? req.start : pts[1], b, !loop, cx.hot);
      if (!loop) p.end = req.start;
    } catch (e) {
      // A turn point in the sea or on a mountain: try another direction.
      if (e instanceof RouteError && e.code === 'noroad') { turn += 70; continue; }
      // The server stopped answering half way through the search: keep the best route found so far.
      if (best && e instanceof RouteError && (e.code === 'busy' || e.code === 'network')) break;
      throw e;
    }
    if (!best || score(p) < score(best)) best = p;
    if (closeAt >= 0) {
      // Straightness tries: same size, other directions.
      const k = n - closeAt;
      if (k >= EXTRA.length) break;
      turn += EXTRA[k];
      continue;
    }
    const rescale = () => { size *= Math.max(0.5, Math.min(1.8, T / p.distanceM)); };
    // mostly there-and-back: try another direction (and fix the size on the way, so the distance still comes right)
    if (loop && p.reuse > 0.04 && n < 8) { turn += 50; rescale(); continue; }
    if (exposure(p) > 0.05 && n < 6) { turn += 60; rescale(); continue; } // through a crime hotspot: try another direction
    if (off(p) <= CLOSE) {
      if (n >= 7) break; // already many tries: good enough
      closeAt = n;
      size *= T / p.distanceM; // fine-tune the size for the extra tries
      turn += EXTRA[0];
      continue;
    }
    rescale();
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
