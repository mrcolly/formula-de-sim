// Fields of bots and the rule scenarios to compare. Change freely.

import { CAR_SETUPS } from './cars.js';
import { AggressiveBot, BalancedBot, BurnAndPitBot, CautiousBot, OneOverBot } from './bots/index.js';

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
};

function make(strategy, car) {
  const bot = STRATEGIES[strategy](car);
  bot.name = car === 'standard' ? strategy : `${strategy} [${car}]`;
  return bot;
}

// Fields: functions returning the bots of one race (rng for random fields).
export const FIELDS = {
  // every strategy with the standard car
  strategies: () => Object.keys(STRATEGIES).map((s) => make(s, 'standard')),
  // the same strategy with every car set-up
  cars: () => Object.keys(CAR_SETUPS).map((c) => make('balanced', c)),
  // 8 cars drawn at random from every strategy x set-up pair
  mix: (rng) => {
    const all = Object.keys(STRATEGIES).flatMap((s) => Object.keys(CAR_SETUPS).map((c) => [s, c]));
    return rng.shuffle(all).slice(0, 8).map(([s, c]) => make(s, c));
  },
};

// Scenarios: house rules (see HOUSE_RULES in src/rules.js) on top of the official rules.
export const SCENARIOS = {
  'official': [],
  'straight-stop': ['straight-stop'],
  'straight-stop, pit fixed 3': ['straight-stop', 'pit-fixed-3'],
  'straight-stop, pit fixed 4': ['straight-stop', 'pit-fixed-4'],
  'straight-stop, pit fixed 5': ['straight-stop', 'pit-fixed-5'],
  'straight-stop, pit fixed 6': ['straight-stop', 'pit-fixed-6'],
  'straight-stop, pit fixed 7': ['straight-stop', 'pit-fixed-7'],
  'straight-stop, pit fixed 4, ghost': ['straight-stop', 'pit-fixed-4', 'pit-ghost'],
  'straight-stop, pit fixed 6, ghost': ['straight-stop', 'pit-fixed-6', 'pit-ghost'],
  'straight-stop, pit fixed 7, ghost': ['straight-stop', 'pit-fixed-7', 'pit-ghost'],
  'straight-stop, pit timed': ['straight-stop', 'pit-timed'],
  'straight-stop, pit timed, half tyres': ['straight-stop', 'pit-timed', 'half-tyres'],
};
