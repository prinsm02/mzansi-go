import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findClimbs } from './climbs.ts';

// points every ~11 m going north; elevation profile given per point
const route = (ele: (i: number) => number, n: number) => Array.from({ length: n }, (_, i) => ({ lat: -26 + 0.0001 * i, lon: 28, ele: ele(i) }));

test('one steady climb of 100 m over about 1 km is found with its gradient', () => {
  const r = route((i) => (i < 50 ? 1500 : i < 140 ? 1500 + (i - 50) * 1.11 : 1600), 200);
  const c = findClimbs(r);
  assert.equal(c.length, 1);
  assert.ok(Math.abs(c[0].gainM - 100) < 6, String(c[0].gainM));
  assert.ok(c[0].avgPct > 8 && c[0].avgPct < 12, String(c[0].avgPct));
});

test('flat roads and small bumps are not climbs; two hills are two climbs', () => {
  assert.equal(findClimbs(route((i) => 1500 + (i % 10), 300)).length, 0);
  const two = findClimbs(route((i) => 1500 + 60 * Math.max(0, Math.sin((i / 300) * 2 * Math.PI)), 300));
  assert.equal(two.length, 1); // one hill, then down and flat
  const hills = findClimbs(route((i) => 1500 + 40 * (1 - Math.cos((i / 150) * 2 * Math.PI)), 300));
  assert.equal(hills.length, 2);
});
