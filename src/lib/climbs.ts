// Climbs on a route (v1.5.0, 11 Dec 2026) for the elevation chart on the route card: every stretch that keeps going
// up (dips under 8 m allowed) and gains at least 25 m. Pure, tested with node --test.
import { cumulative, type LL } from './cues.ts';

export interface Climb { fromM: number; toM: number; gainM: number; avgPct: number; maxPct: number }

export function smoothEle(ele: number[], x: number[], windowM = 60): number[] {
  return ele.map((_, i) => {
    let s = 0, n = 0;
    for (let j = i; j >= 0 && x[i] - x[j] <= windowM / 2; j--) { s += ele[j]; n++; }
    for (let j = i + 1; j < ele.length && x[j] - x[i] <= windowM / 2; j++) { s += ele[j]; n++; }
    return s / n;
  });
}

export function findClimbs(pts: (LL & { ele: number | null })[], minGain = 25, dip = 8): Climb[] {
  const p = pts.filter((q) => q.ele != null);
  if (p.length < 3) return [];
  const x = cumulative(p);
  const e = smoothEle(p.map((q) => q.ele as number), x);
  const out: Climb[] = [];
  let lo = 0, hi = 0;
  const close = () => {
    // the climb starts where the road really starts going up, not at the start of the flat before it
    const base = e[lo];
    for (let k = lo; k < hi; k++) if (e[k] <= base + 2) lo = k;
    const gain = e[hi] - e[lo];
    if (gain >= minGain && x[hi] > x[lo]) {
      let maxPct = 0;
      for (let k = lo, j = lo; k <= hi; k++) {
        while (j < hi && x[j] - x[k] < 200) j++;
        if (x[j] - x[k] >= 150) maxPct = Math.max(maxPct, ((e[j] - e[k]) / (x[j] - x[k])) * 100);
      }
      out.push({ fromM: x[lo], toM: x[hi], gainM: Math.round(gain), avgPct: Math.round((gain / (x[hi] - x[lo])) * 1000) / 10, maxPct: Math.round(maxPct * 10) / 10 });
    }
  };
  for (let i = 1; i < e.length; i++) {
    if (e[i] > e[hi]) hi = i;
    else if (e[hi] - e[i] > dip) { close(); lo = i; hi = i; }
    if (e[i] < e[lo] && hi === lo) { lo = i; hi = i; }
  }
  close();
  return out;
}
