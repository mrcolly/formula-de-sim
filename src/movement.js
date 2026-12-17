// Where a car can go this turn. The search goes one square at a time
// (breadth first): from every square reached after k squares it tries every
// link to the next square, keeping only the steps the rules allow (cars in the
// way, lane changes, pit lane). Two ways of reaching the same square with the
// same lane state are merged, so the search stays small.

import { START_LANE, nextLane } from './lanes.js';
import { EMPTY_PATH, bestPath, crossMarker, stepInto } from './path.js';

/**
 * Every square the car can reach this turn, moving up to `maxSquares` squares.
 * Options are for a slipstream, which continues an earlier move: `from`,
 * `path` and `offset` (squares already moved), and `lanes: false` (no lane changes).
 *
 * Returns { byDistance, early, reach, wantPit }:
 *   byDistance[k]  Map square -> path: where a move of exactly k squares can end
 *   early          Map square -> { squares, path }: where the move stops before
 *                  using the whole roll (the own box, the pit entry)
 *   reach          the most squares the car can move
 */
export function findMoves(race, car, maxSquares, wantPit, { from = car.node, path = EMPTY_PATH, offset = 0, lanes = true } = {}) {
  const { track, rules } = race;
  const taken = race.occupied(car);
  const parked = race.parked(car);
  const alongside = squaresAlongside(track, taken);
  const mayEnterPits = wantPit || track.isPit(from);
  const stopsOnPitEntry = rules.pit === 'fixed' || rules.pit === 'timed';
  const ownBox = rules.pit === 'official' && car.pittedLap !== car.laps ? car.box : null;

  const byDistance = [new Map([[from, path]])];
  const early = new Map();
  let frontier = [{ square: from, lane: START_LANE, path }];
  let reach = 0;

  for (let k = 1; k <= maxSquares && frontier.length; k++) {
    const next = new Map(); // square and lane state -> where the search goes on
    const ends = new Map(); // square -> path, where a move of k squares can end
    for (const at of frontier) {
      track.children[at.square].forEach((to, link) => {
        const intoPits = track.isPit(to) && !track.isPit(at.square);
        if (taken.has(to)) {
          // pit entry taken: with the fixed and timed rules the car queues
          // on the first free square of the pit lane
          if (intoPits && stopsOnPitEntry && mayEnterPits) {
            const free = track.pit.find((x) => !taken.has(x) && !parked.has(x));
            if (free !== undefined && !early.has(free)) early.set(free, { squares: k, path: at.path });
          }
          return;
        }
        const lane = lanes ? nextLane(at.lane, track.laneShift[at.square][link], alongside.has(to)) : START_LANE;
        if (lane === null || (intoPits && !mayEnterPits)) return;

        let path = stepInto(at.path, track.curveIdx[to], offset + k);
        if (race.markers[to]) path = crossMarker(path);
        if (to === ownBox || (intoPits && stopsOnPitEntry)) {
          if (!early.has(to)) early.set(to, { squares: k, path });
          return;
        }
        const id = `${to} ${lane}`;
        const seen = next.get(id);
        next.set(id, { square: to, lane, path: seen ? bestPath(seen.path, path) : path });
        if (!parked.has(to)) ends.set(to, ends.has(to) ? bestPath(ends.get(to), path) : path);
      });
    }
    byDistance.push(ends);
    if (ends.size) reach = k;
    frontier = [...next.values()];
  }
  return { byDistance, early, reach, wantPit };
}

/** Squares next to or in front of a car (for lane changes after passing). */
function squaresAlongside(track, taken) {
  const squares = new Set();
  for (const n of taken) for (const x of track.neighbours[n]) squares.add(x);
  return squares;
}
