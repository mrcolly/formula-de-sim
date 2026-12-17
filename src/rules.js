// Rule settings. A variant is a partial object merged over defaultRules().

export function defaultRules() {
  return {
    laps: 2,
    // Starting wear points.
    wearPoints: { tyres: 6, brakes: 3, gearbox: 3, engine: 3 },
    // Brake points usable in one move (1 square each).
    maxBrakes: 3,
    // House rule: after leaving a curve with all its stops, the car must end a
    // turn on the straight before the next curve. Leaving a curve by paying
    // tyres waives it. Overshooting the straight costs tyres like a curve.
    straightStop: true,
    // Pit stop rule:
    //   official: free speed into the lane, the move ends at the own box,
    //             black die next turn (1-10: move half the roll in 4th gear,
    //             11-20: wait one turn), max 4th gear in the lane
    //   fixed:    the move ends on the first pit square, then the car moves
    //             exactly pitSpeed squares per turn without dice; when it
    //             passes its box it rolls the black die (long stop: it stays
    //             in the box and skips a turn)
    //   timed:    the move ends on the first pit square, the car skips one
    //             turn (two on a long stop) and is then put at the pit exit
    //   none:     no pit stops
    pit: 'official',
    pitSpeed: 7,
    // Black die result from which a stop is a long stop.
    longStopFrom: 11,
    // Tyres given back at a pit stop: full or half of the starting tyres.
    tyreRefill: 'full',
    // Cars in the pits move after the cars on track.
    pitCarsLast: true,
  };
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

export function canAfford(wearPoints, cost) {
  return Object.entries(cost).every(([part, points]) => wearPoints[part] >= points);
}
