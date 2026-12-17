import { Bot } from './bot.js';

/** Burns tyres to keep speed through the curves. */
export class AggressiveBot extends Bot {
  constructor(options = {}) {
    super({ name: 'aggressive', tyreWeight: 2, ...options });
  }
}
