// Asks each Claude model to write bots for the tournament.
// Usage: node tools/generate.mjs [--models a,b,c] [--count 3]
// Requires the `claude` CLI, signed in. Each model writes `count` bots in
// sequence; later bots are told what the earlier ones did so they differ.
// Bots that crash in a smoke test get exactly one repair attempt.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setupArena, mazeInfo, playRound } from '../engine/game.js';
import { loadBot } from './sandbox.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const MODELS = opt('models', 'claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5,claude-fable-5-2').split(',');
const COUNT = Number(opt('count', '3'));
const API = fs.readFileSync(path.join(root, 'BOT_API.md'), 'utf8');

const SYSTEM =
  'You are entering a programming tournament. Write the strongest bot you can. ' +
  'Reply with exactly three parts: a line "NAME: <short bot name, 1-3 words>", ' +
  'a line "STRATEGY: <one or two sentences>", then one ```js code block with the complete bot. ' +
  'No other text.';

function ask(model, prompt) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      'claude',
      ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--setting-sources', '',
       '--no-session-persistence', '--system-prompt', SYSTEM],
      { cwd: '/tmp', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => p.kill('SIGTERM'), 20 * 60 * 1000);
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`claude exited ${code}: ${err.slice(-500)} ${out.slice(-500)}`));
      else resolve(out);
    });
    p.stdin.end(prompt);
  });
}

function parse(reply) {
  const name = (reply.match(/^NAME:\s*(.+)$/m) || [])[1]?.trim();
  const strategy = (reply.match(/^STRATEGY:\s*(.+)$/m) || [])[1]?.trim();
  const code = (reply.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/) || [])[1];
  if (!code) throw new Error('no code block in reply');
  return { name: name || 'Unnamed', strategy: strategy || '', code };
}

// a few free-for-all rounds against sparring bots (turrets and weapon grabbers) to catch crashes and
// slow code, not to score
function smokeTest(code, label) {
  const problems = [];
  let bot;
  try {
    bot = loadBot(code, label);
  } catch (e) {
    return [`code does not compile: ${e.message}`];
  }
  const turret = loadBot(fs.readFileSync(path.join(root, 'sparring/turret.js'), 'utf8'), 'turret');
  const grabber = loadBot(fs.readFileSync(path.join(root, 'sparring/grabber.js'), 'utf8'), 'grabber');
  let ms = 0;
  let calls = 0;
  for (let i = 0; i < 3; i++) {
    const arena = setupArena(9000 + i, 9);
    const info = mazeInfo(arena);
    let ctrls;
    try {
      ctrls = [bot.newRound(info, i), ...Array.from({ length: 8 }, (_, k) => (k % 2 ? turret : grabber).newRound(info, 100 + k))];
    } catch (e) {
      problems.push(`top-level code threw: ${e.message}`);
      break;
    }
    if (ctrls[0].setupError) problems.push(`makeBot(info) threw: ${ctrls[0].setupError.message}`);
    const inner = ctrls[0];
    ctrls[0] = {
      act(obs) {
        const t0 = performance.now();
        try {
          return inner.act(obs);
        } finally {
          ms += performance.now() - t0;
          calls++;
        }
      },
    };
    const r = playRound(arena, ctrls, { recordEvery: 100000 });
    for (const e of r.events) if (e.type === 'error' && e.tank === 0) problems.push(`tick ${e.tick}: ${e.message}`);
    if (r.tanks[0].errors > 0) problems.push(`${r.tanks[0].errors} tick calls threw or timed out in round ${i}`);
  }
  const avg = calls ? ms / calls : 0;
  if (avg > 4) problems.push(`tick took ${avg.toFixed(1)} ms on average; it must average under 2 ms`);
  return [...new Set(problems)].slice(0, 8);
}

const short = (m) => m.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, '-$1.$2');

async function runModel(model) {
  const made = [];
  for (let k = 1; k <= COUNT; k++) {
    const id = `${short(model)}-${k}`;
    let prompt =
      `${API}\n\n---\n\nWrite bot ${k} of ${COUNT} that you will enter. ` +
      'Give it a clear play style, anywhere from cautious survivor to aggressive hunter, and decide how it uses the weapon boxes.';
    if (made.length) {
      prompt +=
        ' Your earlier entries were:\n' +
        made.map((b) => `- ${b.name}: ${b.strategy}`).join('\n') +
        '\nThis one must use a clearly different strategy.';
    }
    console.log(`[${id}] asking ${model}`);
    const t0 = Date.now();
    let bot = parse(await ask(model, prompt));
    let problems = smokeTest(bot.code, id);
    let repaired = false;
    if (problems.length) {
      console.log(`[${id}] smoke test failed, one repair attempt:\n  ${problems.join('\n  ')}`);
      const fix =
        `${prompt}\n\nYou wrote this bot:\n\n\`\`\`js\n${bot.code}\n\`\`\`\n\n` +
        `A smoke test reported:\n${problems.map((p) => `- ${p}`).join('\n')}\n\n` +
        'Fix it and reply in the same format.';
      bot = parse(await ask(model, fix));
      problems = smokeTest(bot.code, id);
      repaired = true;
    }
    const meta = { id, model, name: bot.name, strategy: bot.strategy, repaired, problems, seconds: Math.round((Date.now() - t0) / 1000) };
    fs.writeFileSync(path.join(root, 'bots', `${id}.js`), `// ${bot.name} by ${model}\n// ${bot.strategy}\n${bot.code}`);
    fs.writeFileSync(path.join(root, 'bots', `${id}.json`), JSON.stringify(meta, null, 2) + '\n');
    console.log(`[${id}] done: ${bot.name}${problems.length ? ` (still has problems: ${problems[0]})` : ''}`);
    made.push(bot);
  }
}

const results = await Promise.allSettled(MODELS.map(runModel));
results.forEach((r, i) => r.status === 'rejected' && console.error(`${MODELS[i]} failed: ${r.reason.message}`));
