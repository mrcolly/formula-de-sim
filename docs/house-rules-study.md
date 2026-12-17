# House rules study (December 2026)

The proposals discussed by the group, each simulated on random tracks
(a track drawn from the 39 boards for every race), 3000 races per case, the
`strategies` field of 8 bots. Reproduce any line with
`npm run sim -- --races 3000 --house <rules>`.

How to read the columns:

- **turns**: turns per race (how long an evening is)
- **out%**: cars out of the race, on average
- **pit turns**: turns a car starts in the pits, per stop
- **turns lost**: arrival turn of the bot that always stops minus the same bot
  that never stops (the stop's real cost, after the fresh tyres)
- **Δ points**: points per race of the bot that always stops minus the one
  that never stops. Near 0: stopping is a real choice; very negative: nobody
  should stop; very positive: everybody must stop
- **spread**: points of the best strategy minus the worst (how much the way
  you drive matters)

## Base rules: straight stop and laps

| case | rules | turns | out% | Δ points | spread |
| --- | --- | --- | --- | --- | --- |
| official, 2 laps | — | 50.8 | 10.4 | +0.17 | 1.98 |
| straight stop, 2 laps | `straight-stop` | 51.5 | 6.3 | −0.27 | 1.47 |
| official, 3 laps | `three-laps` | 74.3 | 25.1 | +1.11 | 2.49 |
| straight stop, 3 laps | `straight-stop three-laps` | 75.9 | 17.1 | +0.99 | 2.11 |

- Removing the straight stop saves less than one turn per race (−1.4%):
  the bots go from corner to corner anyway. It does put more cars out
  (10% against 6%) and widens the gap between strategies.
- 3 laps is 47% longer than 2. With 6 tyre points a car that never stops
  uses about 5 in 2 laps: in 2 laps the stop is barely needed, whatever its
  rule. In 3 laps not stopping costs a lot (one car in five out).

## Pit stop rules, 2 laps, with the straight stop

| case | rules | pit turns | turns lost | Δ points |
| --- | --- | --- | --- | --- |
| official | `straight-stop` | 3.1 | 0.4 | −0.27 |
| exit always 2 squares (25/11) | `+ pit-exit-2` | 3.2 | 0.3 | −0.25 |
| restart in 2nd (15/12) | `+ pit-restart-2` | 3.2 | 0.6 | −0.53 |
| lane 4 squares (16/12) | `+ pit-fixed-4` | 4.7 | 2.4 | −2.43 |
| lane 5 squares | `+ pit-fixed-5` | 4.0 | 1.6 | −1.86 |
| lane 6 squares (17/12) | `+ pit-fixed-6` | 3.6 | 1.3 | −1.23 |
| lane 7 squares (17/12) | `+ pit-fixed-7` | 3.1 | 0.7 | −0.73 |
| lane 7 squares, ghosts | `+ pit-fixed-7 pit-ghost` | 3.0 | 0.6 | −0.51 |
| lane in 3rd gear (17/12) | `+ pit-gear-3` | 3.5 | 1.0 | −1.10 |
| skip a turn | `+ pit-timed` | 1.5 | −0.3 | +0.61 |
| skip two turns | `+ pit-timed-2` | 2.5 | 0.5 | −0.41 |

## Pit stop rules, 3 laps, with the straight stop

| case | rules | pit turns | turns lost | Δ points | spread |
| --- | --- | --- | --- | --- | --- |
| official | `straight-stop three-laps` | 3.1 | −0.5 | +0.99 | 2.11 |
| restart in 2nd | `+ pit-restart-2` | 3.1 | −0.3 | +0.46 | 1.92 |
| lane 4 squares | `+ pit-fixed-4` | 4.7 | 1.6 | −1.07 | 2.08 |
| lane 7 squares | `+ pit-fixed-7` | 3.1 | 0.1 | +0.24 | 1.50 |
| lane in 3rd gear | `+ pit-gear-3` | 3.5 | 0.4 | +0.05 | 1.44 |
| skip a turn | `+ pit-timed` | 1.5 | −1.4 | +1.36 | 2.50 |
| skip two turns | `+ pit-timed-2` | 2.5 | −0.2 | +0.46 | 1.75 |

## Box position

"Whoever has the first box always leaves last" (25/11): the average
finishing position of cars that stopped in the first four boxes and in the
last ones differs by 0 to 0.3 places, in both directions depending on the
rule. The box drawn does not decide much.

## What it means

- In 2 laps the stop is nearly useless (the tyres last), so every rule that
  slows it only punishes who stops. Official rules or the exit of 2 squares
  keep it close to a free choice; the fixed lane at 4 or 5 squares makes it a
  mistake to stop at all.
- In 3 laps the stop matters. With the official rule everybody must stop
  (+1 point). The 3rd gear lane (`pit-gear-3`) and the 7 squares lane make it
  a real choice (+0.05 and +0.24): a careful car without stops and a car
  that stops end up level, which is what the group asked for ("a stop made at
  the right moment becomes strategic").
- "A stop that costs 3 turns": the turns in the pits are already about 3 with
  the official rule; what costs is far less (half a turn), because the fresh
  tyres give back the time. The 4 squares lane costs 2.4 turns in 2 laps and
  is the only rule close to that, but then stopping never pays.

## Limits

Bots, not people: they do not tire or misjudge, and a turn of theirs takes
no time (an evening also depends on how long players think). Not modelled:
weather and tyre types (the soft tyres mentioned on 2/11), qualifying. Where
the chat was not precise the rule had to be interpreted: `pit-restart-2`
keeps the black die 50/50 and rolls the 2nd gear die on 1-10; `pit-gear-3`
rolls the 3rd gear die in the lane, with the black die at the box as the
fixed lanes; `pit-ghost` as described in the README.
