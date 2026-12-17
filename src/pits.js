// Pit stops, with the official rule and the house rules (`pit` in rules.js):
//
//   official  the move into the pit lane is free; it ends at the own box, where
//             the tyres come back. Next turn, black die: 1-10 the car leaves
//             moving half the roll (rounded down) in 4th, 11-20 it waits a turn.
//             Max 4th gear in the lane.
//   fixed     the move ends on the first pit square (or the first free one),
//             then exactly pitSpeed squares a turn, no dice. Passing the own
//             box: tyres back and black die, 11-20 stops the car there a turn.
//   timed     the move ends on the first pit square, tyres back, the car
//             waits a turn (two on 11-20) and comes out at the pit exit in 4th.
//
// A car in the pits is in state 'lane' (driving in the pit lane), 'box'
// (stopped in its box, official rule) or 'wait' (waiting a turn).

import { EMPTY_PATH } from './path.js';

/** May the car stop this lap? Not on the last lap, once a lap. (The bot decides if it wants to.) */
export function canPit(race, car) {
  const { rules, track } = race;
  return rules.pit !== 'none' && track.pit.length > 0
    && car.laps >= 0 && car.laps < rules.laps - 1 && car.pittedLap !== car.laps;
}

/** The stop: tyres back, and repairs from the technical pit reservoir if there is one. */
export function refill(race, car) {
  const full = car.setup.tyres;
  car.wear.tyres = race.rules.tyreRefill === 'half' ? Math.min(full, car.wear.tyres + Math.ceil(full / 2)) : full;
  car.pits++;
  car.pittedLap = car.laps;
  for (const part of car.reservoir > 0 ? car.bot.repairOrder(car) : []) {
    while (car.reservoir > 0 && car.wear[part] < car.setup[part]) {
      car.wear[part]++;
      car.reservoir--;
      car.maxGear = 4;
    }
  }
}

/** A car's move ended on pit lane `square`. */
export function enterPits(race, car, square) {
  const { rules, track } = race;
  const stopDue = car.pittedLap !== car.laps;
  if (car.state === 'track') {
    car.state = 'lane';
    car.curve = -1;
    car.stops = 0;
    if (rules.pit === 'timed') {
      refill(race, car);
      waitTurns(car, isLongStop(race) ? 2 : 1);
      return;
    }
  }
  if (rules.pit === 'official' && square === car.box && stopDue) {
    refill(race, car);
    car.state = 'box';
  }
  // fixed: a car queueing on or past its own box gets its tyres there, with no
  // long stop roll (the queue cost it the time, and it may stand on another
  // car's box)
  if (rules.pit === 'fixed' && car.box !== null && stopDue && track.pit.indexOf(square) >= track.pit.indexOf(car.box)) {
    refill(race, car);
  }
}

/**
 * Plays the turn of a car the pit rule moves without the gear dice.
 * Returns false if the car drives normally (on the track, or in the lane with
 * the official rule).
 */
export function playPitTurn(race, car) {
  const { pit } = race.rules;
  if (car.state === 'wait') waitInPits(race, car);
  else if (car.state === 'box') leaveBox(race, car);
  else if (car.state === 'lane' && pit === 'timed') leavePits(race, car);
  else if (car.state === 'lane' && pit === 'fixed') driveLane(race, car);
  else return false;
  return true;
}

function waitTurns(car, turns) {
  car.state = 'wait';
  car.wait = turns;
}

function isLongStop(race) {
  return race.blackDie() >= race.rules.longStopFrom;
}

/** A turn waited in the pits; after the last one the car goes on. */
export function waitInPits(race, car) {
  if (--car.wait > 0) return;
  if (race.rules.pit === 'timed') return leavePits(race, car);
  car.state = 'lane';
  car.maxGear = 4;
}

/** Official rule: black die 1-10 moves half the roll (rounded down) in 4th, 11-20 waits a turn. */
export function leaveBox(race, car) {
  const roll = race.blackDie();
  car.gear = Math.min(car.gear, 4);
  car.state = 'lane';
  if (roll >= race.rules.longStopFrom) {
    car.maxGear = 4;
    return;
  }
  race.forcedMove(car, Math.floor(roll / 2), 4);
}

/** Fixed rule: exactly pitSpeed squares a turn, black die at the own box. */
export function driveLane(race, car) {
  const { track, rules } = race;
  const taken = race.occupied(car);
  const parked = race.parked(car);
  const start = track.pit.indexOf(car.node);
  let i = start;
  let steps = rules.pitSpeed;
  while (steps > 0 && i + 1 < track.pit.length && !taken.has(track.pit[i + 1])) {
    car.node = track.pit[++i];
    steps--;
    if (car.node === car.box && car.pittedLap !== car.laps) {
      refill(race, car);
      if (isLongStop(race)) return waitTurns(car, 1);
    }
  }
  car.gear = 4;
  const atExit = i === track.pit.length - 1;
  if (atExit && steps > 0) race.forcedMove(car, steps, 4);
  // a car cannot stop on a car standing in its box: it stops behind it
  while (car.node === track.pit[i] && i > start && parked.has(car.node)) car.node = track.pit[--i];
}

/** Timed rule: the car comes out on the first free square after the pit exit. */
export function leavePits(race, car) {
  const { track } = race;
  const taken = race.occupied(car);
  const exit = track.children[track.pit.at(-1)].find((c) => !taken.has(c));
  if (exit === undefined) return waitTurns(car, 1);
  car.state = 'lane';
  car.gear = 4;
  race.moveTo(car, exit, EMPTY_PATH, 1);
}
