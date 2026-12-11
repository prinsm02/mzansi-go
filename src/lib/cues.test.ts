import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countTurns, dirOf, findTurns, say } from './cues.ts';

// 1 degree of latitude is about 111 km; points every ~10 m
const line = (lat: number, lon: number, dLat: number, dLon: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({ lat: lat + dLat * i, lon: lon + dLon * i }));

test('a straight road has no turns', () => {
  assert.equal(countTurns(line(-26, 28, 0.0001, 0, 100)), 0);
});

test('a right-angle corner is one turn, with the right side', () => {
  const north = line(-26, 28, 0.0001, 0, 30); // heading north
  const east = line(north[29].lat, north[29].lon + 0.0001, 0, 0.0001, 30); // then east = a right turn
  const t = findTurns([...north, ...east]);
  assert.equal(t.length, 1);
  assert.equal(t[0].dir, 'right');
  assert.ok(Math.abs(t[0].atM - 29 * 11.1) < 20);
  const west = line(north[29].lat, north[29].lon - 0.0001, 0, -0.0001, 30);
  assert.equal(findTurns([...north, ...west])[0].dir, 'left');
});

test('a slow bend is not a turn, a U-turn is "turn around"', () => {
  // 90 degrees spread over ~470 m
  const arc = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 59) * (Math.PI / 2);
    return { lat: -26 + 0.003 * Math.sin(a), lon: 28 + 0.003 * (1 - Math.cos(a)) };
  });
  assert.equal(countTurns(arc), 0);
  const out = line(-26, 28, 0.0001, 0, 30);
  assert.equal(findTurns([...out, ...out.slice(0, -1).reverse()])[0].dir, 'around');
});

test('words for the voice', () => {
  assert.equal(say('left'), 'turn left');
  assert.equal(say('slight right'), 'keep slightly right');
  assert.equal(say('around'), 'turn around');
  assert.equal(dirOf(130), 'sharp right');
  assert.equal(dirOf(-45), 'slight left');
});
