import { Bot } from './bot.js';

/**
 * Drives as if tyres were free while it still has a pit stop to make, then
 * pits when they are almost gone. After the stop it drives normally.
 */
export class BurnAndPitBot extends Bot {
  constructor(options = {}) {
    super({ name: 'burn and pit', tyreWeight: 4, pit: 'worn', pitTyres: 1, ...options });
    this.burnWeight = 1;
  }

  tyreCost(points) {
    return points * (this.pitsLeft ? this.burnWeight : this.tyreWeight);
  }

  chooseGear(race, car, moves) {
    this.pitsLeft = car.pits === 0 && car.laps < race.rules.laps - 1;
    return super.chooseGear(race, car, moves);
  }
}
