// Runs the tournament and writes replays for the web viewer.
// Usage: node tools/tournament.mjs [--games 100] [--seed 2026] [--bots bots]
// Games come in pairs: each maze is played twice with spawn points swapped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { C, rng, setupArena, mazeInfo, playRound } from '../engine/game.js';
import { loadBot } from './sandbox.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const GAMES = Number(opt('games', '100'));
const SEED = Number(opt('seed', '2026'));

const botDir = path.resolve(root, opt('bots', 'bots'));
const metas = fs
  .readdirSync(botDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(botDir, f), 'utf8')))
  .sort((a, b) => a.id.localeCompare(b.id));
const bots = Object.fromEntries(
  metas.map((m) => [m.id, loadBot(fs.readFileSync(path.join(botDir, `${m.id}.js`), 'utf8'), m.id)]),
);

// every pairing once, in a shuffled order, then repeat until we have enough mazes
const rand = rng(SEED);
const pairs = [];
for (let i = 0; i < metas.length; i++) for (let j = i + 1; j < metas.length; j++) pairs.push([metas[i].id, metas[j].id]);
for (let i = pairs.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
}

const outDir = path.join(root, 'web', 'data');
fs.rmSync(path.join(outDir, 'games'), { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, 'games'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'bots'), { recursive: true });

const games = [];
const t0 = Date.now();
for (let g = 0; g < GAMES; g++) {
  const slot = Math.floor(g / 2);
  const [p, q] = pairs[slot % pairs.length];
  const swap = g % 2 === 1;
  const seed = SEED * 1000 + slot;
  const arena = setupArena(seed, swap);
  const info = mazeInfo(arena);
  const ids = [p, q]; // tank 0 is always p; swap moves the spawns, not the colours
  const ctrls = ids.map((id, k) => bots[id].newRound(info, seed * 2 + k));
  const r = playRound(arena, ctrls, { recordEvery: 2 });
  const game = {
    id: g + 1,
    seed,
    swap,
    bots: ids,
    winner: r.winner === null ? null : ids[r.winner],
    reason: r.reason,
    ticks: r.ticks,
    shots: r.stats.map((s) => s.shots),
    errors: r.stats.map((s) => s.errors),
  };
  games.push(game);
  fs.writeFileSync(
    path.join(outDir, 'games', `${String(g + 1).padStart(3, '0')}.json`),
    JSON.stringify({ ...game, walls: arena.walls, frames: r.frames, events: r.events }),
  );
  console.log(
    `game ${String(g + 1).padStart(3)}: ${ids[0]} vs ${ids[1]} -> ${game.winner ?? 'draw'} (${r.reason}, ${(r.ticks / 60).toFixed(1)} s)`,
  );
}

// standings
const table = Object.fromEntries(metas.map((m) => [m.id, { id: m.id, played: 0, wins: 0, draws: 0, losses: 0, kills: 0, selfDestructs: 0 }]));
const models = {};
const vs = {};
for (const g of games) {
  const [a, b] = g.bots;
  for (const id of g.bots) table[id].played++;
  if (g.winner === null) {
    table[a].draws++;
    table[b].draws++;
  } else {
    const loser = g.winner === a ? b : a;
    table[g.winner].wins++;
    table[loser].losses++;
    if (g.reason === 'self-destruct') table[loser].selfDestructs++;
    else table[g.winner].kills++;
  }
  const ma = metas.find((m) => m.id === a).model;
  const mb = metas.find((m) => m.id === b).model;
  if (ma !== mb) {
    for (const [mid, id] of [[ma, a], [mb, b]]) {
      models[mid] ??= { model: mid, played: 0, wins: 0, draws: 0, losses: 0 };
      models[mid].played++;
      if (g.winner === null) models[mid].draws++;
      else if (g.winner === id) models[mid].wins++;
      else models[mid].losses++;
    }
  }
  for (const [x, y] of [[a, b], [b, a]]) {
    vs[x] ??= {};
    vs[x][y] ??= { w: 0, d: 0, l: 0 };
    if (g.winner === null) vs[x][y].d++;
    else if (g.winner === x) vs[x][y].w++;
    else vs[x][y].l++;
  }
}
const score = (r) => (r.played ? (r.wins + r.draws / 2) / r.played : 0);
const standings = Object.values(table)
  .map((r) => ({ ...r, score: Math.round(score(r) * 1000) / 1000 }))
  .sort((x, y) => y.score - x.score || y.wins - x.wins);
const modelStandings = Object.values(models)
  .map((r) => ({ ...r, score: Math.round(score(r) * 1000) / 1000 }))
  .sort((x, y) => y.score - x.score);

for (const m of metas) fs.copyFileSync(path.join(botDir, `${m.id}.js`), path.join(outDir, 'bots', `${m.id}.js`));
fs.writeFileSync(
  path.join(outDir, 'index.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      seed: SEED,
      constants: C,
      bots: metas.map(({ problems, ...m }) => m),
      games,
      standings,
      models: modelStandings,
      headToHead: vs,
    },
    null,
    1,
  ),
);
console.log(`\n${GAMES} games in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.table(standings.map((r) => ({ bot: r.id, W: r.wins, D: r.draws, L: r.losses, score: r.score })));
console.table(modelStandings.map((r) => ({ model: r.model, W: r.wins, D: r.draws, L: r.losses, score: r.score })));
