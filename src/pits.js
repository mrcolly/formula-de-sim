// Pit stops, with the official rule and the house rules (`pit` in rules.js):
//
//   official  the move into the pit lane is free (any gear); it ends at the
//             own box, where the tyres come back. The next turn the car leaves
//             the box with a stop of its choice (leaveBox):
//               fast  black die: 1-10 it moves half the roll (rounded down),
//                     11-20 it waits the turn;
//               slow  no black die, it waits the turn and repairs up to 2
//                     points of other zones (2 points per race in all).
//             Then it restarts in at most rules.boxExitGear (4th; house rules
//             2nd or 3rd). Max 4th gear in the lane.
//   fixed     the move ends on the first pit square (one of the two side by
//             side; both taken: no entry, the car stops before or goes on),
//             then exactly pitSpeed squares a turn, no dice, to the own box,
//             where the car stops and the tyres come back. Next turn a fast
//             or slow stop as above (fast on 1-10: pitSpeed squares), then
//             pitSpeed squares a turn to the exit.
//   box-fixed into the lane and to the own box as the official rule; from
//             the box on as the fixed rule (fast stop on 1-10: pitSpeed
//             squares, then pitSpeed squares a turn to the exit).
//   enter-fixed the move into the lane is played to the end with the dice
//             (still ending at the own box); from the next turn on the car
//             moves exactly pitSpeed squares a turn, no dice, to the own box
//             and on to the exit (fast stop on 1-10: pitSpeed squares).
//   timed     the move ends on the first pit square, tyres back, the car
//             waits pitWait turns (one more on 11-20) and comes out at the pit
//             exit.
//   pitGhost (house rule): cars in the pit lane never block each other.
//
// A car in the pits is in state 'lane' (driving in the pit lane), 'box'
// (stopped in its box) or 'wait' (waiting a turn).

import { EMPTY_PATH } from './path.js';

/** May the car stop this lap? Not on the last lap, once a lap. (The bot decides if it wants to.) */
export function canPit(race, car) {
  const { rules, track } = race;
  return rules.pit !== 'none' && track.pit.length > 0
    && car.laps >= 0 && car.laps < rules.laps - 1 && car.pittedLap !== car.laps;
}

/** The stop: tyres back. */
export function refill(race, car) {
  const full = car.setup.tyres;
  car.wear.tyres = race.rules.tyreRefill === 'half' ? Math.min(full, car.wear.tyres + Math.ceil(full / 2)) : full;
  car.pits++;
  car.pittedLap = car.laps;
  race.emit('pit', car, { tyres: car.wear.tyres });
}

/** A slow stop: points of other zones back, from the race reservoir (2 points). */
export function repair(race, car) {
  const repaired = [];
  for (const part of car.bot.repairOrder(car)) {
    while (car.reservoir > 0 && car.wear[part] < car.setup[part]) {
      car.wear[part]++;
      car.reservoir--;
      repaired.push(part);
    }
  }
  race.emit('repair', car, { parts: repaired });
}

/** A car's move ended on pit lane `square`. */
export function enterPits(race, car, square) {
  const { rules } = race;
  const stopDue = car.pittedLap !== car.laps;
  if (car.state === 'track') {
    car.state = 'lane';
    car.curve = -1;
    car.stops = 0;
    if (rules.pit === 'timed') {
      refill(race, car);
      waitTurns(car, rules.pitWait + (isLongStop(race) ? 1 : 0));
      return;
    }
  }
  if (stopsAtBoxOnEntry(rules) && square === car.box && stopDue) stopAtBox(race, car);
}

/** Rules where the move into the lane is a dice move that ends at the own box. */
export function stopsAtBoxOnEntry(rules) {
  return rules.pit === 'official' || rules.pit === 'box-fixed' || rules.pit === 'enter-fixed';
}

/** The car stops in its box: tyres back, it leaves next turn (leaveBox). */
function stopAtBox(race, car) {
  refill(race, car);
  car.state = 'box';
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
  else if (car.state === 'lane' && (pit === 'fixed' || pit === 'enter-fixed')) driveLane(race, car);
  else if (car.state === 'lane' && pit === 'box-fixed' && car.pittedLap === car.laps) driveLane(race, car);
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
  restart(race, car);
}

/** Back to driving in the lane: next turn in at most rules.boxExitGear. */
function restart(race, car) {
  car.state = 'lane';
  car.gear = Math.min(car.gear, race.rules.boxExitGear);
  car.maxGear = race.rules.boxExitGear;
}

/**
 * The turn after stopping in the box. Slow stop (the bot's choice, while the
 * race reservoir lasts): repairs, waits the turn. Fast stop: black die, 1-10
 * the car moves half the roll (rounded down; with the fixed rule pitSpeed
 * squares, also with box-fixed and enter-fixed), 11-20 it waits the turn. Either way it restarts next turn in at
 * most rules.boxExitGear.
 */
export function leaveBox(race, car) {
  const { rules } = race;
  if (car.reservoir > 0 && car.bot.wantsSlowStop(race, car)) {
    repair(race, car);
    return restart(race, car);
  }
  const roll = race.blackDie();
  restart(race, car);
  if (roll >= rules.longStopFrom) return;
  if (rules.pit !== 'official') driveLane(race, car);
  else race.forcedMove(car, Math.floor(roll / 2), car.gear);
  car.maxGear = rules.boxExitGear;
}

/** Fixed rule: exactly pitSpeed squares a turn, stopping at the own box. */
export function driveLane(race, car) {
  const { track, rules } = race;
  const slots = track.pitSlots;
  const last = slots.length - 1;
  const taken = race.occupied(car);
  const parked = race.parked(car);
  const freeIn = (slot) => slots[slot].find((n) => !taken.has(n));
  const start = track.pitSlot[car.node];
  let i = start;
  let steps = rules.pitSpeed;
  while (steps > 0 && i < last && freeIn(i + 1) !== undefined) {
    car.node = freeIn(++i);
    steps--;
    if (car.node === car.box && car.pittedLap !== car.laps) return stopAtBox(race, car);
  }
  car.gear = Math.min(car.gear, rules.boxExitGear, 4);
  if (i === last && steps > 0) race.forcedMove(car, steps, car.gear);
  // a car cannot stop on a car standing in its box: it stops behind it
  while (track.pitSlot[car.node] === i && i > start && parked.has(car.node)) car.node = freeIn(--i);
}

/** Timed rule: the car comes out on the first free square after the pit exit. */
export function leavePits(race, car) {
  const { track } = race;
  const taken = race.occupied(car);
  const exit = track.pitSlots.at(-1).flatMap((n) => track.children[n]).find((c) => !taken.has(c));
  if (exit === undefined) return waitTurns(car, 1);
  restart(race, car);
  race.moveTo(car, exit, EMPTY_PATH, 1);
}
