import { Bot } from './bot.js';

/** Treats tyres as precious: slows down for curves, never pays to overshoot. */
export class CautiousBot extends Bot {
  constructor(options = {}) {
    super({ name: 'cautious', tyreWeight: 8, ...options });
  }
}
