// Usage: node tools/try.mjs <botA.js> <botB.js> [rounds=20]
// Plays rounds between two bot files (both sides of each maze) and prints a summary.
import fs from 'node:fs';
import path from 'node:path';
import { setupArena, mazeInfo, playRound } from '../engine/game.js';
import { loadBot } from './sandbox.mjs';

const [fa, fb, n = '20'] = process.argv.slice(2);
const bots = [fa, fb].map((f) => loadBot(fs.readFileSync(f, 'utf8'), path.basename(f, '.js')));
const tally = { [bots[0].name + ' (A)']: 0, [bots[1].name + ' (B)']: 0, draw: 0 };
const reasons = {};
const errors = [];
for (let i = 0; i < Number(n); i++) {
  const seed = 1000 + Math.floor(i / 2);
  const swap = i % 2 === 1;
  const arena = setupArena(seed, swap);
  const info = mazeInfo(arena);
  const ctrls = bots.map((b, k) => b.newRound(info, seed * 2 + k));
  const r = playRound(arena, ctrls, { recordEvery: 1000 });
  const key = r.winner === null ? 'draw' : Object.keys(tally)[r.winner];
  tally[key]++;
  reasons[r.reason] = (reasons[r.reason] || 0) + 1;
  for (const e of r.events) if (e.type === 'error') errors.push(`round ${i} ${bots[e.tank].name}: ${e.message}`);
  for (const c of ctrls) if (c.setupError) errors.push(`round ${i}: makeBot threw: ${c.setupError.message}`);
}
console.log(JSON.stringify({ tally, reasons }, null, 1));
if (errors.length) console.log('errors (first 10):\n' + errors.slice(0, 10).join('\n'));
