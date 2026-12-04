// Loads a bot file into its own V8 context and wraps it as a controller.
// node:vm is isolation for bugs and runaway loops, not a security boundary:
// review generated bots before running them (tools/check-bots.mjs does a scan).
import vm from 'node:vm';
import { C, WEAPONS } from '../engine/game.js';

const SEED_SRC = `
(function (seed) {
  let a = seed >>> 0;
  Math.random = function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})(__seed);
`;

const TICK_TIMEOUT_MS = 20;
const SETUP_TIMEOUT_MS = 1000;

export function loadBot(code, name) {
  const source = new vm.Script(code, { filename: `${name}.js` });
  const seedScript = new vm.Script(SEED_SRC);
  const makeScript = new vm.Script('__bot = makeBot(__info);');
  const tickScript = new vm.Script('__bot.tick(__obs);');

  return {
    name,
    // fresh context per round so no state leaks between rounds
    newRound(info, seed) {
      const ctx = vm.createContext({ console: { log() {}, warn() {}, error() {} } });
      ctx.__seed = seed;
      seedScript.runInContext(ctx);
      source.runInContext(ctx, { timeout: SETUP_TIMEOUT_MS });
      ctx.__info = structuredClone({ constants: { ...C }, weapons: [...WEAPONS], maze: info });
      let setupError = null;
      try {
        makeScript.runInContext(ctx, { timeout: SETUP_TIMEOUT_MS });
      } catch (err) {
        setupError = err;
      }
      return {
        setupError,
        act(obs) {
          if (setupError) throw new Error(`makeBot failed: ${setupError.message}`);
          ctx.__obs = obs;
          const out = tickScript.runInContext(ctx, { timeout: TICK_TIMEOUT_MS });
          // copy primitives out of the sandbox realm
          return out && typeof out === 'object' ? { move: out.move, turn: out.turn, fire: out.fire, special: out.special } : {};
        },
      };
    },
  };
}
