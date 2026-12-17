import { Bot } from './bot.js';

/**
 * Happily leaves a curve one square long: it costs one tyre point and, with
 * the straight stop house rule, saves the stop on the straight. Going two or
 * more squares long is treated as very expensive.
 */
export class OneOverBot extends Bot {
  constructor(options = {}) {
    super({ name: 'one over', tyreWeight: 1, ...options });
    this.longWeight = 10;
  }

  tyreCost(points) {
    if (points <= 0) return 0;
    return this.tyreWeight + (points - 1) * this.longWeight;
  }
}
