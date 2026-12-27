// Deterministic example bots. Each bot is a pure function of the view it is
// given (randomBot additionally carries its own seeded generator), so a match
// between any two of them replays exactly.

import { normalizeSeed, nextRngState } from './arena.mjs';

const DIRECTIONS = [
  { dx: 1, dy: 0 },
  { dx: 1, dy: 1 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: -1, dy: -1 },
  { dx: 0, dy: -1 },
  { dx: 1, dy: -1 },
];

function livingEnemies(view) {
  return (view.enemies ?? []).filter((enemy) => enemy.hp > 0);
}

function distance(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function compareIds(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function nearestEnemy(view) {
  const enemies = livingEnemies(view);
  if (enemies.length === 0) return null;
  return [...enemies].sort((a, b) => {
    const byDistance = distance(view.self, a) - distance(view.self, b);
    return byDistance !== 0 ? byDistance : compareIds(a.id, b.id);
  })[0];
}

function isFree(view, x, y) {
  if (x < 0 || x >= view.width || y < 0 || y >= view.height) return false;
  return !livingEnemies(view).some((enemy) => enemy.x === x && enemy.y === y);
}

// Legal one-cell moves, including the no-corner-cutting rule, in a fixed
// direction order so ties always break the same way.
function legalMoves(view) {
  const { self } = view;
  if (self.energy < 1) return [];
  return DIRECTIONS.filter(({ dx, dy }) => {
    if (!isFree(view, self.x + dx, self.y + dy)) return false;
    if (dx !== 0 && dy !== 0) {
      const cornerA = livingEnemies(view).some(
        (enemy) => enemy.x === self.x + dx && enemy.y === self.y,
      );
      const cornerB = livingEnemies(view).some(
        (enemy) => enemy.x === self.x && enemy.y === self.y + dy,
      );
      if (cornerA || cornerB) return false;
    }
    return true;
  });
}

function canAttack(view, enemy) {
  return (
    enemy !== null &&
    distance(view.self, enemy) <= 1 &&
    view.self.energy >= 2 &&
    (view.self.cooldown ?? 0) === 0
  );
}

// Chaser: close the distance every tick and attack whenever adjacent with
// enough energy and no cooldown. Waits to recharge when it cannot act.
export function chaserBot(view) {
  const enemy = nearestEnemy(view);
  if (!enemy) return { type: 'wait' };
  if (canAttack(view, enemy)) return { type: 'attack', targetId: enemy.id };
  if (distance(view.self, enemy) <= 1) return { type: 'wait' };

  const moves = legalMoves(view)
    .map((move) => ({
      move,
      resulting: distance(
        { x: view.self.x + move.dx, y: view.self.y + move.dy },
        enemy,
      ),
    }))
    .sort((a, b) => a.resulting - b.resulting);
  if (moves.length === 0) return { type: 'wait' };
  const best = moves[0];
  if (best.resulting >= distance(view.self, enemy)) return { type: 'wait' };
  return { type: 'move', dx: best.move.dx, dy: best.move.dy };
}

// Kiter: hold a distance of 2-3 cells. Attacks only from adjacency with at
// least 4 energy (so it keeps a reserve to flee), otherwise backs away or
// waits to recharge inside its preferred band.
export function kiterBot(view) {
  const enemy = nearestEnemy(view);
  if (!enemy) return { type: 'wait' };
  const current = distance(view.self, enemy);

  if (current <= 1 && view.self.energy >= 4 && (view.self.cooldown ?? 0) === 0) {
    return { type: 'attack', targetId: enemy.id };
  }

  const scored = legalMoves(view).map((move) => ({
    move,
    resulting: distance({ x: view.self.x + move.dx, y: view.self.y + move.dy }, enemy),
  }));

  if (current < 2) {
    // Too close: flee toward the 2-3 band, preferring the largest distance.
    const fleeing = scored
      .filter((entry) => entry.resulting > current)
      .sort((a, b) => {
        const bandA = a.resulting >= 2 && a.resulting <= 3 ? 0 : 1;
        const bandB = b.resulting >= 2 && b.resulting <= 3 ? 0 : 1;
        return bandA - bandB || b.resulting - a.resulting;
      });
    if (fleeing.length > 0) {
      return { type: 'move', dx: fleeing[0].move.dx, dy: fleeing[0].move.dy };
    }
    return { type: 'wait' };
  }

  if (current > 3) {
    const closing = scored
      .filter((entry) => entry.resulting < current)
      .sort((a, b) => {
        const bandA = a.resulting >= 2 && a.resulting <= 3 ? 0 : 1;
        const bandB = b.resulting >= 2 && b.resulting <= 3 ? 0 : 1;
        return bandA - bandB || a.resulting - b.resulting;
      });
    if (closing.length > 0) {
      return { type: 'move', dx: closing[0].move.dx, dy: closing[0].move.dy };
    }
    return { type: 'wait' };
  }

  // Inside the preferred band: hold position and recharge.
  return { type: 'wait' };
}

// Seeded random bot: picks uniformly among its currently legal actions using
// its own xorshift32 generator. Two bots built from the same seed produce the
// same action sequence for the same sequence of views.
export function randomBot(seed) {
  let rngState = normalizeSeed(seed);
  return function random(view) {
    const options = [{ type: 'wait' }];
    for (const move of legalMoves(view)) {
      options.push({ type: 'move', dx: move.dx, dy: move.dy });
    }
    for (const enemy of livingEnemies(view)) {
      if (canAttack(view, enemy)) {
        options.push({ type: 'attack', targetId: enemy.id });
      }
    }
    rngState = nextRngState(rngState);
    return options[rngState % options.length];
  };
}
