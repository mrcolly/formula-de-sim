// Smart strategies: SmartBot with different parameters, to race each other.
// Each class fixes its idea of the race (how many stops, how much risk); the
// numbers are tuned by simulation (see tools/tune.js) and can be overridden
// with options, like the car.

import { SmartBot } from './smart.js';

/** Decides everything as the race goes: stops when the situation asks for it. */
export class FlexibleBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'flexible', ...options });
  }
}

/** Exactly one stop: as late as is safe, or earlier when worth it. */
export class OneStopBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'one stop', minStops: 1, maxStops: 1, ...options });
  }
}

/** Stops at every chance and pushes all race long. */
export class TwoStopBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'two stops', minStops: 2, maxStops: 2, ...options });
  }
}

/** Never stops: makes its tyres last to the finish. */
export class NoStopBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'no stops', maxStops: 0, ...options });
  }
}

/** Stops at the end of the first lap, then decides as the race goes. */
export class EarlyStopBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'early stop', minStops: 1, stopEarly: true, ...options });
  }
}

/** Flexible, but takes more risks. */
export class AttackerBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'attacker', risk: 1.5, ...options });
  }
}

/** Flexible, but spares its car. */
export class ConserverBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'conserver', risk: 0.7, ...options });
  }
}

/** Values fresh tyres highly: stops readily to push harder. */
export class PusherBot extends SmartBot {
  constructor(options = {}) {
    super({ name: 'pusher', tyreValue: 5, shortValue: 10, ...options });
  }
}

/** The smart strategies, by name. */
export const SMART_STRATEGIES = {
  'flexible': FlexibleBot,
  'one stop': OneStopBot,
  'two stops': TwoStopBot,
  'no stops': NoStopBot,
  'early stop': EarlyStopBot,
  'attacker': AttackerBot,
  'conserver': ConserverBot,
  'pusher': PusherBot,
};
