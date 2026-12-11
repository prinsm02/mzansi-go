// Live route guide (v1.5.0, 11 Dec 2026): follows the planned route while you ride or run and says what is next.
//  - "In 300 metres, turn left" and "Turn left now" (runs: 150 m and 20 m), with buzzes: 2 for left, 3 for right.
//  - Off the route: after 10 s more than 40 m away it says so and leads you BACK to the route (the caller fetches a
//    short road path back with rejoinTarget(); until it arrives, the voice gives the direction).
//  - Only when you stay off the route for 5 minutes does it ask the caller for a new course to the finish.
// Pure logic (no React Native), so it is tested with node --test; the tracker speaks and buzzes the events.
import { angleDiff, bearing, cumulative, dirOf, dist, findTurns, say, type Cue, type LL, type TurnDir } from './cues.ts';

export type Buzz = 'soft' | 'left' | 'right' | 'around' | 'warn' | 'ok';
export interface GuideEvent {
  kind: 'soon' | 'now' | 'off' | 'still-off' | 'back' | 'reroute' | 'finish';
  text: string;
  buzz: Buzz;
}

export interface NavState {
  nextDir: TurnDir | null; // next turn (on the rejoin path when off the route)
  nextInM: number | null;
  off: boolean;
  offM: number; // metres from the route
  leftM: number; // metres of the route still to go
  rejoin: LL[] | null; // the road path back to the route, while off it
}

export interface GuideOpts {
  sport: 'bike' | 'run';
  offM?: number; // further than this from the route = off it (default 40 m bike, 30 m run)
  offAfterS?: number; // seconds off before the alert (default 10)
  rerouteAfterS?: number; // seconds continuously off before a new course (default 300 = 5 minutes)
}

const words = (m: number) => (m >= 950 ? `${(m / 1000).toFixed(1).replace(/\.0$/, '')} kilometres` : `${Math.max(10, Math.round(m / 10) * 10)} metres`);
const turnBuzz = (d: TurnDir): Buzz => (d === 'around' ? 'around' : d.endsWith('left') ? 'left' : 'right');
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Nearest point on segment a-b to p, in a flat local frame (fine for a few hundred metres). */
function project(p: LL, a: LL, b: LL): { d: number; f: number } {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const ax = a.lon * k, ay = a.lat, bx = b.lon * k, by = b.lat, px = p.lon * k, py = p.lat;
  const dx = bx - ax, dy = by - ay;
  const L = dx * dx + dy * dy;
  const f = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return { d: dist(p, { lat: ay + dy * f, lon: (ax + dx * f) / k }), f };
}

export class Guide {
  readonly route: LL[];
  readonly cum: number[];
  readonly cues: Cue[];
  readonly total: number;
  private sport: 'bike' | 'run';
  private offLimit: number;
  private offAfter: number;
  private rerouteAfter: number;
  private seg = 0; // route segment we are on
  progressM = 0;
  private told = new Map<number, 'soon' | 'now'>(); // cue index -> what was said
  private offSince: number | null = null;
  private alerted = false; // "off route" said for this time off
  private lastOffSay = 0;
  private rerouteAsked = false;
  private finished = false;
  private last: LL | null = null;
  private heading: number | null = null;
  // the road path back to the route while off it
  private rejoinPath: LL[] | null = null;
  private rejoinCum: number[] = [];
  private rejoinCues: Cue[] = [];
  private rejoinTold = new Set<number>();

  constructor(route: LL[], o: GuideOpts) {
    this.route = route;
    this.cum = cumulative(route);
    this.total = this.cum[this.cum.length - 1] ?? 0;
    this.cues = findTurns(route).filter((c) => Math.abs(c.angle) >= 50); // smaller bends: no need to say anything
    this.sport = o.sport;
    this.offLimit = o.offM ?? (o.sport === 'bike' ? 40 : 30);
    this.offAfter = (o.offAfterS ?? 10) * 1000;
    this.rerouteAfter = (o.rerouteAfterS ?? 300) * 1000;
  }

  private get soonM() { return this.sport === 'bike' ? 300 : 150; }
  private get nowM() { return this.sport === 'bike' ? 40 : 20; }

  /** Where on the route we are: search a window ahead of the last match (never jumps to the far side of an out-and-back). */
  private match(p: LL, off: boolean): { d: number; seg: number; at: number } {
    const n = this.route.length;
    if (n < 2) return { d: 0, seg: 0, at: 0 };
    const ahead = off ? 1500 : 600;
    let best = { d: Infinity, seg: this.seg, at: this.progressM };
    for (let i = Math.max(0, this.seg - 5); i < n - 1 && this.cum[i] <= this.progressM + ahead; i++) {
      const { d, f } = project(p, this.route[i], this.route[i + 1]);
      if (d < best.d - 0.5) best = { d, seg: i, at: this.cum[i] + f * (this.cum[i + 1] - this.cum[i]) };
    }
    return best;
  }

  /** The point on the route to head back to: about 150 m ahead of where you left it. */
  rejoinTarget(): LL {
    const want = Math.min(this.total, this.progressM + 150);
    let i = this.seg;
    while (i < this.cum.length - 1 && this.cum[i] < want) i++;
    return this.route[i];
  }

  /** The road path back to the route (from the route server); null = direction only. */
  setRejoin(path: LL[] | null) {
    this.rejoinPath = path && path.length > 1 ? path : null;
    this.rejoinCum = this.rejoinPath ? cumulative(this.rejoinPath) : [];
    this.rejoinCues = this.rejoinPath ? findTurns(this.rejoinPath).filter((c) => Math.abs(c.angle) >= 50) : [];
    this.rejoinTold.clear();
  }

  get isOff() { return this.alerted; }

  /** A new GPS fix. Returns what to say / buzz now (usually nothing). */
  update(p: LL, t = Date.now()): GuideEvent[] {
    const ev: GuideEvent[] = [];
    if (this.last && dist(this.last, p) >= 8) this.heading = bearing(this.last, p);
    if (!this.last || dist(this.last, p) >= 8) this.last = p;
    if (this.finished || this.route.length < 2) return ev;

    const m = this.match(p, this.offSince != null);
    const isOff = m.d > this.offLimit;
    if (!isOff || m.d < this.offLimit * 0.6) {
      // On the route (forward only: a GPS wobble never moves you backwards).
      if (m.at >= this.progressM - 30) { this.progressM = Math.max(this.progressM, m.at); this.seg = Math.max(this.seg, m.seg); }
    }

    // ---- off the route ----
    if (isOff) {
      if (this.offSince == null) this.offSince = t;
      const offFor = t - this.offSince;
      if (!this.alerted && offFor >= this.offAfter) {
        this.alerted = true;
        this.lastOffSay = t;
        ev.push({ kind: 'off', text: `Off route. ${this.backWords(p)}`, buzz: 'warn' });
      } else if (this.alerted && !this.rerouteAsked && offFor >= this.rerouteAfter) {
        this.rerouteAsked = true;
        ev.push({ kind: 'reroute', text: 'Still off the route. Finding a new course from here.', buzz: 'warn' });
      } else if (this.alerted && t - this.lastOffSay >= 45000 && !this.rejoinPath) {
        this.lastOffSay = t;
        ev.push({ kind: 'still-off', text: this.backWords(p), buzz: 'warn' });
      }
      if (this.alerted && this.rejoinPath) ev.push(...this.rejoinTurns(p));
      return ev;
    }
    // Back within the limit: after an alert, only "back on the route" once well inside it (no flip-flopping).
    if (!this.alerted || m.d <= this.offLimit * 0.6) {
      if (this.alerted) ev.push({ kind: 'back', text: 'Back on the route.', buzz: 'ok' });
      this.offSince = null;
      this.alerted = false;
      this.rerouteAsked = false;
      this.setRejoin(null);
    }

    // ---- turns ahead ----
    for (let i = 0; i < this.cues.length; i++) {
      const c = this.cues[i];
      const d = c.atM - this.progressM;
      if (d < -15) { if (!this.told.has(i)) this.told.set(i, 'now'); continue; } // passed
      if (d > this.soonM) break;
      const said = this.told.get(i);
      if (d <= this.nowM && said !== 'now') {
        this.told.set(i, 'now');
        ev.push({ kind: 'now', text: `${cap(say(c.dir))} now.`, buzz: turnBuzz(c.dir) });
      } else if (!said && d > this.nowM * 2) {
        this.told.set(i, 'soon');
        ev.push({ kind: 'soon', text: `In ${words(d)}, ${say(c.dir)}.`, buzz: 'soft' });
      }
      break; // only the next turn
    }

    // ---- finish ----
    const end = this.route[this.route.length - 1];
    if (this.progressM > this.total * 0.9 && dist(p, end) < 30) {
      this.finished = true;
      ev.push({ kind: 'finish', text: 'Route finished.', buzz: 'ok' });
    }
    return ev;
  }

  /** Turn cues on the road path back to the route. */
  private rejoinTurns(p: LL): GuideEvent[] {
    const path = this.rejoinPath!;
    // where on the rejoin path are we
    let at = 0, bestD = Infinity;
    for (let i = 0; i < path.length - 1; i++) {
      const { d, f } = project(p, path[i], path[i + 1]);
      if (d < bestD) { bestD = d; at = this.rejoinCum[i] + f * (this.rejoinCum[i + 1] - this.rejoinCum[i]); }
    }
    for (let i = 0; i < this.rejoinCues.length; i++) {
      const c = this.rejoinCues[i];
      const d = c.atM - at;
      if (d < -15 || this.rejoinTold.has(i)) continue;
      if (d <= this.soonM) {
        this.rejoinTold.add(i);
        return [{ kind: 'soon', text: d <= this.nowM ? `${cap(say(c.dir))} now.` : `In ${words(d)}, ${say(c.dir)}.`, buzz: d <= this.nowM ? turnBuzz(c.dir) : 'soft' }];
      }
      break;
    }
    return [];
  }

  /** "Turn right and go 120 metres to rejoin the route." from your heading and where the route is. */
  backWords(p: LL): string {
    const target = this.rejoinTarget();
    const d = dist(p, target);
    if (this.heading == null) return `The route is ${words(d)} away.`;
    const a = angleDiff(this.heading, bearing(p, target));
    const dir = Math.abs(a) < 30 ? 'Keep going straight' : cap(say(dirOf(a)));
    return `${dir}, the route is ${words(d)} away.`;
  }

  /** For the screen. */
  state(p: LL | null): NavState {
    const offM = p ? this.match(p, true).d : 0;
    let nextDir: TurnDir | null = null, nextInM: number | null = null;
    if (this.alerted && this.rejoinPath && p) {
      const c = this.rejoinCues.find((c, i) => !this.rejoinTold.has(i));
      if (c) { nextDir = c.dir; nextInM = null; }
    } else {
      const c = this.cues.find((c) => c.atM - this.progressM > -15);
      if (c) { nextDir = c.dir; nextInM = Math.max(0, c.atM - this.progressM); }
    }
    return { nextDir, nextInM, off: this.alerted, offM, leftM: Math.max(0, this.total - this.progressM), rejoin: this.alerted ? this.rejoinPath : null };
  }
}
