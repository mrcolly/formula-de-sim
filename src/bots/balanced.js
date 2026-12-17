import { Bot } from './bot.js';

/** Spends a tyre point when it buys a few squares. */
export class BalancedBot extends Bot {
  constructor(options = {}) {
    super({ name: 'balanced', tyreWeight: 4, ...options });
  }
}
