// Wear points paid at the end of a move: brakes for not using the whole roll,
// tyres for leaving corners too early.

import { lastStepIn } from './path.js';
import { downshiftCost } from './rules.js';

/**
 * Wear points paid to end the move after `squares` squares with a roll of
 * `roll`: one brake point for each square not moved. A car that is blocked
 * (it cannot go further, `reach`) pays at most 3 brake points and the rest in
 * tyres, and is out from `blockedOutFrom` squares.
 * Returns { brakes, tyres }, or null if the car cannot stop there.
 */
export function stopCost(race, car, gear, roll, squares, reach) {
  const missing = roll - squares;
  if (missing <= 0) return { brakes: 0, tyres: 0 };
  // in the pit lane a car just waits behind the one ahead, at no cost
  if (race.track.isPit(car.node) && squares === reach) return { brakes: 0, tyres: 0 };

  const brakesLeft = car.wear.brakes - (downshiftCost(car.gear, gear)?.brakes ?? 0);
  const blocked = squares === reach && reach < roll;
  if (!blocked) return missing <= brakesLeft ? { brakes: missing, tyres: 0 } : null;

  if (missing >= race.rules.blockedOutFrom) return null;
  const brakes = Math.min(missing, 3, brakesLeft);
  const tyres = missing - brakes;
  return tyres <= car.wear.tyres ? { brakes, tyres } : null;
}

/**
 * Tyre points lost in corners by moving `squares` squares to `end` along
 * `path`, or null if the move puts the car out of the race.
 *   - leaving a corner one stop short: one tyre point per square moved after it
 *   - two or more stops short (or crossing a 2+ stop corner in one move): out
 *   - house rule straightStop: leaving a corner with all its stops made, the
 *     car must stop on the straight; every square past it into the next
 *     corner costs a tyre point
 *   - more tyre points than the car has: out (with none left, one is a spin)
 */
export function tyreLoss(race, car, end, path, squares) {
  const { track, rules } = race;
  const endCurve = track.curveIdx[end];
  let loss = 0;
  let leftShort = false;

  // the corner the car starts in, if it leaves it
  if (car.curve >= 0 && car.curve !== endCurve) {
    const missing = track.curves[car.curve].stops - car.stops;
    if (missing >= 2) return null;
    if (missing === 1) {
      loss += squares - lastStepIn(path, car.curve);
      leftShort = true;
    }
  }

  // corners entered during the move, crossed without stopping in them
  const entered = path.corners.filter((c) => c.curve !== car.curve);
  for (const { curve, last } of entered) {
    if (curve === endCurve) continue;
    if (track.curves[curve].stops >= 2) return null;
    loss += squares - last;
  }

  if (rules.straightStop && car.curve >= 0 && !leftShort && track.curves[car.curve].straightAfter && entered.length) {
    const nextCorner = Math.min(...entered.map((c) => c.first));
    loss += squares - (nextCorner - 1);
  }

  const tyres = car.wear.tyres;
  if (tyres > 0 ? loss > tyres : loss > 1) return null;
  return loss;
}

/** Does losing `loss` tyre points (with `tyres` left) make the car spin? */
export function spins(loss, tyres) {
  return loss > 0 && loss >= tyres;
}

