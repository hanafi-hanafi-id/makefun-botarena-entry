// Deterministic grid arena.
//
// Coordinate system: origin is the top-left cell. x grows to the right and
// y grows downward. A match is a pure function of its config and the action
// sequence: identical inputs always produce identical states, so any match
// can be replayed exactly from its record.

export const MAX_ENERGY = 10;
export const START_ENERGY = 5;
export const START_HP = 20;
export const MOVE_COST = 1;
export const ATTACK_COST = 2;
export const ATTACK_DAMAGE = 3;
export const ATTACK_COOLDOWN = 2;
export const WAIT_REGEN = 2;

const DEFAULTS = { seed: 1, width: 8, height: 8, maxTicks: 100 };

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

// Normalize any seed (number or string) to a non-zero uint32 so the stored
// rngState is stable and JSON-serializable.
export function normalizeSeed(seed) {
  let hash;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    hash = Math.trunc(seed) >>> 0;
  } else {
    const text = String(seed ?? DEFAULTS.seed);
    hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash >>>= 0;
  }
  return hash === 0 ? 0x9e3779b9 : hash;
}

// One xorshift32 step. Pure: same input, same output.
export function nextRngState(state) {
  let x = normalizeSeed(state);
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  x >>>= 0;
  return x === 0 ? 0x9e3779b9 : x;
}

function requireInteger(value, name) {
  if (!Number.isInteger(value)) {
    throw new TypeError(`${name} must be an integer`);
  }
  return value;
}

function compareIds(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sa = String(a);
  const sb = String(b);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

function normalizeConfig(config) {
  if (!isPlainObject(config)) {
    throw new TypeError('config must be an object');
  }
  const seed = config.seed ?? DEFAULTS.seed;
  const width = requireInteger(config.width ?? DEFAULTS.width, 'config.width');
  const height = requireInteger(config.height ?? DEFAULTS.height, 'config.height');
  const maxTicks = requireInteger(config.maxTicks ?? DEFAULTS.maxTicks, 'config.maxTicks');
  if (width < 1) throw new RangeError('config.width must be at least 1');
  if (height < 1) throw new RangeError('config.height must be at least 1');
  if (maxTicks < 0) throw new RangeError('config.maxTicks must be at least 0');
  if (!Array.isArray(config.bots) || config.bots.length < 1) {
    throw new TypeError('config.bots must be a non-empty array');
  }

  const seenIds = new Set();
  const occupied = new Set();
  const bots = config.bots.map((bot, index) => {
    if (!isPlainObject(bot)) {
      throw new TypeError(`config.bots[${index}] must be an object`);
    }
    const id = bot.id ?? index;
    if (typeof id !== 'string' && typeof id !== 'number') {
      throw new TypeError(`config.bots[${index}].id must be a string or number`);
    }
    const idKey = `${typeof id}:${String(id)}`;
    if (seenIds.has(idKey)) {
      throw new RangeError(`duplicate bot id: ${String(id)}`);
    }
    seenIds.add(idKey);

    const x = requireInteger(bot.x, `config.bots[${index}].x`);
    const y = requireInteger(bot.y, `config.bots[${index}].y`);
    if (x < 0 || x >= width || y < 0 || y >= height) {
      throw new RangeError(`config.bots[${index}] starts outside the arena`);
    }
    const cell = `${x},${y}`;
    if (occupied.has(cell)) {
      throw new RangeError(`config.bots[${index}] starts on an occupied cell`);
    }
    occupied.add(cell);

    const hp = bot.hp ?? START_HP;
    const energy = bot.energy ?? START_ENERGY;
    if (typeof hp !== 'number' || !Number.isFinite(hp)) {
      throw new TypeError(`config.bots[${index}].hp must be a finite number`);
    }
    if (typeof energy !== 'number' || !Number.isFinite(energy)) {
      throw new TypeError(`config.bots[${index}].energy must be a finite number`);
    }
    return {
      id,
      x,
      y,
      hp,
      energy: Math.max(0, Math.min(MAX_ENERGY, energy)),
    };
  });

  return { seed, width, height, maxTicks, bots };
}

function aliveBots(state) {
  return state.bots.filter((bot) => bot.hp > 0);
}

function pickWinner(state) {
  const alive = aliveBots(state);
  if (alive.length === 0) return null;
  if (alive.length === 1) return alive[0].id;
  // Tie-break at maxTicks: highest hp, then highest energy, then smallest id.
  const ranked = [...alive].sort((a, b) => {
    if (b.hp !== a.hp) return b.hp - a.hp;
    if (b.energy !== a.energy) return b.energy - a.energy;
    return compareIds(a.id, b.id);
  });
  return ranked[0].id;
}

function finishIfNeeded(state) {
  const alive = aliveBots(state).length;
  if (alive <= 1 || state.tick >= state.maxTicks) {
    state.status = 'finished';
    state.winner = pickWinner(state);
  }
  return state;
}

export function createMatch(config) {
  const normalized = normalizeConfig(config);
  const state = {
    tick: 0,
    seed: normalized.seed,
    rngState: normalizeSeed(normalized.seed),
    width: normalized.width,
    height: normalized.height,
    maxTicks: normalized.maxTicks,
    bots: normalized.bots.map((bot) => ({
      id: bot.id,
      x: bot.x,
      y: bot.y,
      hp: bot.hp,
      energy: bot.energy,
      cooldown: 0,
      alive: bot.hp > 0,
    })),
    status: 'running',
    winner: null,
    log: [],
  };
  return finishIfNeeded(state);
}

// Accept actions as an array of { botId, type, ... } entries, an array of
// [botId, action] pairs, or a plain object keyed by botId. Returns a list of
// { botId, action } in the order supplied.
function normalizeActions(actions) {
  if (actions === undefined || actions === null) return [];
  if (Array.isArray(actions)) {
    return actions.map((entry) => {
      if (Array.isArray(entry) && entry.length === 2) {
        return { botId: entry[0], action: entry[1] };
      }
      if (isPlainObject(entry)) {
        const { botId, id, ...rest } = entry;
        const action = isPlainObject(entry.action) ? entry.action : rest;
        return { botId: botId ?? id, action };
      }
      return { botId: undefined, action: entry };
    });
  }
  if (isPlainObject(actions)) {
    return Object.entries(actions).map(([botId, action]) => ({ botId, action }));
  }
  throw new TypeError('actions must be an array or an object keyed by botId');
}

function normalizeAction(action) {
  if (typeof action === 'string') return { type: action };
  if (!isPlainObject(action)) return { type: undefined };
  const type = action.type ?? action.kind ?? action.action;
  const normalized = { type };
  if (type === 'move') {
    normalized.dx = action.dx;
    normalized.dy = action.dy;
  } else if (type === 'attack') {
    normalized.targetId = action.targetId ?? action.target;
  }
  return normalized;
}

function findBot(state, id) {
  // Object-keyed actions arrive with string keys, so fall back to a string
  // comparison when an exact id match fails.
  return (
    state.bots.find((bot) => bot.id === id) ??
    state.bots.find((bot) => String(bot.id) === String(id))
  );
}

function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function occupantAt(state, x, y, exceptId) {
  return state.bots.find(
    (bot) => bot.hp > 0 && bot.id !== exceptId && bot.x === x && bot.y === y,
  );
}

export function stepMatch(state, actions) {
  if (!isPlainObject(state) || !Array.isArray(state.bots)) {
    throw new TypeError('state must be a match state from createMatch');
  }
  const next = clone(state);
  if (next.status === 'finished') return next;

  const tick = next.tick;
  const entries = [];
  const record = (botId, action, outcome, reason) => {
    entries.push({ tick, botId, action: clone(action), outcome, reason: reason ?? null });
  };

  // ---- Validation: one action per bot, first submission wins. ----
  const chosen = new Map();
  const extras = [];
  for (const { botId, action } of normalizeActions(actions)) {
    const bot = botId === undefined ? undefined : findBot(next, botId);
    if (!bot) {
      extras.push({ botId: botId ?? null, action: normalizeAction(action), reason: 'unknown-bot' });
      continue;
    }
    if (chosen.has(bot.id)) {
      extras.push({ botId: bot.id, action: normalizeAction(action), reason: 'duplicate-action' });
      continue;
    }
    chosen.set(bot.id, normalizeAction(action));
  }

  const waiting = new Set();
  const justAttacked = new Set();
  const outcomes = new Map();

  const markWait = (bot, action, reason) => {
    waiting.add(bot.id);
    outcomes.set(bot.id, { action, outcome: 'waited', reason });
  };
  const markRejected = (bot, action, reason) => {
    outcomes.set(bot.id, { action, outcome: 'rejected', reason });
  };

  // Dead bots cannot act; bots without an action wait.
  for (const bot of next.bots) {
    const action = chosen.get(bot.id);
    if (bot.hp <= 0) {
      if (action) markRejected(bot, action, 'bot-dead');
      continue;
    }
    if (!action) {
      markWait(bot, { type: 'wait' }, 'no-action');
    }
  }

  // ---- Movement, in bot order. Blocked moves become waits. ----
  for (const bot of next.bots) {
    if (bot.hp <= 0 || outcomes.has(bot.id)) continue;
    const action = chosen.get(bot.id);
    if (!action || action.type !== 'move') continue;

    const { dx, dy } = action;
    if (
      !Number.isInteger(dx) ||
      !Number.isInteger(dy) ||
      dx < -1 ||
      dx > 1 ||
      dy < -1 ||
      dy > 1 ||
      (dx === 0 && dy === 0)
    ) {
      markRejected(bot, action, 'invalid-move');
      continue;
    }
    if (bot.energy < MOVE_COST) {
      markRejected(bot, action, 'insufficient-energy');
      continue;
    }
    const targetX = bot.x + dx;
    const targetY = bot.y + dy;
    if (targetX < 0 || targetX >= next.width || targetY < 0 || targetY >= next.height) {
      markWait(bot, action, 'blocked-out-of-bounds');
      continue;
    }
    if (occupantAt(next, targetX, targetY, bot.id)) {
      markWait(bot, action, 'blocked-occupied');
      continue;
    }
    // Diagonal moves may not cut a corner past a living bot.
    if (
      dx !== 0 &&
      dy !== 0 &&
      (occupantAt(next, bot.x + dx, bot.y, bot.id) ||
        occupantAt(next, bot.x, bot.y + dy, bot.id))
    ) {
      markWait(bot, action, 'blocked-corner');
      continue;
    }
    bot.x = targetX;
    bot.y = targetY;
    bot.energy -= MOVE_COST;
    outcomes.set(bot.id, { action, outcome: 'moved', reason: null });
  }

  // ---- Attacks, in bot order. ----
  for (const bot of next.bots) {
    if (outcomes.has(bot.id)) continue;
    const action = chosen.get(bot.id);
    if (!action) continue;

    if (action.type === 'wait') {
      if (bot.hp > 0) markWait(bot, action, null);
      else markRejected(bot, action, 'bot-dead');
      continue;
    }
    if (action.type !== 'attack') {
      markRejected(bot, action, 'unknown-action');
      continue;
    }
    if (bot.hp <= 0) {
      markRejected(bot, action, 'bot-dead');
      continue;
    }
    const target = action.targetId === undefined ? undefined : findBot(next, action.targetId);
    if (!target || target.id === bot.id) {
      markRejected(bot, action, 'invalid-target');
      continue;
    }
    if (target.hp <= 0) {
      markRejected(bot, action, 'target-dead');
      continue;
    }
    if (chebyshev(bot, target) > 1) {
      markRejected(bot, action, 'target-out-of-range');
      continue;
    }
    if (bot.cooldown > 0) {
      markRejected(bot, action, 'cooldown');
      continue;
    }
    if (bot.energy < ATTACK_COST) {
      markRejected(bot, action, 'insufficient-energy');
      continue;
    }
    bot.energy -= ATTACK_COST;
    bot.cooldown = ATTACK_COOLDOWN;
    justAttacked.add(bot.id);
    target.hp -= ATTACK_DAMAGE;
    if (target.hp <= 0) target.alive = false;
    outcomes.set(bot.id, { action, outcome: 'attacked', reason: null });
  }

  // ---- Regen and cooldown. ----
  // Waiting bots regain energy. Cooldowns tick down, except for a bot that
  // attacked this tick: its full two-tick cooldown starts next tick.
  for (const bot of next.bots) {
    if (bot.hp > 0 && waiting.has(bot.id)) {
      bot.energy = Math.min(MAX_ENERGY, bot.energy + WAIT_REGEN);
    }
    if (bot.cooldown > 0 && !justAttacked.has(bot.id)) {
      bot.cooldown -= 1;
    }
    bot.alive = bot.hp > 0;
  }

  // Log in bot order, then any unknown/duplicate submissions.
  for (const bot of next.bots) {
    const result = outcomes.get(bot.id);
    if (result) record(bot.id, result.action, result.outcome, result.reason);
  }
  for (const extra of extras) {
    record(extra.botId, extra.action, 'rejected', extra.reason);
  }
  next.log.push(...entries);

  next.tick += 1;
  next.rngState = nextRngState(next.rngState);
  return finishIfNeeded(next);
}

function botView(state, bot) {
  const copy = (entry) => ({
    id: entry.id,
    x: entry.x,
    y: entry.y,
    hp: entry.hp,
    energy: entry.energy,
    cooldown: entry.cooldown,
    alive: entry.hp > 0,
  });
  return {
    tick: state.tick,
    self: copy(bot),
    enemies: state.bots.filter((entry) => entry.id !== bot.id).map(copy),
    width: state.width,
    height: state.height,
    maxTicks: state.maxTicks,
  };
}

function resultOf(state) {
  return {
    winner: state.winner,
    ticks: state.tick,
    status: state.status,
    finalBots: clone(state.bots),
  };
}

export function runMatch(config, botA, botB) {
  if (typeof botA !== 'function' || typeof botB !== 'function') {
    throw new TypeError('runMatch requires two bot functions');
  }
  const normalized = normalizeConfig(config);
  if (normalized.bots.length !== 2) {
    throw new RangeError('runMatch requires exactly two bots in config.bots');
  }
  const players = [botA, botB];
  let state = createMatch(normalized);
  const actions = [];

  while (state.status !== 'finished') {
    const tickActions = state.bots.map((bot, index) => {
      const action = normalizeAction(players[index](botView(state, bot)));
      return { botId: bot.id, ...action };
    });
    actions.push(tickActions);
    state = stepMatch(state, tickActions);
  }

  return {
    config: normalized,
    actions,
    finalState: state,
    result: resultOf(state),
  };
}

export function replayMatch(record) {
  if (!isPlainObject(record) || !isPlainObject(record.config)) {
    throw new TypeError('record must be an object with config and actions');
  }
  if (!Array.isArray(record.actions)) {
    throw new TypeError('record.actions must be an array of per-tick actions');
  }
  let state = createMatch(record.config);
  for (const tickActions of record.actions) {
    state = stepMatch(state, tickActions);
  }
  return state;
}
