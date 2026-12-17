// The field of bots and the pit stop rule variants to compare.

import { AggressiveBot, BalancedBot, CautiousBot } from './bots/index.js';

// One bot per car. pit: 'never' | 'once' (first chance) | 'worn' (tyres <= pitTyres)
export function createField() {
  return [
    new CautiousBot({ name: 'cautious, never pits', pit: 'never' }),
    new BalancedBot({ name: 'balanced, never pits', pit: 'never' }),
    new AggressiveBot({ name: 'aggressive, never pits', pit: 'never' }),
    new CautiousBot({ name: 'cautious, always pits', pit: 'once' }),
    new BalancedBot({ name: 'balanced, always pits', pit: 'once' }),
    new AggressiveBot({ name: 'aggressive, always pits', pit: 'once' }),
    new BalancedBot({ name: 'balanced, pits if tyres <= 1', pit: 'worn', pitTyres: 1 }),
    new AggressiveBot({ name: 'aggressive, pits if tyres <= 2', pit: 'worn', pitTyres: 2 }),
  ];
}

// Each variant changes some of the default rules (see src/rules.js).
export const VARIANTS = {
  'official': { pit: 'official' },
  'fixed-4': { pit: 'fixed', pitSpeed: 4 },
  'fixed-7': { pit: 'fixed', pitSpeed: 7 },
  'timed': { pit: 'timed' },
  'timed-half-tyres': { pit: 'timed', tyreRefill: 'half' },
  'fixed-7-half-tyres': { pit: 'fixed', pitSpeed: 7, tyreRefill: 'half' },
};
