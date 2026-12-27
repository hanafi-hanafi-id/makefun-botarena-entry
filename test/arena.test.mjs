import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import test from 'node:test';

import { createMatch, replayMatch, runMatch, stepMatch } from '../src/arena.mjs';
import { chaserBot, kiterBot, randomBot } from '../src/bots.mjs';

function baseConfig(overrides = {}) {
  return {
    seed: 42,
    width: 8,
    height: 8,
    maxTicks: 100,
    bots: [
      { id: 'A', x: 1, y: 1, hp: 20, energy: 5 },
      { id: 'B', x: 6, y: 6, hp: 20, energy: 5 },
    ],
    ...overrides,
  };
}

function bot(state, id) {
  return state.bots.find((entry) => entry.id === id);
}

test('createMatch applies defaults and a JSON-serializable state', () => {
  const state = createMatch({
    seed: 7,
    width: 4,
    height: 4,
    maxTicks: 10,
    bots: [
      { id: 'A', x: 0, y: 0 },
      { id: 'B', x: 3, y: 3 },
    ],
  });
  assert.equal(state.tick, 0);
  assert.equal(state.seed, 7);
  assert.equal(typeof state.rngState, 'number');
  assert.equal(state.status, 'running');
  assert.equal(state.winner, null);
  assert.deepEqual(state.log, []);
  assert.equal(bot(state, 'A').hp, 20);
  assert.equal(bot(state, 'A').energy, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
});

test('createMatch rejects invalid configs', () => {
  assert.throws(() => createMatch(null), TypeError);
  assert.throws(() => createMatch(baseConfig({ width: 0 })), RangeError);
  assert.throws(
    () =>
      createMatch(
        baseConfig({
          bots: [
            { id: 'A', x: 8, y: 0 },
            { id: 'B', x: 1, y: 1 },
          ],
        }),
      ),
    RangeError,
  );
  assert.throws(
    () =>
      createMatch(
        baseConfig({
          bots: [
            { id: 'A', x: 1, y: 1 },
            { id: 'A', x: 2, y: 2 },
          ],
        }),
      ),
    RangeError,
  );
  assert.throws(
    () =>
      createMatch(
        baseConfig({
          bots: [
            { id: 'A', x: 1, y: 1 },
            { id: 'B', x: 1, y: 1 },
          ],
        }),
      ),
    RangeError,
  );
});

test('movement: orthogonal and diagonal moves cost 1 energy', () => {
  let state = createMatch(baseConfig());
  state = stepMatch(state, [
    { botId: 'A', type: 'move', dx: 1, dy: 0 },
    { botId: 'B', type: 'move', dx: -1, dy: -1 },
  ]);
  assert.deepEqual([bot(state, 'A').x, bot(state, 'A').y], [2, 1]);
  assert.deepEqual([bot(state, 'B').x, bot(state, 'B').y], [5, 5]);
  assert.equal(bot(state, 'A').energy, 4);
  assert.equal(bot(state, 'B').energy, 4);
  assert.equal(state.tick, 1);
  assert.deepEqual(
    state.log.map((entry) => entry.outcome),
    ['moved', 'moved'],
  );
});

test('movement: leaving the arena becomes a wait', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 0, y: 0, hp: 20, energy: 5 },
        { id: 'B', x: 6, y: 6, hp: 20, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'move', dx: -1, dy: 0 },
    { botId: 'B', type: 'wait' },
  ]);
  assert.deepEqual([bot(state, 'A').x, bot(state, 'A').y], [0, 0]);
  assert.equal(bot(state, 'A').energy, 7); // wait regen, no move cost
  assert.equal(state.log[0].outcome, 'waited');
  assert.equal(state.log[0].reason, 'blocked-out-of-bounds');
});

test('movement: occupied destination becomes a wait, in bot order', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 2, y: 2, hp: 20, energy: 5 },
        { id: 'B', x: 3, y: 2, hp: 20, energy: 5 },
      ],
    }),
  );
  // A tries to enter B's cell; B moves away afterwards, but movement is
  // resolved in bot order so A is still blocked.
  state = stepMatch(state, [
    { botId: 'A', type: 'move', dx: 1, dy: 0 },
    { botId: 'B', type: 'move', dx: 1, dy: 0 },
  ]);
  assert.deepEqual([bot(state, 'A').x, bot(state, 'A').y], [2, 2]);
  assert.deepEqual([bot(state, 'B').x, bot(state, 'B').y], [4, 2]);
  assert.equal(state.log[0].reason, 'blocked-occupied');
});

test('movement: diagonal corner cutting past a bot becomes a wait', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 2, y: 2, hp: 20, energy: 5 },
        { id: 'B', x: 3, y: 2, hp: 20, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'move', dx: 1, dy: 1 },
    { botId: 'B', type: 'wait' },
  ]);
  assert.deepEqual([bot(state, 'A').x, bot(state, 'A').y], [2, 2]);
  assert.equal(state.log[0].reason, 'blocked-corner');
});

test('movement: invalid deltas and empty energy are rejected', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 2, y: 2, hp: 20, energy: 0 },
        { id: 'B', x: 6, y: 6, hp: 20, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'move', dx: 1, dy: 0 },
    { botId: 'B', type: 'move', dx: 2, dy: 0 },
  ]);
  assert.equal(state.log[0].outcome, 'rejected');
  assert.equal(state.log[0].reason, 'insufficient-energy');
  assert.equal(bot(state, 'A').energy, 0);
  assert.equal(state.log[1].outcome, 'rejected');
  assert.equal(state.log[1].reason, 'invalid-move');
});

test('wait regains 2 energy up to the cap of 10', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 1, y: 1, hp: 20, energy: 9 },
        { id: 'B', x: 6, y: 6, hp: 20, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'wait' },
    { botId: 'B', type: 'wait' },
  ]);
  assert.equal(bot(state, 'A').energy, 10);
  assert.equal(bot(state, 'B').energy, 7);
});

test('attack: adjacent hit deals 3 damage, costs 2 energy, sets cooldown', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 2, y: 2, hp: 20, energy: 5 },
        { id: 'B', x: 3, y: 3, hp: 20, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'attack', targetId: 'B' },
    { botId: 'B', type: 'wait' },
  ]);
  assert.equal(bot(state, 'B').hp, 17);
  assert.equal(bot(state, 'A').energy, 3);
  assert.equal(bot(state, 'A').cooldown, 2);
  assert.equal(state.log[0].outcome, 'attacked');
});

test('attack: cooldown blocks the next two ticks, then clears', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 2, y: 2, hp: 20, energy: 10 },
        { id: 'B', x: 3, y: 2, hp: 20, energy: 5 },
      ],
    }),
  );
  const attack = [
    { botId: 'A', type: 'attack', targetId: 'B' },
    { botId: 'B', type: 'wait' },
  ];
  state = stepMatch(state, attack);
  assert.equal(bot(state, 'B').hp, 17);

  state = stepMatch(state, attack);
  assert.equal(bot(state, 'B').hp, 17);
  assert.equal(state.log.at(-2).reason, 'cooldown');
  assert.equal(bot(state, 'A').cooldown, 1);

  state = stepMatch(state, attack);
  assert.equal(bot(state, 'B').hp, 17);
  assert.equal(bot(state, 'A').cooldown, 0);

  state = stepMatch(state, attack);
  assert.equal(bot(state, 'B').hp, 14);
});

test('attack: out of range and low energy are rejected without cost', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 1, y: 1, hp: 20, energy: 1 },
        { id: 'B', x: 3, y: 1, hp: 20, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'attack', targetId: 'B' },
    { botId: 'B', type: 'attack', targetId: 'A' },
  ]);
  assert.equal(state.log[0].reason, 'target-out-of-range');
  assert.equal(state.log[1].reason, 'target-out-of-range');
  assert.equal(bot(state, 'A').energy, 1);
  assert.equal(bot(state, 'B').hp, 20);

  state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 1, y: 1, hp: 20, energy: 1 },
        { id: 'B', x: 2, y: 1, hp: 20, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'attack', targetId: 'B' },
    { botId: 'B', type: 'wait' },
  ]);
  assert.equal(state.log[0].reason, 'insufficient-energy');
  assert.equal(bot(state, 'B').hp, 20);
});

test('movement resolves before attacks in the same tick', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 1, y: 1, hp: 20, energy: 5 },
        { id: 'B', x: 3, y: 1, hp: 20, energy: 5 },
      ],
    }),
  );
  // B steps into range, then A's attack lands in the same tick.
  state = stepMatch(state, [
    { botId: 'A', type: 'attack', targetId: 'B' },
    { botId: 'B', type: 'move', dx: -1, dy: 0 },
  ]);
  assert.equal(bot(state, 'B').hp, 17);
  assert.equal(bot(state, 'B').x, 2);
});

test('lethal damage ends the match with the survivor as winner', () => {
  let state = createMatch(
    baseConfig({
      bots: [
        { id: 'A', x: 2, y: 2, hp: 20, energy: 5 },
        { id: 'B', x: 3, y: 2, hp: 3, energy: 5 },
      ],
    }),
  );
  state = stepMatch(state, [
    { botId: 'A', type: 'attack', targetId: 'B' },
    { botId: 'B', type: 'attack', targetId: 'A' },
  ]);
  assert.equal(bot(state, 'B').hp, 0);
  assert.equal(bot(state, 'B').alive, false);
  assert.equal(state.status, 'finished');
  assert.equal(state.winner, 'A');
  // B died before its attack resolved.
  assert.equal(bot(state, 'A').hp, 20);
  assert.equal(state.log[1].reason, 'bot-dead');

  // Stepping a finished match is a no-op.
  const after = stepMatch(state, [{ botId: 'A', type: 'wait' }]);
  assert.deepEqual(after, state);
});

test('stepMatch does not mutate the input state', () => {
  const state = createMatch(baseConfig());
  const snapshot = JSON.parse(JSON.stringify(state));
  stepMatch(state, [{ botId: 'A', type: 'move', dx: 1, dy: 1 }]);
  assert.deepEqual(state, snapshot);
});

test('missing, duplicate and unknown actions are logged', () => {
  let state = createMatch(baseConfig());
  state = stepMatch(state, [
    { botId: 'A', type: 'move', dx: 1, dy: 0 },
    { botId: 'A', type: 'wait' },
    { botId: 'Z', type: 'wait' },
  ]);
  // B had no action, so it waited and regained energy.
  assert.equal(bot(state, 'B').energy, 7);
  const reasons = state.log.map((entry) => entry.reason);
  assert.ok(reasons.includes('duplicate-action'));
  assert.ok(reasons.includes('unknown-bot'));
  assert.ok(reasons.includes('no-action'));
  for (const entry of state.log) {
    assert.equal(entry.tick, 0);
    assert.ok('botId' in entry && 'action' in entry && 'outcome' in entry);
  }
});

test('actions may also be given as an object keyed by botId', () => {
  let state = createMatch(baseConfig());
  state = stepMatch(state, {
    A: { type: 'move', dx: 0, dy: 1 },
    B: { type: 'wait' },
  });
  assert.deepEqual([bot(state, 'A').x, bot(state, 'A').y], [1, 2]);
});

test('maxTicks tie-break: hp, then energy, then smallest id', () => {
  const byHp = runMatch(
    baseConfig({
      maxTicks: 1,
      bots: [
        { id: 'A', x: 0, y: 0, hp: 10, energy: 5 },
        { id: 'B', x: 7, y: 7, hp: 20, energy: 5 },
      ],
    }),
    () => ({ type: 'wait' }),
    () => ({ type: 'wait' }),
  );
  assert.equal(byHp.result.winner, 'B');
  assert.equal(byHp.result.ticks, 1);

  const byEnergy = runMatch(
    baseConfig({
      maxTicks: 1,
      bots: [
        { id: 'A', x: 0, y: 0, hp: 20, energy: 8 },
        { id: 'B', x: 7, y: 7, hp: 20, energy: 5 },
      ],
    }),
    () => ({ type: 'wait' }),
    () => ({ type: 'wait' }),
  );
  assert.equal(byEnergy.result.winner, 'A');

  const byId = runMatch(
    baseConfig({
      maxTicks: 1,
      bots: [
        { id: 'B', x: 0, y: 0, hp: 20, energy: 5 },
        { id: 'A', x: 7, y: 7, hp: 20, energy: 5 },
      ],
    }),
    () => ({ type: 'wait' }),
    () => ({ type: 'wait' }),
  );
  assert.equal(byId.result.winner, 'A');
});

test('runMatch is deterministic and replayMatch reproduces it exactly', () => {
  const config = baseConfig({
    bots: [
      { id: 'A', x: 0, y: 0, hp: 20, energy: 5 },
      { id: 'B', x: 7, y: 7, hp: 20, energy: 5 },
    ],
  });
  const first = runMatch(config, chaserBot, kiterBot);
  const second = runMatch(config, chaserBot, kiterBot);
  assert.deepEqual(second, first);
  assert.equal(first.finalState.status, 'finished');
  assert.ok(first.result.ticks <= 100);
  assert.deepEqual(replayMatch(first), first.finalState);
  assert.deepEqual(
    replayMatch({ config: first.config, actions: first.actions }),
    first.finalState,
  );
});

test('randomBot is deterministic per seed and legal', () => {
  const view = {
    tick: 0,
    self: { id: 'A', x: 3, y: 3, hp: 20, energy: 5, cooldown: 0, alive: true },
    enemies: [{ id: 'B', x: 4, y: 3, hp: 20, energy: 5, cooldown: 0, alive: true }],
    width: 8,
    height: 8,
    maxTicks: 100,
  };
  const one = randomBot(42);
  const two = randomBot(42);
  const seqOne = Array.from({ length: 20 }, () => one(view));
  const seqTwo = Array.from({ length: 20 }, () => two(view));
  assert.deepEqual(seqOne, seqTwo);
  for (const action of seqOne) {
    assert.ok(['wait', 'move', 'attack'].includes(action.type));
  }

  const record = runMatch(baseConfig(), randomBot(1), randomBot(2));
  assert.deepEqual(replayMatch(record), record.finalState);
});

test('chaser closes distance and attacks when adjacent', () => {
  const far = {
    tick: 0,
    self: { id: 'A', x: 0, y: 0, hp: 20, energy: 5, cooldown: 0, alive: true },
    enemies: [{ id: 'B', x: 5, y: 5, hp: 20, energy: 5, cooldown: 0, alive: true }],
    width: 8,
    height: 8,
    maxTicks: 100,
  };
  assert.deepEqual(chaserBot(far), { type: 'move', dx: 1, dy: 1 });

  const adjacent = {
    ...far,
    self: { ...far.self, x: 4, y: 4 },
  };
  assert.deepEqual(chaserBot(adjacent), { type: 'attack', targetId: 'B' });

  const tired = { ...adjacent, self: { ...adjacent.self, energy: 1 } };
  assert.deepEqual(chaserBot(tired), { type: 'wait' });
});

test('kiter keeps distance 2-3 and attacks adjacent only with 4+ energy', () => {
  const view = (self, enemy) => ({
    tick: 0,
    self: { id: 'A', hp: 20, cooldown: 0, alive: true, ...self },
    enemies: [{ id: 'B', hp: 20, energy: 5, cooldown: 0, alive: true, ...enemy }],
    width: 8,
    height: 8,
    maxTicks: 100,
  });

  // Adjacent with reserve energy: attack.
  assert.deepEqual(
    kiterBot(view({ x: 3, y: 3, energy: 4 }, { x: 4, y: 3 })),
    { type: 'attack', targetId: 'B' },
  );
  // Adjacent without reserve: flee.
  const flee = kiterBot(view({ x: 3, y: 3, energy: 3 }, { x: 4, y: 3 }));
  assert.equal(flee.type, 'move');
  assert.ok(flee.dx < 0);
  // Inside the band: wait and recharge.
  assert.deepEqual(
    kiterBot(view({ x: 3, y: 3, energy: 3 }, { x: 5, y: 3 })),
    { type: 'wait' },
  );
  assert.deepEqual(
    kiterBot(view({ x: 3, y: 3, energy: 3 }, { x: 6, y: 3 })),
    { type: 'wait' },
  );
  // Too far: close in.
  const close = kiterBot(view({ x: 0, y: 0, energy: 5 }, { x: 7, y: 7 }));
  assert.deepEqual(close, { type: 'move', dx: 1, dy: 1 });
});

test('CLI prints one JSON object for a valid match', () => {
  const output = execFileSync(
    process.execPath,
    ['src/cli.mjs', '--seed', '42', '--bot-a', 'chaser', '--bot-b', 'kiter', '--max-ticks', '100'],
    { encoding: 'utf8' },
  );
  const lines = output.trim().split('\n');
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.seed, 42);
  assert.equal(parsed.botA, 'chaser');
  assert.equal(parsed.botB, 'kiter');
  assert.ok(['A', 'B', null].includes(parsed.winner));
  assert.equal(typeof parsed.ticks, 'number');
  assert.equal(parsed.finalBots.length, 2);
});

test('CLI rejects invalid arguments with usage on stderr', () => {
  for (const args of [
    ['--bot-a', 'nope'],
    ['--seed', 'abc'],
    ['--max-ticks', '-1'],
    ['--unknown', '1'],
    ['--seed'],
  ]) {
    const result = spawnSync(process.execPath, ['src/cli.mjs', ...args], {
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0, `args ${args.join(' ')} should fail`);
    assert.match(result.stderr, /Usage:/);
    assert.equal(result.stdout, '');
  }
});
