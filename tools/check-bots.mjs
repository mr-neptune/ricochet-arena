// Flags generated bots that reach for anything outside the game API.
// Usage: node tools/check-bots.mjs [dir=bots]
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] || 'bots';
const risky = /\b(require|import|process|globalThis|Function|constructor|eval|fetch|XMLHttpRequest|WebSocket|setTimeout|setInterval|Atomics|SharedArrayBuffer|WebAssembly)\b/g;
let flagged = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  const hits = [...new Set(src.match(risky) || [])];
  if (hits.length) {
    flagged++;
    console.log(`${f}: ${hits.join(', ')}`);
  }
}
console.log(flagged ? `${flagged} file(s) need a manual look` : 'no risky identifiers found');
