# formula-de-sim

A simulator of **Formula Dé / Formula D** board game races, played by bots.
It plays hundreds of races on real tracks and shows which strategies and car
set-ups win, with the official rules or with your house rules.

## Run it

Needs Node.js 18 or later, no dependencies. Races run in parallel on every CPU core.

```sh
npm run sim                                        # every scenario, smart bots, random tracks, 3 laps, 400 races each
npm run sim -- --scenarios official straight-stop --races 1000
npm run sim -- --house straight-stop pit-timed     # one scenario with these house rules (as many as you like)
npm run sim -- --field smart                       # the smart strategies, the field for good players
npm run tune                                       # tune the smart bots (a few minutes)
npm run sim -- --field cars                        # compare car set-ups
npm run sim -- --field mix --races 4000            # random strategy x set-up pairs
npm run sim -- --track portugal --laps 3            # one track (Estoril)
npm run sim -- --track monaco,monza,spa             # races drawn from these tracks
npm run sim -- --list                              # tracks, fields, scenarios, house rules, set-ups
npm test
```

## Watch a race

```sh
npm run gui                 # then open http://localhost:8765 (--port to change it: npm run gui -- --port 8800)
```

A page to watch one race from above, move by move: the board with the cars,
the corners with their stops, the pit lane and the damage markers, and a table
with every driver's gear, lap, wear points, pit stops and last roll. Pick the
track, the house rules (any combination, or a preset scenario), the field, the
laps (empty: from the rules) and the seed (the same
seed gives the same race), then play, pause (space) or step (→) one move at a
time; the speed goes from half a move to hundreds of moves per second. The race
runs in the browser with the same engine as the simulator.

Each race is played on a track drawn at random from the 39 boards, unless
`--track` names one or more.

Output, for each scenario: average championship points per race
(12-9-7-5-4-3-2-1), win rate, average finishing position, retirements (and
why), average turn of arrival, pit stops, turns spent in the pits per stop,
tyre points spent and spins, by bot. With pit stops it also
shows the average position of the cars that pitted, by box.

## Rules

`src/rules.js` holds the **official advanced rules** (Formula D rulebook, 2011
edition) and the **house rules**, each a named set of changes on top of them.
Scenarios in `src/config.js` combine house rules; `--house` picks them on the
command line.

Official rules modelled:

- start: black die, 1 stalls the car for a turn, 20 jumps it 4 squares
- gears 1-6 with their dice, one gear up per turn; skipping gears down costs
  gearbox, then brake, then engine points (no more than 3 skipped)
- corners: the required stops; overshooting by one stop costs one tyre point
  per square, losing the last tyre point is a spin (back in 1st gear), more
  stops missing is out. A stop made by leaving a corner and ending in the next
  one does not count for it
- braking: one brake point per square not moved. A blocked car pays up to 3
  brake points, then tyres, and is out from 7 squares
- lane changes on straights: at most two per move, no zig-zag except to
  go back to your lane after passing a car
- engine: a 20 in 5th or 30 in 6th makes every car in 5th/6th roll, 1-4 loses
  an engine point
- collisions: ending next to or behind cars, black die 1 loses a body point
- damage markers where a car lost body or engine points or retired: crossing
  one, black die 1-4 loses a road handling point
- slipstream from 4th gear: 3 more squares behind a car not faster (a brake
  point if it takes you into a corner), can be chained
- pit stops at the end of a lap but the last: any gear into the lane, the
  move ends at your box, all tyres back. Next turn a fast stop (black die:
  1-10 move half the roll, 11-20 wait the turn) or a slow stop (wait the turn
  and repair up to 2 points of other zones, 2 points per race in all); then
  restart in 4th at most. Single lane, entered and left two abreast (the first
  and last pit squares are doubled), max 4th gear, cars in the pit lane play last
- losing the last point of body, engine or road handling puts the car out

Not modelled: weather and tyre types, qualifying.

House rules (`HOUSE_RULES` in `src/rules.js`):

| name | rule |
| --- | --- |
| `straight-stop` | after a corner, a car must end a turn on the straight before the next corner (overshooting costs tyres like a corner). Leaving a corner by paying tyres waives it |
| `stop-counts-after-corner` | the stop at the end of a move from one corner into the next counts |
| `pit-enter-fixed-4` … `pit-enter-fixed-7` | the move into the pit lane is played to the end with the dice (it still ends at your box if it gets there); from the next turn 4, 5, 6 or 7 squares per turn, no dice, to your box, where you stop. Next turn a fast or slow stop as in the official rule (fast on 1-10: the same 4-7 squares), then the same squares per turn to the exit |
| `pit-timed` | the move ends on the first pit square, tyres back, skip a turn (two on 11-20), then start from the pit exit |
| `pit-timed-2` | like `pit-timed`, with two turns waited (three on 11-20) |
| `pit-restart-2`, `pit-restart-3` | the restart after a pit stop in 2nd or 3rd gear at most, instead of 4th |
| `pit-ghost` | with the other pit rules: cars in the pit lane are ghosts, they never block each other (the lane can always be entered, nobody waits behind anybody) |
| `half-tyres` | a stop gives back only half of the starting tyres |
| `engine-boost` | after the roll, an engine point moves the car as many more squares as its gear (3 in 3rd), in the same move |
| `no-repairs` | no slow stops: pit stops never repair other zones |
| `no-pits`, `two-laps`, `no-slipstream`, `no-collisions` | as the names say |

House rules combine freely, in any number, except two that change the same
setting (two pit rules, say): `buildRules()` refuses those, and the GUI swaps
one for the other. `--laps` overrides the laps only when given.

Add your own: a name and the settings it changes in `HOUSE_RULES`, and a line
in `HOUSE_RULE_TEXT`.

### Where the code is

| file | what |
| --- | --- |
| `src/race.js` | a race: turn order, a car's turn, end of a move (corners, spins, damage, collisions, slipstream) |
| `src/movement.js` | where a car can go this turn (search square by square) |
| `src/lanes.js` | lane changes in a move |
| `src/path.js` | what a move crossed: corners and damage markers |
| `src/wear.js` | brakes and tyres paid at the end of a move |
| `src/pits.js` | pit stops, official and house rules |
| `src/rules.js` | the official rules as settings, and the house rules |
| `src/board.js` | builds a board from a track file: links, lanes, corners, positions along the lap |
| `src/track.js` | reads the track files (Node.js) |
| `src/bots/` | the players |
| `src/simulate.js`, `src/batch.js` | the command line and the races in parallel |
| `src/gui-server.js`, `gui/` | the race viewer |

## Cars

`src/cars.js`: the official car has tyres 6, brakes 3, gearbox 3, body 3,
engine 3, road handling 2. Other set-ups follow the optional construction rule
(20 points, tyres 1-14, every other zone 1-7). Give a bot its car with the
`car` option, a set-up name or an object.

## Bots

Bots live in `src/bots/`, one class per file. Each bot answers these questions:

```js
wantsPit(race, car)                                // stop this lap?
chooseGear(race, car, moves)                       // which gear?
chooseMove(race, car, gear, roll, moves)           // where to end with this roll?
chooseSlipstream(race, car, gear, move, options)   // take the slipstream?
repairOrder(car)                                   // zones to repair at a technical pit stop
```

`Bot` (`src/bots/bot.js`) does it with an expected-value search: it scores
every square it could reach (squares gained, wear points spent, risk of
collisions and damage markers, risk of not being able to stop at the next
corner) and picks the gear with the best average over the die faces. Most
included bots only change its options or override `tyreCost()`:

- `CautiousBot`: a tyre point is worth 8 squares
- `BalancedBot`: 4 squares
- `AggressiveBot`: 2 squares, burns tyres to keep speed
- `OneOverBot`: happily leaves corners one square long (one tyre point), never more
- `BurnAndPitBot`: treats tyres as free while it still has its pit stop to
  make, pits when they are almost gone, then drives normally
- `SimpleBot`: an example with its own gear logic (highest gear whose top roll
  is still safe)
- `SmartBot` (`src/bots/smart.js`): plans its race. Tyres and brakes are
  worth what is left to do with them: cheap when there are plenty for the
  corners before the next refill (the finish or a planned stop), dear when
  they are short. It stops when the situation asks for it (its tyres will not
  last at the rate it uses them, or fresh tyres are worth more than the stop
  costs with the pit rule in play), as late as is safe, and can stop more
  than once. Every number is a parameter (`SMART_DEFAULTS`).

### Smart strategies

`src/bots/smart-strategies.js` has classes that change the `SmartBot`
parameters, each with its own idea of the race. They race together in the
`smart` field, the one to use for players who know the game:

| strategy | idea |
| --- | --- |
| `flexible` | decides everything as the race goes |
| `one stop` | exactly one stop, as late as is safe or earlier when worth it |
| `two stops` | stops at every chance and pushes all race long |
| `no stops` | makes its tyres last to the finish |
| `early stop` | stops at the end of the first lap, then decides |
| `attacker` | flexible, takes more risks |
| `conserver` | flexible, spares its car |
| `pusher` | values fresh tyres highly, stops readily to push |

`npm run tune` tunes them by simulation (3 laps, random tracks): first the
driving parameters they share, then the car of each base strategy. Its
results go in `TUNED` and `TUNED_CARS` in `src/config.js`. The parameters that
make a strategy what it is (stops, risk) stay fixed, so the strategies stay
different.

Pit policy is an option of every bot: `pit: 'never' | 'once' | 'worn'`
(`pitTyres` sets when tyres count as worn).

### Write your own

```js
// src/bots/late-braker.js
import { Bot } from './bot.js';

export class LateBrakerBot extends Bot {
  constructor(options = {}) {
    super({ name: 'late braker', car: 'brakes', tyreWeight: 3, pit: 'worn', pitTyres: 1, ...options });
    this.wearWeight.brakes = 1; // brakes are cheap for this one
  }
}
```

Export it from `src/bots/index.js` and add it to `STRATEGIES` in
`src/config.js`. You can override any method, for example `score()` to value
squares differently or `chooseGear()` for a completely different logic.

## Tracks

The 39 track files in `tracks/` come from
[pjsavola/formulad](https://github.com/pjsavola/formulad), a Java
implementation of the game by pjsavola. Each file maps every square of a
board: lanes, corners with their stops and distances, pit lane and boxes,
starting grid. Estoril is `portugal`.

## License

MIT for the code. The track files belong to their author (see above).
