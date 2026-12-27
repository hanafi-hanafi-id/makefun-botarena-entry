#!/usr/bin/env node
// CLI: run one deterministic match and print a single JSON object.
//
//   node src/cli.mjs --seed 42 --bot-a chaser --bot-b kiter --max-ticks 100
//
// Bots start in opposite corners of an 8x8 arena. Invalid arguments exit
// non-zero with usage on stderr.

import { runMatch } from './arena.mjs';
import { chaserBot, kiterBot, randomBot } from './bots.mjs';

const USAGE =
  'Usage: node src/cli.mjs --seed <int> --bot-a <chaser|kiter|random> ' +
  '--bot-b <chaser|kiter|random> --max-ticks <int>';

const BOT_NAMES = ['chaser', 'kiter', 'random'];

function fail(message) {
  console.error(`Error: ${message}`);
  console.error(USAGE);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { seed: 42, botA: 'chaser', botB: 'kiter', maxTicks: 100 };
  const flags = {
    '--seed': 'seed',
    '--bot-a': 'botA',
    '--bot-b': 'botB',
    '--max-ticks': 'maxTicks',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const key = flags[flag];
    if (!key) fail(`unknown argument: ${flag}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      fail(`missing value for ${flag}`);
    }
    i += 1;
    if (key === 'seed' || key === 'maxTicks') {
      if (!/^-?\d+$/.test(value)) fail(`${flag} must be an integer`);
      options[key] = Number(value);
    } else {
      if (!BOT_NAMES.includes(value)) {
        fail(`${flag} must be one of: ${BOT_NAMES.join(', ')}`);
      }
      options[key] = value;
    }
  }
  if (options.maxTicks < 0) fail('--max-ticks must be at least 0');
  return options;
}

function makeBot(name, seed) {
  if (name === 'chaser') return chaserBot;
  if (name === 'kiter') return kiterBot;
  return randomBot(seed);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const width = 8;
  const height = 8;
  const config = {
    seed: options.seed,
    width,
    height,
    maxTicks: options.maxTicks,
    bots: [
      { id: 'A', x: 0, y: 0, hp: 20, energy: 5 },
      { id: 'B', x: width - 1, y: height - 1, hp: 20, energy: 5 },
    ],
  };
  // Give each random bot its own derived seed so bot-a and bot-b differ.
  const botA = makeBot(options.botA, options.seed);
  const botB = makeBot(options.botB, options.seed + 1);
  const { finalState, result } = runMatch(config, botA, botB);

  console.log(
    JSON.stringify({
      seed: options.seed,
      botA: options.botA,
      botB: options.botB,
      winner: result.winner,
      ticks: result.ticks,
      finalBots: finalState.bots,
    }),
  );
}

main();
