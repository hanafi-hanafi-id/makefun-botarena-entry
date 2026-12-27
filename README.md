# BotArena Entry

A deterministic two-bot grid arena built for the make.fun BotArena bounty.
Node.js standard library only, no dependencies.

## Run

```sh
node src/cli.mjs --seed 42 --bot-a chaser --bot-b kiter --max-ticks 100
```

Prints a single JSON object: `seed`, `botA`, `botB`, `winner`, `ticks`, and
`finalBots`. Bots are `chaser`, `kiter`, or `random`, starting in opposite
corners of an 8x8 arena. Invalid arguments exit non-zero with usage on stderr.

## Test

```sh
npm test
```

## Rules

- The grid origin is the top-left cell; `x` grows right, `y` grows down.
- Bots start with 20 hp and 5 energy (energy cap 10) unless the config says
  otherwise.
- Each tick both bots submit one action: `move` (`dx`/`dy` in -1..1),
  `attack` (`targetId`), or `wait`.
- A move steps one cell orthogonally or diagonally and costs 1 energy.
  Moving out of the arena, into an occupied cell, or diagonally past a
  corner blocked by a living bot becomes a wait instead.
- An attack needs Chebyshev distance at most 1, at least 2 energy, and no
  active cooldown. It deals 3 damage, costs 2 energy, and sets a 2-tick
  cooldown (the bot cannot attack on the next two ticks).
- Waiting regains 2 energy, up to the cap of 10.
- Resolution order per tick is deterministic: validation, movement in bot
  order, attacks in bot order, then energy regen and cooldown countdown.
- A bot at hp <= 0 is dead. The match ends when at most one bot is alive or
  `maxTicks` is reached. The last living bot wins; at `maxTicks` the winner
  is the living bot with the highest hp, then highest energy, then smallest
  id. If every bot dies on the same tick, the winner is `null`.
- Every accepted or rejected action is recorded in `state.log` with its
  tick, botId, action, outcome, and rejection reason.

## API

`src/arena.mjs` exports:

- `createMatch(config)` — build the initial JSON-serializable state from
  `{ seed, width, height, maxTicks, bots: [{ id, x, y, hp, energy }] }`.
- `stepMatch(state, actions)` — advance one tick. Actions are an array of
  `{ botId, type, ... }` (an object keyed by botId also works). The input
  state is not mutated.
- `runMatch(config, botA, botB)` — play a full match between two bot
  functions, returning `{ config, actions, finalState, result }`.
- `replayMatch(record)` — re-apply a recorded action sequence and return the
  final state, deep-equal to the original match's `finalState`.

`src/bots.mjs` exports `chaserBot(view)`, `kiterBot(view)`, and
`randomBot(seed)`. A view is `{ tick, self, enemies, width, height,
maxTicks }`. The chaser closes distance and attacks when adjacent; the kiter
holds distance 2-3 and attacks from adjacency only with at least 4 energy;
the random bot picks among its legal actions with a seeded generator.

## Determinism

A match is a pure function of its config and action sequence. The arena and
bots use no ambient randomness, clocks, timers, network, or filesystem;
the only randomness comes from explicit seeds through a small xorshift32
generator. Replaying a record therefore reproduces the final state exactly,
including the log.

## Limitations

- `runMatch` is a two-bot match; `createMatch`/`stepMatch` accept more bots,
  but the example bots target their nearest enemy.
- Bots see the full arena state (no fog of war) and act simultaneously with
  deterministic in-tick ordering, so bot order matters when both bots contest
  a cell or strike on the same tick.
- The arena itself has no random events; the seed drives `randomBot` and the
  recorded `rngState` only.
