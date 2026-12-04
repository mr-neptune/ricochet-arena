// Pocket Sniper by claude-sonnet-5-5
// Samples many ricochet angles to find shots likely to catch a moving or stationary enemy, and stalks through the maze only when no shot is available. A time-budgeted beam search over about one second dodges real shells, avoids likely barrel lines and rejects shots that would trap the bot.
function makeBot(info) {
  const M = Math, cos = M.cos, sin = M.sin, atan2 = M.atan2, sqrt = M.sqrt, abs = M.abs;
  const min = M.min, max = M.max, floor = M.floor, ceil = M.ceil, round = M.round, exp = M.exp, random = M.random, PI = M.PI;
  const now = Date.now;
  const C = info.constants, R = C.TANK_R, SR = C.SHELL_R, W = info.maze.width, Ht = info.maze.height;
  const TR = C.TURN_RATE, FWD = C.TANK_SPEED, REV = C.TANK_REVERSE, SPD = C.SHELL_SPEED, GRACE = C.SELF_GRACE;
  const COLS = C.COLS, ROWS = C.ROWS, CELL = C.CELL, cells = info.maze.cells;
  const HIT = R + SR, H = 60, SEG = 6, SW = W * 2, SH = Ht * 2, TW = W + 1;
  const shellMap = new Uint8Array(SW * SH), tankMap = new Uint8Array(TW * (Ht + 1));
  for (const w of info.maze.walls) {
    for (let j = max(0, floor((w.y - SR) * 2)); j < min(SH, ceil((w.y + w.h + SR) * 2)); j++)
      for (let i = max(0, floor((w.x - SR) * 2)); i < min(SW, ceil((w.x + w.w + SR) * 2)); i++)
        shellMap[j * SW + i] = 1;
    for (let y = max(0, floor(w.y - R)); y <= min(Ht, ceil(w.y + w.h + R)); y++)
      for (let x = max(0, floor(w.x - R)); x <= min(W, ceil(w.x + w.w + R)); x++) {
        const dx = x - max(w.x, min(x, w.x + w.w)), dy = y - max(w.y, min(y, w.y + w.h));
        if (dx * dx + dy * dy < R * R - 0.5) tankMap[y * TW + x] = 1;
      }
  }
  const solid = (x, y) => x < 0 || y < 0 || x >= W || y >= Ht || shellMap[((y * 2) | 0) * SW + ((x * 2) | 0)] === 1;
  const blocked = (x, y) => x < 0 || y < 0 || x > W || y > Ht || tankMap[((y + 0.5) | 0) * TW + ((x + 0.5) | 0)] === 1;
  const wrap = a => atan2(sin(a), cos(a));

  let px = 0, py = 0, pa = 0;
  function drive(move, turn) {
    pa += turn * TR;
    if (move === 0) return;
    const sp = move > 0 ? move * FWD : move * REV;
    const nx = px + cos(pa) * sp, ny = py + sin(pa) * sp;
    if (!blocked(nx, ny)) { px = nx; py = ny; }
    else if (!blocked(nx, py)) px = nx;
    else if (!blocked(px, ny)) py = ny;
  }

  // Hazards bucketed by tick, keeping only points the tank could reach.
  const RC = 220, SC = 96;
  const real = new Float32Array(H * RC), rn = new Int32Array(H), saved = new Int32Array(H);
  const soft = new Float32Array(H * SC), sn = new Int32Array(H);

  function addTrace(me, x, y, vx, vy, ttl, grace, weight) {
    const end = min(H, ttl);
    for (let t = 0; t < end; t++) {
      const reach = 24 + FWD * (t + 1);
      for (let h = 0; h < 2; h++) {
        const nx = x + vx * 0.5;
        if (solid(nx, y)) vx = -vx; else x = nx;
        const ny = y + vy * 0.5;
        if (solid(x, ny)) vy = -vy; else y = ny;
        if (t < grace) continue;
        const dx = x - me.x, dy = y - me.y;
        if (dx * dx + dy * dy > reach * reach) continue;
        if (weight === 0) {
          const n = rn[t];
          if (n + 2 <= RC) { real[t * RC + n] = x; real[t * RC + n + 1] = y; rn[t] = n + 2; }
        } else if (h === 1) {
          const n = sn[t];
          if (n + 3 <= SC) { soft[t * SC + n] = x; soft[t * SC + n + 1] = y; soft[t * SC + n + 2] = weight * (1 - t / 70); sn[t] = n + 3; }
        }
      }
    }
  }

  const AM = new Float64Array(10), AT = new Float64Array(10);
  let k0 = 0;
  for (const m of [0, 1, -1]) for (const t of [0, 1, -1]) { AM[k0] = m; AT[k0] = t; k0++; }

  const BW = 24, KIDS = BW * 9;
  const makeSet = n => ({ x: new Float64Array(n), y: new Float64Array(n), a: new Float64Array(n), c: new Float64Array(n), f: new Int32Array(n) });
  const beam = makeSet(BW), kid = makeSet(KIDS);
  const used = new Uint8Array(KIDS), seenKey = new Int32Array(2048), seenStamp = new Int32Array(2048), seenAt = new Int32Array(2048);
  let stamp = 0;
  let foes = [];

  // Anytime beam search; past the deadline it narrows to a few nodes.
  function search(me, forced, width, deadline) {
    beam.x[0] = me.x; beam.y[0] = me.y; beam.a[0] = me.angle; beam.c[0] = 0; beam.f[0] = -1;
    let size = 1, partialT = -1, partial = forced ? 9 : 0;
    for (let d = 0; d < H / SEG; d++) {
      const t0 = d * SEG;
      if (now() >= deadline) width = 4;
      let count = 0;
      stamp++;
      const lo = d === 0 && forced ? 9 : 0, hi = d === 0 && forced ? 10 : 9;
      for (let b = 0; b < size; b++) {
        for (let act = lo; act < hi; act++) {
          px = beam.x[b]; py = beam.y[b]; pa = beam.a[b];
          let cost = beam.c[b], alive = true;
          const first = d === 0 ? act : beam.f[b], move = AM[act], turn = AT[act];
          for (let k = 0; k < SEG && alive; k++) {
            const t = t0 + k;
            drive(move, turn);
            for (let i = t * RC, e = i + rn[t]; i < e; i += 2) {
              const dx = real[i] - px, dy = real[i + 1] - py, q = dx * dx + dy * dy;
              if (q < 361) {
                if (q < (HIT + 0.8) * (HIT + 0.8)) {
                  alive = false;
                  if (t > partialT) { partialT = t; partial = first; }
                  break;
                }
                cost += 0.08 * (1 - t / 70);
              }
            }
            for (let i = t * SC, e = i + sn[t]; i < e; i += 3) {
              const dx = soft[i] - px, dy = soft[i + 1] - py;
              if (dx * dx + dy * dy < 256) cost += soft[i + 2];
            }
          }
          if (!alive) continue;
          for (let i = 0; i < foes.length; i++) {
            const dx = foes[i].x - px, dy = foes[i].y - py, q = dx * dx + dy * dy;
            if (q < 8100) cost += (90 - sqrt(q)) * 0.006;
          }
          if (move !== 0) cost += 0.02;
          const key = ((px / 5) | 0) + 200 * (((py / 5) | 0) + 140 * ((wrap(pa) * 4 + 20) | 0));
          const slot = key & 2047;
          let at = count;
          if (seenStamp[slot] === stamp && seenKey[slot] === key) {
            at = seenAt[slot];
            if (kid.c[at] <= cost) continue;
          } else {
            seenStamp[slot] = stamp; seenKey[slot] = key; seenAt[slot] = count; count++;
          }
          kid.x[at] = px; kid.y[at] = py; kid.a[at] = pa; kid.c[at] = cost; kid.f[at] = first;
        }
      }
      if (count === 0) return { depth: max(0, partialT), cost: 1e6, first: partial };
      size = min(width, count);
      used.fill(0);
      for (let b = 0; b < size; b++) {
        let best = -1;
        for (let i = 0; i < count; i++) if (!used[i] && (best < 0 || kid.c[i] < kid.c[best])) best = i;
        used[best] = 1;
        beam.x[b] = kid.x[best]; beam.y[b] = kid.y[best]; beam.a[b] = kid.a[best]; beam.c[b] = kid.c[best]; beam.f[b] = kid.f[best];
      }
    }
    return { depth: H, cost: beam.c[0], first: beam.f[0] };
  }

  const AIM_T = 105;
  const pred = new Float32Array(8 * AIM_T * 2), ex = new Float64Array(8), ey = new Float64Array(8);
  let ne = 0;
  const last = {};
  function predict(list) {
    ne = min(8, list.length);
    for (let i = 0; i < ne; i++) {
      const e = list[i], prev = last[e.id];
      let vx = prev ? e.x - prev.x : 0, vy = prev ? e.y - prev.y : 0;
      if (vx * vx + vy * vy > 9) vx = vy = 0;
      let x = e.x, y = e.y;
      ex[i] = x; ey[i] = y;
      for (let t = 0; t < AIM_T; t++) {
        if (t < 28) {
          if (!blocked(x + vx, y)) x += vx;
          if (!blocked(x, y + vy)) y += vy;
        }
        pred[(i * AIM_T + t) * 2] = x; pred[(i * AIM_T + t) * 2 + 1] = y;
      }
      last[e.id] = { x: e.x, y: e.y };
    }
  }

  // Value of a shell fired from (sx,sy) at angle ang, `delay` ticks from now.
  function shot(sx, sy, ang, delay) {
    let vx = cos(ang) * SPD, vy = sin(ang) * SPD;
    let x = sx + cos(ang) * (HIT + 1), y = sy + sin(ang) * (HIT + 1);
    if (solid(x, y)) { x = sx; y = sy; }
    let moving = 0, still = 0;
    for (let t = 0; t < AIM_T; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx * 0.5;
        if (solid(nx, y)) vx = -vx; else x = nx;
        const ny = y + vy * 0.5;
        if (solid(x, ny)) vy = -vy; else y = ny;
      }
      if (t >= GRACE && (x - sx) * (x - sx) + (y - sy) * (y - sy) < 225) break;
      const et = min(AIM_T - 1, t + delay);
      const f = 1 - t / (AIM_T + 15);
      for (let i = 0; i < ne; i++) {
        if (moving === 0) {
          const j = (i * AIM_T + et) * 2, dx = pred[j] - x, dy = pred[j + 1] - y;
          if (dx * dx + dy * dy < 144) moving = f * f;
        }
        if (still === 0) {
          const dx = ex[i] - x, dy = ey[i] - y;
          if (dx * dx + dy * dy < 144) still = f * f;
        }
      }
      if (moving > 0 && still > 0) break;
    }
    return moving * 0.6 + still * 0.4;
  }

  const DIRS = [["n", 0, -1], ["e", 1, 0], ["s", 0, 1], ["w", -1, 0]];
  const dist = new Int16Array(COLS * ROWS), queue = new Int16Array(COLS * ROWS);
  const cellOf = p => max(0, min(ROWS - 1, floor(p.y / CELL))) * COLS + max(0, min(COLS - 1, floor(p.x / CELL)));
  function route(me, goal) {
    const s = cellOf(me), g = cellOf(goal);
    dist.fill(-1);
    dist[g] = 0; queue[0] = g;
    let tail = 1;
    for (let i = 0; i < tail; i++) {
      const c = queue[i], x = c % COLS, y = (c / COLS) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = x + DIRS[k][1], ny = y + DIRS[k][2];
        if (cells[y][x][DIRS[k][0]] || nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        const n = ny * COLS + nx;
        if (dist[n] >= 0) continue;
        dist[n] = dist[c] + 1;
        queue[tail++] = n;
      }
    }
    const sx = s % COLS, sy = (s / COLS) | 0;
    for (let k = 0; k < 4; k++) {
      const nx = sx + DIRS[k][1], ny = sy + DIRS[k][2];
      if (cells[sy][sx][DIRS[k][0]] || nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (dist[ny * COLS + nx] === dist[s] - 1) return { len: dist[s], x: (nx + 0.5) * CELL, y: (ny + 0.5) * CELL };
    }
    return { len: dist[s], x: goal.x, y: goal.y };
  }

  let aim = null, dry = 0;

  return {
    tick(obs) {
      const start = now();
      const me = obs.self;
      predict(obs.enemies);

      rn.fill(0); sn.fill(0);
      for (const s of obs.shells) {
        const dx = s.x - me.x, dy = s.y - me.y;
        if (dx * dx + dy * dy > 96100) continue;
        addTrace(me, s.x, s.y, s.vx, s.vy, s.ttl, s.mine ? max(0, GRACE - s.age) : 0, 0);
      }
      const near = obs.enemies.slice().sort((a, b) =>
        (a.x - me.x) * (a.x - me.x) + (a.y - me.y) * (a.y - me.y) - (b.x - me.x) * (b.x - me.x) - (b.y - me.y) * (b.y - me.y));
      foes = [];
      for (const e of near) {
        const dx = e.x - me.x, dy = e.y - me.y, q = dx * dx + dy * dy;
        if (q > 67600) break;
        if (q < 40000) foes.push(e);
        for (let k = -1; k <= 1; k++) {
          const a = e.angle + k * 0.13, c = cos(a), s = sin(a);
          let x = e.x + c * (HIT + 1), y = e.y + s * (HIT + 1);
          if (solid(x, y)) { x = e.x; y = e.y; }
          addTrace(me, x, y, c * SPD, s * SPD, H, 0, k ? 0.25 : 0.7);
        }
      }

      const cands = [me.angle];
      if (aim !== null) cands.push(aim);
      for (let i = 0; i < min(3, near.length); i++) cands.push(atan2(near[i].y - me.y, near[i].x - me.x));
      for (let i = 0; i < 18; i++) cands.push(me.angle + (random() * 2 - 1) * (i < 12 ? 1.4 : PI));
      let best = 0.12;
      aim = null;
      for (let i = 0; i < cands.length; i++) {
        if (i > 4 && now() - start >= 3) break;
        const a = cands[i];
        const delay = ceil(abs(wrap(a - me.angle)) / TR);
        const v = shot(me.x, me.y, a, delay) * exp(-delay / 45);
        if (v > best) { best = v; aim = wrap(a); }
      }
      dry = aim === null ? dry + 1 : 0;

      let move = 0, turn = 0;
      if (aim !== null) {
        turn = max(-1, min(1, wrap(aim - me.angle) / TR));
      } else if (near.length) {
        const target = near[0];
        const path = route(me, target);
        const keep = near.length <= 2 || dry > 240 ? 1 : 3;
        const go = path.len > keep && dry > 20;
        const goal = go ? path : target;
        const diff = wrap(atan2(goal.y - me.y, goal.x - me.x) - me.angle);
        turn = max(-1, min(1, diff / TR));
        if (go && abs(diff) < 0.5) move = 1;
      }

      AM[9] = move; AT[9] = turn;
      let chosen = 9;
      let plan = search(me, true, 16, start + 6);
      if (plan.depth < H || plan.cost > 0.8) {
        const free = search(me, false, BW, start + 7);
        if (free.depth > plan.depth || (free.depth === plan.depth && free.cost + 0.4 < plan.cost)) {
          chosen = free.first;
          plan = free;
        }
      }
      move = AM[chosen]; turn = AT[chosen];

      let fire = false;
      if (me.cooldown <= 0 && me.shellsLive < C.MAX_SHELLS && now() - start < 9) {
        px = me.x; py = me.y; pa = me.angle;
        drive(move, turn);
        const x0 = px, y0 = py, a0 = pa;
        const need = me.shellsLive >= 4 ? 0.45 : me.shellsLive === 3 ? 0.28 : 0.16;
        if (shot(x0, y0, a0, 1) > need) {
          const c = cos(a0), s = sin(a0);
          let x = x0 + c * (HIT + 1), y = y0 + s * (HIT + 1);
          if (solid(x, y)) { x = x0; y = y0; }
          saved.set(rn);
          addTrace(me, x, y, c * SPD, s * SPD, H, GRACE, 0);
          AM[9] = move; AT[9] = turn;
          const check = search(me, true, 14, start + 10);
          if (check.depth >= H || (plan.depth < H && check.depth >= plan.depth && check.depth > 30)) fire = true;
          rn.set(saved);
        }
      }
      return { move, turn, fire };
    },
  };
}
