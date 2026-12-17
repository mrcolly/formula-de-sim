// Car set-ups: how the 20 wear points are split between the six zones.

export const PARTS = ['tyres', 'brakes', 'gearbox', 'body', 'engine', 'handling'];

/** Official set-up for advanced players. */
export const STANDARD_CAR = { tyres: 6, brakes: 3, gearbox: 3, body: 3, engine: 3, handling: 2 };

/** Limits of the optional "construction of one's own car" rule. */
const TOTAL = 20;
const LIMITS = { tyres: [1, 14], brakes: [1, 7], gearbox: [1, 7], body: [1, 7], engine: [1, 7], handling: [1, 7] };

/** Some set-ups to compare. All follow the construction rule. */
export const CAR_SETUPS = {
  standard: STANDARD_CAR,
  tyres: { tyres: 10, brakes: 3, gearbox: 2, body: 2, engine: 2, handling: 1 },
  'max-tyres': { tyres: 14, brakes: 2, gearbox: 1, body: 1, engine: 1, handling: 1 },
  brakes: { tyres: 6, brakes: 6, gearbox: 2, body: 2, engine: 2, handling: 2 },
  engine: { tyres: 6, brakes: 3, gearbox: 3, body: 2, engine: 5, handling: 1 },
  tough: { tyres: 5, brakes: 3, gearbox: 3, body: 4, engine: 3, handling: 2 },
};

/** Throws if a set-up breaks the construction rule. */
export function validateCar(car) {
  const total = PARTS.reduce((sum, part) => sum + (car[part] ?? 0), 0);
  if (total !== TOTAL) throw new Error(`A car must have ${TOTAL} wear points, this one has ${total}: ${JSON.stringify(car)}`);
  for (const part of PARTS) {
    const [min, max] = LIMITS[part];
    if (!(car[part] >= min && car[part] <= max)) throw new Error(`${part} must be between ${min} and ${max}: ${JSON.stringify(car)}`);
  }
  return car;
}

/** Short label of a set-up: tyres, brakes, gearbox, body, engine, handling. */
export function carLabel(car) {
  const short = { tyres: 'T', brakes: 'Br', gearbox: 'G', body: 'Bo', engine: 'E', handling: 'H' };
  return PARTS.map((part) => `${short[part]}${car[part]}`).join(' ');
}
