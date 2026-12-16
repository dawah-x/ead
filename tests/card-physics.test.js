const test = require('node:test');
const assert = require('node:assert/strict');
const { createFlight } = require('../card-physics');

test('card flight begins at its hand position and settles exactly on the discard pile', () => {
  const flight = createFlight({ from: { x: 140, y: 620 }, to: { x: 520, y: 220 }, angle: -8, landingAngle: 3, drift: 8 });
  const start = flight.sample(0);
  const finish = flight.sample(flight.total);
  assert.equal(start.x, 140);
  assert.equal(start.y, 620);
  assert.equal(finish.x, 520);
  assert.equal(finish.y, 220);
  assert.equal(finish.angle, 3);
  assert.equal(finish.done, true);
});

test('card flight follows an airborne arc and becomes airborne motion only once', () => {
  const flight = createFlight({ from: { x: 0, y: 100 }, to: { x: 120, y: 20 }, arc: 92 });
  const midpoint = flight.sample(flight.duration / 2);
  assert.ok(midpoint.y < 20, 'the card should rise above its straight-line path');
  assert.ok(midpoint.tilt > 0, 'the face should pitch in flight');
  assert.ok(midpoint.scale < 1, 'the card should compress slightly while moving');
  assert.ok(flight.sample(flight.duration + 0.04).y < 20, 'the landing bounce should briefly lift the card');
  assert.ok(flight.sample(flight.total).lift === 0);
});

test('card flight remains finite with incomplete inputs and clamps unsafe timing values', () => {
  const flight = createFlight({ from: { x: NaN }, to: null, duration: 0, settle: 8, arc: Infinity });
  assert.equal(flight.duration, 0.28);
  assert.equal(flight.settle, 0.8);
  for (const time of [-10, 0, 0.14, 0.28, 1, 100]) {
    const point = flight.sample(time);
    for (const value of Object.values(point)) {
      if (typeof value === 'number') assert.ok(Number.isFinite(value));
    }
  }
});
