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
    const maxGear = race.track.isPit(car.node) ? 4 : 6;
    for (let gear = Math.min(maxGear, car.gear + 1); gear > 1; gear--) {
      const cost = downshiftCost(car.gear, gear);
      if (!cost || !canAfford(car.wear, cost)) continue;
      const worst = Math.max(...DICE[gear]);
      const move = this.chooseMove(race, car, gear, worst, moves);
      if (move && move.value > OUT / 2) return gear;
    }
    return 1;
  }

  nextTurnRisk() {
    return 0;
  }
}
