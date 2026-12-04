// Usage: node tools/try.mjs [--rounds 5] <bot.js> <bot.js> [more bots...]
// Plays quick free-for-all rounds between bot files and prints placements.
import fs from 'node:fs';
import path from 'node:path';
import { setupArena, mazeInfo, playRound } from '../engine/game.js';
import { loadBot } from './sandbox.mjs';

const args = process.argv.slice(2);
let rounds = 5;
const ri = args.indexOf('--rounds');
if (ri >= 0) {
  rounds = Number(args[ri + 1]);
  args.splice(ri, 2);
}
if (args.length < 2) {
  console.error('need at least two bot files');
  process.exit(1);
}
const bots = args.map((f) => loadBot(fs.readFileSync(f, 'utf8'), path.basename(f, '.js')));
const tally = Object.fromEntries(bots.map((b, i) => [`${i}:${b.name}`, { points: 0, wins: 0, kills: 0, selfKills: 0, errors: 0 }]));
for (let r = 0; r < rounds; r++) {
  const seed = 1000 + r;
  const arena = setupArena(seed, bots.length);
  const info = mazeInfo(arena);
  const res = playRound(arena, bots.map((b, k) => b.newRound(info, seed * 16 + k)), { recordEvery: 100000 });
  res.tanks.forEach((t, i) => {
    const row = tally[`${i}:${bots[i].name}`];
    row.points += bots.length - t.place;
    if (t.place === 1) row.wins++;
    row.kills += t.kills;
    if (t.selfKill) row.selfKills++;
    row.errors += t.errors;
  });
  console.log(`round ${r + 1}: ${res.reason} after ${(res.ticks / 60).toFixed(1)} s`);
}
console.table(tally);
