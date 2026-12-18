// Fields of bots and the rule scenarios to compare. Change freely.

import { CAR_SETUPS, carLabel } from './cars.js';
import { AggressiveBot, BalancedBot, BurnAndPitBot, CautiousBot, OneOverBot, SMART_STRATEGIES } from './bots/index.js';

// Parameters found by tuning each smart strategy (see src/tune.js), 3 laps, straight stop.
export const TUNED = {};
// Car set-ups found by tuning, per smart strategy (standard if missing): 3 laps,
// straight stop, engine boost, official pit rule.
export const TUNED_CARS = {
  'flexible': { tyres: 10, brakes: 1, gearbox: 1, body: 3, engine: 3, handling: 2 },
  'one stop': { tyres: 11, brakes: 1, gearbox: 1, body: 2, engine: 3, handling: 2 },
  'two stops': { tyres: 10, brakes: 1, gearbox: 1, body: 3, engine: 3, handling: 2 },
  'no stops': { tyres: 8, brakes: 1, gearbox: 3, body: 3, engine: 3, handling: 2 },
};
// the other strategies use the car of the closest base strategy
TUNED_CARS['early stop'] = TUNED_CARS['two stops'];
TUNED_CARS['attacker'] = TUNED_CARS['two stops'];
TUNED_CARS['pusher'] = TUNED_CARS['two stops'];
TUNED_CARS['conserver'] = TUNED_CARS['flexible'];

// Strategies: a name and a function making the bot for a car set-up.
// pit: 'never' | 'once' (first chance) | 'worn' (tyres <= pitTyres)
export const STRATEGIES = {
  'cautious': (car) => new CautiousBot({ car }),
  'balanced': (car) => new BalancedBot({ car }),
  'aggressive': (car) => new AggressiveBot({ car }),
  'aggressive, pits if tyres <= 2': (car) => new AggressiveBot({ car, pit: 'worn', pitTyres: 2 }),
  'one over': (car) => new OneOverBot({ car }),
  'one over, pits if tyres <= 1': (car) => new OneOverBot({ car, pit: 'worn', pitTyres: 1 }),
  'one over, always pits': (car) => new OneOverBot({ car, pit: 'once' }),
  'burn tyres, then pit': (car) => new BurnAndPitBot({ car }),
  // smart strategies (src/bots/smart-strategies.js), tuned options in TUNED below
  ...Object.fromEntries(Object.entries(SMART_STRATEGIES).map(([name, Strategy]) =>
    [name, (car, options) => new Strategy({ car, ...TUNED[name], ...options })])),
};

/** A bot: a strategy name and a car (set-up name or object). */
export function make(strategy, car = 'standard', options = {}) {
  if (!STRATEGIES[strategy]) throw new Error(`Unknown strategy "${strategy}"`);
  const bot = STRATEGIES[strategy](car, options);
  bot.name = car === 'standard' ? strategy : `${strategy} [${typeof car === 'string' ? car : carLabel(car)}]`;
  return bot;
}

const SMART_FIELD = Object.keys(SMART_STRATEGIES);
const OLD_STRATEGIES = Object.keys(STRATEGIES).filter((s) => !SMART_FIELD.includes(s));

// Fields: functions returning the bots of one race (rng for random fields).
// A field can also be a list of [strategy, car] pairs (see runBatch).
export const FIELDS = {
  // every strategy with the standard car
  strategies: () => OLD_STRATEGIES.map((s) => make(s, 'standard')),
  // the smart strategies, each with its tuned car
  smart: () => SMART_FIELD.map((s) => Object.assign(make(s, TUNED_CARS[s] ?? 'standard'), { name: s })),
  // the same strategy with every car set-up
  cars: () => Object.keys(CAR_SETUPS).map((c) => make('balanced', c)),
  // 8 cars drawn at random from every strategy x set-up pair
  mix: (rng) => {
    const all = OLD_STRATEGIES.flatMap((s) => Object.keys(CAR_SETUPS).map((c) => [s, c]));
    return rng.shuffle(all).slice(0, 8).map(([s, c]) => make(s, c));
  },
};

// Scenarios: house rules (see HOUSE_RULES in src/rules.js) on top of the official rules.
// The house rules the group always plays with, then the pit rules to compare.
const GROUP = ['straight-stop', 'engine-boost'];
export const SCENARIOS = {
  'official': GROUP,
  'restart in 2nd': [...GROUP, 'pit-restart-2'],
  'restart in 3rd': [...GROUP, 'pit-restart-3'],
  'pit fixed 4': [...GROUP, 'pit-fixed-4'],
  'pit fixed 5': [...GROUP, 'pit-fixed-5'],
  'pit fixed 6': [...GROUP, 'pit-fixed-6'],
  'pit fixed 7': [...GROUP, 'pit-fixed-7'],
  'box, then fixed 4': [...GROUP, 'pit-box-fixed-4'],
  'box, then fixed 5': [...GROUP, 'pit-box-fixed-5'],
  'box, then fixed 6': [...GROUP, 'pit-box-fixed-6'],
  'box, then fixed 7': [...GROUP, 'pit-box-fixed-7'],
  'dice in, then fixed 4': [...GROUP, 'pit-enter-fixed-4'],
  'dice in, then fixed 5': [...GROUP, 'pit-enter-fixed-5'],
  'dice in, then fixed 6': [...GROUP, 'pit-enter-fixed-6'],
  'dice in, then fixed 7': [...GROUP, 'pit-enter-fixed-7'],
  'pit fixed 4, ghost': [...GROUP, 'pit-fixed-4', 'pit-ghost'],
  'pit fixed 6, ghost': [...GROUP, 'pit-fixed-6', 'pit-ghost'],
};
