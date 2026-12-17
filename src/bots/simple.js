import { DICE } from '../dice.js';
import { canAfford, downshiftCost } from '../rules.js';
import { Bot, OUT } from './bot.js';

/**
 * Example of a bot with its own gear logic: it takes the highest gear whose
 * worst roll (highest face) does not put it out of the race, and never
 * thinks about the next turn. Moves are still chosen by the base class.
 */
export class SimpleBot extends Bot {
  constructor(options = {}) {
    super({ name: 'simple', ...options });
  }

  chooseGear(race, car, moves) {
    const [min, max] = race.gearRange(car);
    for (let gear = max; gear > min; gear--) {
      const cost = car.spun ? {} : downshiftCost(car.gear, gear);
      if (!cost || !canAfford(car.wear, cost)) continue;
      const worst = Math.max(...DICE[gear]);
      const move = this.chooseMove(race, car, gear, worst, moves);
      if (move && move.value > OUT / 2) return gear;
    }
    return min;
  }

  nextTurnRisk() {
    return 0;
  }
}
