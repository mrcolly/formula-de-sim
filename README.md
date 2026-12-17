# formula-de-sim

A simulator of **Formula Dé** board game races, played by bots, to test house rules.
The first question it answers: how should pit stops work so that stopping is a
real choice and not something everybody always does?

It plays hundreds of races on a real track for each rule variant and shows
which strategies win.

## Run it

Needs Node.js 18 or later, no dependencies.

```sh
npm run sim                                   # all variants, Estoril, 2 laps, 200 races each
npm run sim -- --variants official timed --races 500
npm run sim -- --track monza --laps 3
npm run sim -- --no-straight-stop             # without the straight stop house rule
npm run sim -- --tracks                       # list the tracks
npm test
```

Output, for each variant: average championship points per race
(12-9-7-5-4-3-2-1), win rate, average finishing position, retirements, pit
stops and tyre points spent, by bot. For pit rules with boxes it also shows
the average position of the cars that pitted, by box, to see whether the
first box is a disadvantage.

## Rules

Modelled (`src/race.js`, settings in `src/rules.js`):

- gears 1-6 with the Formula Dé dice, at most one gear up per turn
- wear points: tyres 6, brakes 3, gearbox 3, engine 3
- curves with 1, 2 or 3 mandatory stops; leaving a curve one stop short costs
  one tyre point per square past it, more than one stop short puts you out
- braking: up to 3 squares, one brake point each
- downshifting: 2 gears costs a gearbox point, 3 adds a brake point, 4 adds an
  engine point
- engine damage: a 20 in 5th or a 30 in 6th makes every car in 5th/6th roll
  the black die, 1-4 loses an engine point
- blocking: cars cannot move through each other
- **house rule, straight stop**: after leaving a curve with all its stops, a
  car must end a turn on the straight before the next curve (overshooting it
  costs tyres like a curve). Leaving a curve by paying tyres waives it.

Not modelled: collisions and body damage, road holding, weather, slipstream.
A blocked car just stops behind, with no penalty.

### Pit stop variants (`src/config.js`)

| variant | rule |
| --- | --- |
| `official` | enter at full speed, the move ends at your box, all tyres back. Next turn black die: 1-10 move half the roll in 4th, 11-20 wait a turn. Max 4th gear in the pit lane |
| `fixed-4`, `fixed-7` | the move ends on the first pit square. Then 4 (or 7) squares per turn, no dice. Passing your box: tyres back and black die, 11-20 stops you there and you skip a turn |
| `timed` | the move ends on the first pit square, tyres back. You skip a turn (two on 11-20), then start from the pit exit in 4th |
| `...-half-tyres` | same, but a stop gives back only half of the starting tyres |

## Bots

Bots live in `src/bots/`, one class per file. Each bot answers three questions:

```js
wantsPit(race, car)                       // stop this lap?
chooseGear(race, car, moves)              // which gear?
chooseMove(race, car, gear, roll, moves)  // where to end with this roll?
```

`Bot` (`src/bots/bot.js`) does it with an expected-value search: it scores
every square it could reach (squares gained, wear points spent, risk of not
being able to stop at the next curve) and picks the gear with the best
average over the die faces. Most included bots only change its options or override `tyreCost()`:

- `CautiousBot`: a tyre point is worth 8 squares
- `BalancedBot`: 4 squares
- `AggressiveBot`: 2 squares, burns tyres to keep speed
- `OneOverBot`: happily leaves curves one square long (one tyre point, and
  with the straight stop rule it saves the stop on the straight), never more
- `BurnAndPitBot`: treats tyres as free while it still has its pit stop to
  make, pits when they are almost gone, then drives normally
- `SimpleBot`: an example with its own gear logic (highest gear whose top roll
  is still safe)

Pit policy is an option of every bot: `pit: 'never' | 'once' | 'worn'`
(`pitTyres` sets when tyres count as worn).

### Write your own

```js
// src/bots/late-braker.js
import { Bot } from './bot.js';

export class LateBrakerBot extends Bot {
  constructor(options = {}) {
    super({ name: 'late braker', tyreWeight: 3, pit: 'worn', pitTyres: 1, ...options });
    this.wearWeight.brakes = 1; // brakes are cheap for this one
  }
}
```

Export it from `src/bots/index.js` and add it to `createField()` in
`src/config.js`. You can override any method, for example `score()` to value
squares differently or `chooseGear()` for a completely different logic.

## Tracks

The 39 track files in `tracks/` come from
[pjsavola/formulad](https://github.com/pjsavola/formulad), a Java
implementation of the game by pjsavola. Each file maps every square of a
board: lanes, curves with their stops, pit lane and boxes, starting grid.
Estoril is `portugal`.

## License

MIT for the code. The track files belong to their author (see above).
