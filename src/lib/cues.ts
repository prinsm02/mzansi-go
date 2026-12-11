// Turns on a route (v1.5.0, 11 Dec 2026): used by the planner to prefer routes with few turns, and by the
// live guide for "In 200 metres, turn left". Pure functions, no React, so they are tested with node --test.
export interface LL { lat: number; lon: number }

export type TurnDir = 'left' | 'right' | 'sharp left' | 'sharp right' | 'slight left' | 'slight right' | 'around';

export interface Cue {
  atM: number; // metres from the start of the route
  i: number; // index of the route point where the turn is
  angle: number; // signed change of direction in degrees (+ = right)
  dir: TurnDir;
}

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function dist(a: LL, b: LL): number {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a: LL, b: LL): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Signed difference b - a in degrees, between -180 and 180 (+ = turning right). */
export const angleDiff = (a: number, b: number) => ((b - a + 540) % 360) - 180;

export function cumulative(c: LL[]): number[] {
  const out = [0];
  for (let i = 1; i < c.length; i++) out.push(out[i - 1] + dist(c[i - 1], c[i]));
  return out;
}

export function dirOf(angle: number): TurnDir {
  const a = Math.abs(angle);
  const side = angle > 0 ? 'right' : 'left';
  if (a >= 160) return 'around';
  if (a >= 120) return `sharp ${side}` as TurnDir;
  if (a >= 55) return side;
  return `slight ${side}` as TurnDir;
}

const LOOK = 20; // metres looked back and ahead to measure the direction at a point
const MIN_ANGLE = 40; // smaller bends are just the road curving
const MERGE = 30; // turns closer than this are one turn (a dog-leg at a junction)

/**
 * Real turns on a route: points where the direction 20 m before and 20 m after differ by 40 degrees or more.
 * A road that bends slowly is not a turn; a corner at a junction is.
 */
export function findTurns(coords: LL[]): Cue[] {
  if (coords.length < 3) return [];
  const x = cumulative(coords);
  const total = x[x.length - 1];
  const raw: Cue[] = [];
  let back = 0, ahead = 0;
  for (let i = 1; i < coords.length - 1; i++) {
    if (x[i] < LOOK || total - x[i] < LOOK / 2) continue;
    while (back < i && x[i] - x[back + 1] >= LOOK) back++;
    if (ahead < i) ahead = i;
    while (ahead < coords.length - 1 && x[ahead] - x[i] < LOOK) ahead++;
    if (back >= i || ahead <= i) continue;
    const a = angleDiff(bearing(coords[back], coords[i]), bearing(coords[i], coords[ahead]));
    if (Math.abs(a) >= MIN_ANGLE) raw.push({ atM: x[i], i, angle: a, dir: dirOf(a) });
  }
  // One turn per corner: keep the sharpest point of each group.
  const out: Cue[] = [];
  for (const c of raw) {
    const last = out[out.length - 1];
    if (last && c.atM - last.atM < MERGE && Math.sign(c.angle) === Math.sign(last.angle)) {
      if (Math.abs(c.angle) > Math.abs(last.angle)) out[out.length - 1] = c;
    } else out.push(c);
  }
  return out;
}

/** Number of real turns (slight bends not counted). */
export const countTurns = (coords: LL[]) => findTurns(coords).filter((c) => Math.abs(c.angle) >= 55).length;

/** Words for the voice: "turn left", "keep slightly right", "turn around". */
export function say(dir: TurnDir): string {
  if (dir === 'around') return 'turn around';
  if (dir.startsWith('slight')) return `keep slightly ${dir.slice(7)}`;
  return `turn ${dir}`;
}
