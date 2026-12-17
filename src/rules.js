// Rules: the official advanced rules of Formula D are the base; house rules
// are named sets of overrides applied on top, in order.

/** Official advanced rules (Formula D rulebook, 2011 edition). */
export function officialRules() {
  return {
    laps: 3, // the group always plays 3 laps
    // Black die at the start: 1 stalls (wait a turn), 20 jumps 4 squares.
    startRoll: true,
    // Brake points usable in one move (official: no limit, 1 per square).
    maxBrakes: Infinity,
    // Blocked cars: squares they could not move cost brakes (up to 3), then
    // tyres; from this many squares on the car is out.
    blockedOutFrom: 7,
    // A stop made by leaving one corner and ending in the next does not count.
    stopCountsAfterCorner: false,
    // House rule (off): after leaving a corner with all its stops the car must
    // end a turn on the straight before the next corner; overshooting costs
    // tyres like a corner. Leaving a corner by paying tyres waives it.
    straightStop: false,
    // Collisions: ending next to or behind cars, black die 1 costs a body point.
    collisions: true,
    collisionMax: 1,
    // Damage markers (body or engine point lost, car out): crossing one,
    // black die 1-4 costs a road handling point.
    damageMarkers: true,
    handlingMax: 4,
    // Engine: a 20 in 5th or 30 in 6th; every car in 5th/6th rolls, 1-4 loses a point.
    engineMax: 4,
    // Slipstream from 4th gear behind a car not faster: 3 extra squares.
    slipstream: true,
    slipstreamFromGear: 4,
    // Pit stops:
    //   official: free speed into the lane, tyres back on entering, the move
    //             ends at the own box; next turn black die: 1-10 move half the
    //             roll (rounded down) in 4th, 11-20 wait a turn; max 4th in the lane
    //   fixed:    (house) the move ends on the first pit square, then exactly
    //             pitSpeed squares per turn without dice; tyres back and black
    //             die at the own box, 11-20 stops there and skips a turn
    //   timed:    (house) the move ends on the first pit square, tyres back,
    //             skip a turn (two on 11-20), then start from the pit exit in 4th
    //   none:     no pit stops
    pit: 'official',
    pitSpeed: 7,
    longStopFrom: 11,
    // Leaving the box on 1-10 (official rule): 'half' moves half the black die
    // (rounded down) in 4th; house rules: 'two' moves 2 squares, 'gear2' rolls
    // the 2nd gear die and leaves in 2nd.
    boxExit: 'half',
    // Fixed pit lane driven with this gear's die instead of pitSpeed squares (0: off).
    pitDice: 0,
    // Timed pit stop: turns waited (one more on 11-20).
    pitWait: 1,
    // Tyres given back: full, or half of the starting tyres (house).
    tyreRefill: 'full',
    // Optional official rule: a reservoir of points to repair other zones at
    // pit stops during the race (0 = off; the rulebook uses 2).
    technicalPit: 0,
    // House rule (off): cars in the pit lane are ghosts, they never block each
    // other (the pit lane can always be entered, nobody waits behind anybody).
    pitGhost: false,
  };
}

/** Named house rules. Each one is a set of overrides of the official rules. */
export const HOUSE_RULES = {
  'straight-stop': { straightStop: true },
  'stop-counts-after-corner': { stopCountsAfterCorner: true },
  'pit-fixed-3': { pit: 'fixed', pitSpeed: 3, pitDice: 0 },
  'pit-fixed-4': { pit: 'fixed', pitSpeed: 4, pitDice: 0 },
  'pit-fixed-5': { pit: 'fixed', pitSpeed: 5, pitDice: 0 },
  'pit-fixed-6': { pit: 'fixed', pitSpeed: 6, pitDice: 0 },
  'pit-fixed-7': { pit: 'fixed', pitSpeed: 7, pitDice: 0 },
  'pit-gear-3': { pit: 'fixed', pitDice: 3 },
  'pit-timed': { pit: 'timed', pitWait: 1 },
  'pit-timed-2': { pit: 'timed', pitWait: 2 },
  'pit-exit-2': { boxExit: 'two' },
  'pit-restart-2': { boxExit: 'gear2' },
  'pit-ghost': { pitGhost: true },
  'half-tyres': { tyreRefill: 'half' },
  'technical-pit': { technicalPit: 2 },
  'no-pits': { pit: 'none' },
  'two-laps': { laps: 2 },
  'no-slipstream': { slipstream: false },
  'no-collisions': { collisions: false, damageMarkers: false },
};

/** What each house rule does, in a line (for the GUI and --list). */
export const HOUSE_RULE_TEXT = {
  'straight-stop': 'after a corner, stop on the straight before the next one',
  'stop-counts-after-corner': 'a stop made by moving from one corner into the next counts',
  'pit-fixed-3': 'pit lane: 3 squares a turn, no dice',
  'pit-fixed-4': 'pit lane: 4 squares a turn, no dice',
  'pit-fixed-5': 'pit lane: 5 squares a turn, no dice',
  'pit-fixed-6': 'pit lane: 6 squares a turn, no dice',
  'pit-fixed-7': 'pit lane: 7 squares a turn, no dice',
  'pit-gear-3': 'pit lane: roll the 3rd gear die each turn (4-8)',
  'pit-timed': 'pit stop: skip a turn (two on 11-20), out at the pit exit',
  'pit-timed-2': 'pit stop: skip two turns (three on 11-20), out at the pit exit',
  'pit-exit-2': 'leaving the box on 1-10: always 2 squares (not half the die)',
  'pit-restart-2': 'leaving the box on 1-10: roll the 2nd gear die, leave in 2nd',
  'pit-ghost': 'cars in the pit lane never block each other',
  'half-tyres': 'a stop gives back half of the starting tyres',
  'technical-pit': 'pit stops also repair, 2 points for the race',
  'no-pits': 'no pit stops',
  'two-laps': '2 laps instead of 3',
  'no-slipstream': 'no slipstream',
  'no-collisions': 'no collisions and no damage markers',
};

/**
 * The setting two house rules both change to different values, or null if
 * they can go together.
 */
export function conflict(a, b) {
  const [x, y] = [HOUSE_RULES[a], HOUSE_RULES[b]];
  return Object.keys(x).find((key) => key in y && x[key] !== y[key]) ?? null;
}

/**
 * Official rules with the named house rules and extra overrides applied.
 * House rules may be combined freely, but not two that change the same
 * setting (pit-fixed-4 and pit-timed, say): that throws.
 */
export function buildRules(houseRules = [], overrides = {}) {
  const rules = officialRules();
  houseRules.forEach((name, i) => {
    if (!HOUSE_RULES[name]) throw new Error(`Unknown house rule "${name}". Available: ${Object.keys(HOUSE_RULES).join(', ')}`);
    for (const other of houseRules.slice(0, i)) {
      const key = conflict(name, other);
      if (key) throw new Error(`House rules "${other}" and "${name}" cannot go together: both change "${key}"`);
    }
    Object.assign(rules, HOUSE_RULES[name]);
  });
  return Object.assign(rules, overrides);
}

/** Wear points paid to drop from oldGear to newGear, or null if not allowed. */
export function downshiftCost(oldGear, newGear) {
  switch (oldGear - newGear) {
    case 2: return { gearbox: 1 };
    case 3: return { gearbox: 1, brakes: 1 };
    case 4: return { gearbox: 1, brakes: 1, engine: 1 };
    default: return oldGear - newGear > 4 ? null : {};
  }
}

export function canAfford(wear, cost) {
  for (const part in cost) if (wear[part] < cost[part]) return false;
  return true;
}
