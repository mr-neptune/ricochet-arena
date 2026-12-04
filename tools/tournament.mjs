// Runs the free-for-all tournament and writes replays for the web viewer.
// Usage: node tools/tournament.mjs [--rounds 100] [--seed 2026] [--bots bots] [--tanks 9] [--workers 5]
// Each round puts up to `tanks` bots in one maze; if there are more bots than
// seats, the bots with the fewest rounds so far get the seats.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { C, rng, setupArena, mazeInfo, playRound } from '../engine/game.js';
import { loadBot } from './sandbox.mjs';

const RECORD_EVERY = 3; // frames are compact already (see playRound)

// ---------- worker: plays rounds it is handed ----------
if (!isMainThread) {
  const { botDir, outDir } = workerData;
  const cache = {};
  const bot = (id) => (cache[id] ??= loadBot(fs.readFileSync(path.join(botDir, `${id}.js`), 'utf8'), id));
  parentPort.on('message', (job) => {
    if (!job) return process.exit(0);
    const arena = setupArena(job.seed, job.bots.length);
    const info = mazeInfo(arena);
    const ctrls = job.bots.map((id, k) => bot(id).newRound(info, job.seed * 16 + k));
    const r = playRound(arena, ctrls, { recordEvery: RECORD_EVERY });
    const summary = {
      id: job.id,
      seed: job.seed,
      bots: job.bots,
      ticks: r.ticks,
      reason: r.reason,
      tanks: r.tanks,
    };
    // replays are gzipped; the viewer inflates them with DecompressionStream
    fs.writeFileSync(
      path.join(outDir, 'games', `${String(job.id).padStart(3, '0')}.json.gz`),
      zlib.gzipSync(JSON.stringify({ ...summary, walls: arena.walls, frames: r.frames, events: r.events.filter((e) => e.type !== 'error') }), { level: 9 }),
    );
    parentPort.postMessage(summary);
  });
} else {
  await main();
}

async function main() {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : dflt;
  };
  const ROUNDS = Number(opt('rounds', '100'));
  const SEED = Number(opt('seed', '2026'));
  const TANKS = Number(opt('tanks', '9'));
  const WORKERS = Number(opt('workers', String(Math.max(1, os.cpus().length - 1))));
  const botDir = path.resolve(root, opt('bots', 'bots'));
  const outDir = path.join(root, 'web', 'data');

  const metas = fs
    .readdirSync(botDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(botDir, f), 'utf8')))
    .sort((a, b) => a.id.localeCompare(b.id));
  const seats = Math.min(TANKS, metas.length);

  // schedule: fewest appearances first, random tie-break, random seat order
  const rand = rng(SEED);
  const count = Object.fromEntries(metas.map((m) => [m.id, 0]));
  const jobs = [];
  for (let g = 0; g < ROUNDS; g++) {
    const pick = metas
      .map((m) => ({ id: m.id, k: count[m.id] + rand() * 0.5 }))
      .sort((a, b) => a.k - b.k)
      .slice(0, seats)
      .map((x) => x.id);
    for (let i = pick.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pick[i], pick[j]] = [pick[j], pick[i]];
    }
    pick.forEach((id) => count[id]++);
    jobs.push({ id: g + 1, seed: SEED * 1000 + g, bots: pick });
  }

  fs.rmSync(path.join(outDir, 'games'), { recursive: true, force: true });
  fs.rmSync(path.join(outDir, 'bots'), { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'games'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'bots'), { recursive: true });

  const t0 = Date.now();
  const results = [];
  await new Promise((resolve) => {
    let next = 0;
    let running = 0;
    const startWorker = () => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { botDir, outDir } });
      running++;
      const feed = () => {
        if (next < jobs.length) w.postMessage(jobs[next++]);
        else w.postMessage(null);
      };
      w.on('message', (summary) => {
        results.push(summary);
        const winners = summary.bots.filter((_, i) => summary.tanks[i].place === 1);
        console.log(
          `round ${String(summary.id).padStart(3)} (${results.length}/${jobs.length}): ${summary.reason}, ${(summary.ticks / 60).toFixed(1)} s, ` +
            `winner${winners.length > 1 ? 's' : ''}: ${winners.join(', ') || 'none'}`,
        );
        feed();
      });
      w.on('exit', () => {
        if (--running === 0) resolve();
      });
      w.on('error', (e) => console.error('worker error', e));
      feed();
    };
    for (let i = 0; i < Math.min(WORKERS, jobs.length); i++) startWorker();
  });
  results.sort((a, b) => a.id - b.id);

  // standings
  const table = Object.fromEntries(
    metas.map((m) => [m.id, { id: m.id, model: m.model, rounds: 0, points: 0, wins: 0, soleWins: 0, kills: 0, deaths: 0, selfKills: 0, survivalTicks: 0, pickups: 0, specials: 0, killsBy: {} }]),
  );
  for (const g of results) {
    const n = g.bots.length;
    g.bots.forEach((id, i) => {
      const t = g.tanks[i];
      const row = table[id];
      row.rounds++;
      row.points += n - t.place; // 1st of 9 earns 8, last earns 0
      if (t.place === 1) {
        row.wins++;
        if (g.reason === 'last tank standing') row.soleWins++;
      }
      row.kills += t.kills;
      if (t.diedAt !== null) row.deaths++;
      if (t.selfKill) row.selfKills++;
      row.survivalTicks += t.diedAt ?? g.ticks;
      row.pickups += t.pickups;
      row.specials += t.specials;
      if (t.killedBy !== null && t.killedBy !== i) {
        const k = table[g.bots[t.killedBy]].killsBy;
        k[t.cause] = (k[t.cause] || 0) + 1;
      }
    });
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  const standings = Object.values(table)
    .map((r) => ({
      ...r,
      avgPoints: r2(r.points / Math.max(1, r.rounds)),
      avgKills: r2(r.kills / Math.max(1, r.rounds)),
      avgSurvival: r2(r.survivalTicks / Math.max(1, r.rounds) / C.TICKS_PER_SECOND),
    }))
    .sort((a, b) => b.avgPoints - a.avgPoints || b.kills - a.kills);
  const models = {};
  for (const r of standings) {
    const m = (models[r.model] ??= { model: r.model, bots: 0, rounds: 0, points: 0, wins: 0, soleWins: 0, kills: 0, selfKills: 0, pickups: 0, specials: 0, killsBy: {} });
    m.bots++;
    for (const k of ['rounds', 'points', 'wins', 'soleWins', 'kills', 'selfKills', 'pickups', 'specials']) m[k] += r[k];
    for (const [k, v] of Object.entries(r.killsBy)) m.killsBy[k] = (m.killsBy[k] || 0) + v;
  }
  const modelStandings = Object.values(models)
    .map((m) => ({ ...m, avgPoints: r2(m.points / Math.max(1, m.rounds)), avgKills: r2(m.kills / Math.max(1, m.rounds)) }))
    .sort((a, b) => b.avgPoints - a.avgPoints);
  // how tanks died, including self-kills
  const causes = {};
  for (const g of results) for (const t of g.tanks) if (t.cause) {
    const key = t.selfKill ? `${t.cause} (own)` : t.cause;
    causes[key] = (causes[key] || 0) + 1;
  }
  // who killed whom
  const killMatrix = {};
  for (const g of results) {
    g.tanks.forEach((t, i) => {
      if (t.killedBy === null || t.killedBy === i) return;
      const killer = g.bots[t.killedBy];
      killMatrix[killer] ??= {};
      killMatrix[killer][g.bots[i]] = (killMatrix[killer][g.bots[i]] || 0) + 1;
    });
  }

  for (const m of metas) fs.copyFileSync(path.join(botDir, `${m.id}.js`), path.join(outDir, 'bots', `${m.id}.js`));
  fs.writeFileSync(
    path.join(outDir, 'index.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        seed: SEED,
        recordEvery: RECORD_EVERY,
        constants: C,
        bots: metas.map(({ problems, ...m }) => m),
        games: results,
        standings,
        models: modelStandings,
        kills: killMatrix,
        causes,
      },
      null,
      1,
    ),
  );
  console.log(`\n${ROUNDS} rounds in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.table(standings.map((r) => ({ bot: r.id, rounds: r.rounds, avgPts: r.avgPoints, wins: r.wins, sole: r.soleWins, kills: r.kills, self: r.selfKills })));
  console.table(modelStandings.map((r) => ({ model: r.model, avgPts: r.avgPoints, wins: r.wins, kills: r.kills, self: r.selfKills })));
}
