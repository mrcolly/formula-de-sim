import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SimpleBot } from '../src/bots/index.js';
import { createRng } from '../src/dice.js';
import { START_LANE, nextLane } from '../src/lanes.js';
import { EMPTY_PATH, bestPath, crossMarker, entersCornerAfter, lastStepIn, stepInto } from '../src/path.js';
import { Race } from '../src/race.js';
import { buildRules } from '../src/rules.js';
import { loadTrack } from '../src/track.js';

// ---------- lanes ----------

/** Lane state after a list of shifts, or null as soon as one is not allowed. */
function changes(shifts, alongside = []) {
  let state = START_LANE;
  for (let i = 0; i < shifts.length && state !== null; i++) state = nextLane(state, shifts[i], alongside.includes(i));
  return state;
}

test('at most two lane changes in a move, both to the same side', () => {
  assert.equal(changes([0, 1, 0, 1]), '+1+1');
  assert.equal(changes([-1, -1]), '-1-1');
  assert.equal(changes([1, 1, 1]), null);
});

test('no zig-zag, unless going back after passing a car, and then no more changes', () => {
  assert.equal(changes([1, -1]), null);
  assert.equal(changes([1, 0, -1], [1]), 'back passed');
  assert.equal(changes([-1, -1, 1], [0]), 'back passed');
  assert.equal(changes([1, 0, -1, 1], [1]), null);
  assert.equal(changes([1, 0, -1, -1], [1]), null);
});

test('staying in lane keeps the state, and remembers a car passed', () => {
  assert.equal(changes([0, 0, 0]), 'none');
  assert.equal(changes([0, 0], [1]), 'none passed');
});

// ---------- paths ----------

test('a path records the corners entered, with first and last step', () => {
  let path = stepInto(EMPTY_PATH, -1, 1);
  assert.equal(path, EMPTY_PATH); // a straight changes nothing
  path = stepInto(path, 3, 2);
  path = stepInto(path, 3, 3);
  path = stepInto(path, 4, 6);
  assert.deepEqual(path.corners, [{ curve: 3, first: 2, last: 3 }, { curve: 4, first: 6, last: 6 }]);
  assert.equal(lastStepIn(path, 3), 3);
  assert.equal(lastStepIn(path, 9), 0);
  assert.equal(entersCornerAfter(path, 5), true);
  assert.equal(entersCornerAfter(path, 6), false);
  assert.deepEqual(EMPTY_PATH, { markers: 0, corners: [] }); // never changed
});

test('two paths to a square keep the fewest markers and the latest steps', () => {
  const a = crossMarker(stepInto(EMPTY_PATH, 1, 2));
  const b = stepInto(stepInto(EMPTY_PATH, 1, 3), 2, 5);
  assert.deepEqual(bestPath(a, b), { markers: 0, corners: [{ curve: 1, first: 3, last: 3 }, { curve: 2, first: 5, last: 5 }] });
  assert.equal(bestPath(a, a), a);
});

// ---------- findMoves ----------

test('a car on an empty straight can move every distance up to its roll', () => {
  const track = loadTrack('monza');
  const race = new Race(track, buildRules(), [new SimpleBot()], createRng(1));
  const car = race.cars[0];
  Object.assign(car, { node: track.grid[0], started: true, laps: 0 });
  const moves = race.moves(car, 6, false);
  assert.equal(moves.reach, 6);
  for (let k = 1; k <= 6; k++) {
    assert.ok(moves.byDistance[k].size > 0, `${k} squares`);
    for (const square of moves.byDistance[k].keys()) assert.ok(race.gain(car, square) > 0);
  }
});

test('a car never ends on a square taken by another car', () => {
  const track = loadTrack('monza');
  const bots = [new SimpleBot(), new SimpleBot(), new SimpleBot()];
  const race = new Race(track, buildRules(), bots, createRng(1));
  const [car, a, b] = race.cars;
  Object.assign(car, { node: track.grid[0], started: true, laps: 0 });
  const ahead = [...race.moves(car, 3, false).byDistance[3].keys()];
  Object.assign(a, { node: ahead[0], laps: 0 });
  Object.assign(b, { node: track.straightChild[track.straightChild[ahead[1]]], laps: 0 });
  const moves = race.moves(car, 12, false);
  for (const ends of moves.byDistance) {
    assert.ok(!ends.has(a.node));
    assert.ok(!ends.has(b.node));
  }
  assert.ok(moves.reach >= 6); // the cars are passed, not a wall
});
