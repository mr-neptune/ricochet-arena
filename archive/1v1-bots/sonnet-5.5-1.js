// Bank Shot by claude-sonnet-5-5
// Simulates incoming shells to pick moves it can survive, searches for direct and ricochet shots over several ticks, and fires when a shot covers enough of the enemy's likely escape paths. Precomputed wall grids and strict work and time budgets keep each tick cheap.
function makeBot(info) {
  // cache globals: global lookups can be very slow inside a sandbox
  const M_ = Math, abs = M_.abs, cos = M_.cos, sin = M_.sin, sqrt = M_.sqrt,
    atan2 = M_.atan2, floor = M_.floor, min = M_.min, max = M_.max, ceil = M_.ceil, PI = M_.PI;
  const F64 = Float64Array, U8 = Uint8Array;
  const D = typeof Date !== "undefined" ? Date : null;
  const now = D ? () => D.now() : () => 0;

  const C = info.constants, M = info.maze, CS = M.cell, COLS = M.cols, ROWS = M.rows;
  const TR = C.TANK_R, SR = C.SHELL_R, HIT = TR + SR, H = 60, W = M.width, HT = M.height;
  const TS = C.TANK_SPEED, TB = C.TANK_REVERSE, TURN = C.TURN_RATE, SS = C.SHELL_SPEED;

  // half-pixel occupancy grids
  const GW = W * 2, GH = HT * 2;
  function makeGrid(r) {
    const g = new U8(GW * GH);
    for (const w of M.walls) {
      const x0 = max(0, ceil((w.x - r) * 2 - 0.5)), x1 = min(GW - 1, floor((w.x + w.w + r) * 2 - 0.5));
      const y0 = max(0, ceil((w.y - r) * 2 - 0.5)), y1 = min(GH - 1, floor((w.y + w.h + r) * 2 - 0.5));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y * GW + x] = 1;
    }
    return g;
  }
  const shellGrid = makeGrid(SR), tankGrid = makeGrid(TR - 0.5);
  const blocked = (g, x, y) => !(x >= 0 && y >= 0 && x < W && y < HT) || g[((y * 2) | 0) * GW + ((x * 2) | 0)] === 1;

  const buckets = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    buckets.push(M.walls.filter(w => w.x < (c + 1) * CS + 14 && w.x + w.w > c * CS - 14 &&
      w.y < (r + 1) * CS + 14 && w.y + w.h > r * CS - 14));
  }
  const col = x => max(0, min(COLS - 1, floor(x / CS)));
  const row = y => max(0, min(ROWS - 1, floor(y / CS)));
  const wrap = a => atan2(sin(a), cos(a));
  const clamp = v => max(-1, min(1, v));
  const len = (x, y) => sqrt(x * x + y * y);

  function stepTank(s, move, turn) {
    const a = s.a + turn * TURN;
    const sp = move >= 0 ? move * TS : move * TB;
    let x = s.x + cos(a) * sp, y = s.y + sin(a) * sp;
    const l = buckets[row(y) * COLS + col(x)];
    for (let i = 0; i < l.length; i++) {
      const w = l[i];
      const px = x < w.x ? w.x : x > w.x + w.w ? w.x + w.w : x;
      const py = y < w.y ? w.y : y > w.y + w.h ? w.y + w.h : y;
      const dx = x - px, dy = y - py, d2 = dx * dx + dy * dy;
      if (d2 < TR * TR && d2 > 1e-9) {
        const d = sqrt(d2);
        x = px + dx / d * TR; y = py + dy / d * TR;
      }
    }
    return { x, y, a };
  }

  // shell path, two half-steps per tick
  function trace(x, y, vx, vy, age, ttl, mine, n) {
    n = max(0, min(n, ttl)) | 0;
    const p = new F64(n * 4);
    for (let k = 0; k < n * 4; k += 2) {
      const nx = x + vx / 2;
      if (blocked(shellGrid, nx, y)) vx = -vx; else x = nx;
      const ny = y + vy / 2;
      if (blocked(shellGrid, x, ny)) vy = -vy; else y = ny;
      p[k] = x; p[k + 1] = y;
    }
    return { p, n, age, mine };
  }
  function newShell(pose, n) {
    const c = cos(pose.a), s = sin(pose.a), d = TR + SR + 1;
    let x = pose.x + c * d, y = pose.y + s * d;
    if (blocked(shellGrid, x, y)) { x = pose.x; y = pose.y; }
    return trace(x, y, c * SS, s * SS, 0, C.SHELL_LIFE, true, n);
  }

  // can this shell possibly touch us within the horizon?
  function relevant(sh, me) {
    for (let t = 0; t < sh.n; t++) {
      const dx = sh.p[t * 4 + 2] - me.x, dy = sh.p[t * 4 + 3] - me.y;
      const r = HIT + 6 + (t + 1) * TS;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }

  function safeAt(list, x, y, t, margin) {
    const r = HIT + margin, r2 = r * r;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (t >= s.n || (s.mine && s.age + t + 1 <= C.SELF_GRACE)) continue;
      const p = s.p, k = t * 4;
      let dx = p[k] - x, dy = p[k + 1] - y;
      if (dx * dx + dy * dy < r2) return false;
      dx = p[k + 2] - x; dy = p[k + 3] - y;
      if (dx * dx + dy * dy < r2) return false;
    }
    return true;
  }

  const ACTS = [];
  for (const m of [1, 0, -1]) for (const t of [0, 1, -1]) ACTS.push([m, t]);

  let ops = 0, deadline = 0;
  const spent = () => ops > 24000 || now() > deadline;

  function run(s, a, t, end, threats, margin) {
    while (t < end) {
      s = stepTank(s, a[0], a[1]);
      ops++;
      if (!safeAt(threats, s.x, s.y, t, margin)) break;
      t++;
    }
    return { s, t };
  }

  // how many ticks we can survive if the first action is a
  function survive(me, a, threats, margin) {
    const first = run(me, a, 0, 1, threats, margin);
    if (first.t < 1) return 0;
    let best = 1;
    const saved = [];
    for (let b = 0; b < 9; b++) {
      const mid = run(first.s, ACTS[b], 1, 10, threats, margin);
      if (mid.t > best) best = mid.t;
      if (mid.t < 10) continue;
      const end = run(mid.s, ACTS[b], 10, H, threats, margin);
      if (end.t >= H) return H;
      if (end.t > best) best = end.t;
      saved.push({ s: mid.s, b });
    }
    for (const n of saved) {
      for (let c = 0; c < 9; c++) {
        if (c === n.b) continue;
        if (spent()) return best;
        const end = run(n.s, ACTS[c], 10, H, threats, margin);
        if (end.t >= H) return H;
        if (end.t > best) best = end.t;
      }
    }
    return best;
  }

  function chooseSafe(me, want, threats, soft) {
    if (!threats.length && !soft.length) return want;
    const cost = a => abs(a[0] - want[0]) + 0.8 * abs(a[1] - want[1]);
    const cands = [want].concat(ACTS.slice().sort((p, q) => cost(p) - cost(q)));
    if (soft.length) {
      const all = threats.concat(soft);
      for (const a of cands) {
        if (ops > 8000 || spent()) break;
        if (survive(me, a, all, 1) >= H) return a;
      }
    }
    let best = want, bs = -1;
    for (const margin of [1.5, 0.1, -0.7]) {
      for (const a of cands) {
        if (spent()) return best;
        const v = survive(me, a, threats, margin);
        if (v >= H) return a;
        const score = v + (1.5 - margin) * 0.1;
        if (score > bs) { bs = score; best = a; }
      }
    }
    return best;
  }

  // flight time if a shot at angle a reaches the led enemy before returning to us
  function aimTest(me, a, e, ev) {
    const c = cos(a), s = sin(a);
    let x = me.x + c * (HIT + 1), y = me.y + s * (HIT + 1), vx = c * SS / 2, vy = s * SS / 2;
    if (blocked(shellGrid, x, y)) { x = me.x; y = me.y; }
    for (let t = 0; t < 100; t++) {
      for (let h = 0; h < 2; h++) {
        if (blocked(shellGrid, x + vx, y)) vx = -vx; else x += vx;
        if (blocked(shellGrid, x, y + vy)) vy = -vy; else y += vy;
      }
      const lead = t < 16 ? t : 16;
      let dx = x - e.x - ev.x * lead, dy = y - e.y - ev.y * lead;
      if (dx * dx + dy * dy < 90) return t;
      if (t > 6) {
        dx = x - me.x; dy = y - me.y;
        if (dx * dx + dy * dy < 240) return -1;
      }
    }
    return -1;
  }

  const PLANS = ACTS.map(a => [a, 0, a]);
  for (const t of [1, -1]) for (const m of [1, -1]) PLANS.push([[0, t], 18, [m, 0]]);
  function enemyPaths(e) {
    return PLANS.map(pl => {
      const out = [];
      let s = e;
      for (let t = 0; t < H; t++) {
        const a = t < pl[1] ? pl[0] : pl[2];
        s = stepTank(s, a[0], a[1]);
        out.push(s);
      }
      return out;
    });
  }
  function hitTime(sh, path) {
    const p = sh.p, n = min(sh.n, path.length), r2 = (HIT - 0.5) * (HIT - 0.5);
    for (let t = 0; t < n; t++) {
      const e = path[t], k = t * 4;
      let dx = p[k] - e.x, dy = p[k + 1] - e.y;
      if (dx * dx + dy * dy < r2) return t;
      dx = p[k + 2] - e.x; dy = p[k + 3] - e.y;
      if (dx * dx + dy * dy < r2) return t;
    }
    return -1;
  }

  const NB = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const w = M.cells[r][c], i = r * COLS + c, out = [];
    if (!w.n && r > 0) out.push(i - COLS);
    if (!w.s && r < ROWS - 1) out.push(i + COLS);
    if (!w.w && c > 0) out.push(i - 1);
    if (!w.e && c < COLS - 1) out.push(i + 1);
    NB.push(out);
  }
  const centre = i => ({ x: (i % COLS + 0.5) * CS, y: (floor(i / COLS) + 0.5) * CS });
  function lineClear(a, b) {
    const n = ceil(len(b.x - a.x, b.y - a.y) / 4);
    for (let i = 1; i <= n; i++)
      if (blocked(tankGrid, a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n)) return false;
    return true;
  }
  function route(me, e) {
    const dist = [], goal = row(e.y) * COLS + col(e.x), q = [goal];
    dist[goal] = 0;
    for (let h = 0; h < q.length; h++)
      for (const j of NB[q[h]]) if (dist[j] === undefined) { dist[j] = dist[q[h]] + 1; q.push(j); }
    let cur = row(me.y) * COLS + col(me.x);
    const pts = [centre(cur)], length = dist[cur] || 0;
    for (let k = 0; k < 3 && dist[cur] > 0; k++) {
      cur = NB[cur].find(j => dist[j] === dist[cur] - 1);
      pts.push(centre(cur));
    }
    let target = pts.length > 1 ? pts[1] : e;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (len(pts[i].x - me.x, pts[i].y - me.y) > 8 && lineClear(me, pts[i])) {
        target = pts[i];
        break;
      }
    }
    return { target, len: length };
  }

  let prevEnemy = null, aimAngle = null, cursor = 0;

  return {
    tick(obs) {
      const start = now();
      deadline = start + 18;
      ops = 0;
      const me = { x: obs.self.x, y: obs.self.y, a: obs.self.angle };
      const e = { x: obs.enemy.x, y: obs.enemy.y, a: obs.enemy.angle };
      const ev = prevEnemy ? { x: e.x - prevEnemy.x, y: e.y - prevEnemy.y } : { x: 0, y: 0 };
      prevEnemy = e;
      const live = obs.self.shellsLive;
      const dist = len(e.x - me.x, e.y - me.y);

      const shells = [], threats = [];
      for (const s of obs.shells) {
        const sh = trace(s.x, s.y, s.vx, s.vy, s.age, s.ttl, s.mine, H);
        shells.push(sh);
        if (relevant(sh, me)) threats.push(sh);
      }
      // shots the enemy could take right now
      const soft = [];
      if (dist < 170) {
        for (const off of [0, 0.18, -0.18]) {
          const v = newShell({ x: e.x, y: e.y, a: e.a + off }, 45);
          v.mine = false;
          if (relevant(v, me)) soft.push(v);
        }
      }

      // firing angle search, spread over several ticks
      let bestA = null, bestScore = 1e9, bestFlight = 0;
      const consider = a => {
        const t = aimTest(me, a, e, ev);
        if (t < 0) return;
        const score = t + abs(wrap(a - me.a)) / TURN * 1.5;
        if (score < bestScore) { bestScore = score; bestA = a; bestFlight = t; }
      };
      if (live < C.MAX_SHELLS) {
        consider(atan2(e.y - me.y, e.x - me.x));
        consider(me.a);
        if (aimAngle !== null) {
          const prev = aimAngle;
          consider(prev); consider(prev + 0.025); consider(prev - 0.025);
        }
        for (let i = 0; i < 16 && now() < start + 8; i++) {
          cursor = (cursor + 1) % 96;
          consider(wrap(cursor * 2 * PI / 96));
        }
      }
      aimAngle = bestA;

      let want;
      if (bestA !== null && bestFlight < 90 && live < 4) {
        const d = wrap(bestA - me.a);
        let mv = 0;
        if (abs(d) < 0.25) mv = dist > 130 ? 0.5 : dist < 70 ? -0.6 : 0;
        want = [mv, clamp(d / TURN)];
      } else {
        const r = route(me, e);
        const toEnemy = wrap(atan2(e.y - me.y, e.x - me.x) - me.a);
        if ((live >= 4 && dist < 170) || (r.len === 0 && dist < 80)) {
          want = [-0.8, clamp(toEnemy / TURN)];
        } else {
          const d = wrap(atan2(r.target.y - me.y, r.target.x - me.x) - me.a), ad = abs(d);
          want = [ad < 0.5 ? 1 : ad < 1.2 ? 0.45 : 0, clamp(d / TURN)];
        }
      }

      const act = chooseSafe(me, want, threats, soft);
      let fire = false;

      if (live < C.MAX_SHELLS && obs.self.cooldown <= 0 && now() < start + 28) {
        const sh = newShell(stepTank(me, act[0], act[1]), H + 15);
        if (relevant(sh, e)) {
          const mine = shells.filter(s => s.mine);
          let alive = 0, hits = 0, weighted = 0;
          for (const path of enemyPaths(e)) {
            if (mine.some(s => hitTime(s, path) >= 0)) continue;
            alive++;
            const t = hitTime(sh, path);
            if (t >= 0) { hits++; weighted += t < 30 ? 1 : t < 48 ? 0.8 : 0.55; }
          }
          const frac = alive ? weighted / alive : 0;
          const need = live < 2 ? 0.34 : live < 3 ? 0.45 : live < 4 ? 0.58 : 0.75;
          const lead = [];
          for (let t = 0; t < H + 15; t++) {
            const k = min(t, 16);
            lead.push({ x: e.x + ev.x * k, y: e.y + ev.y * k });
          }
          const lt = hitTime(sh, lead);
          const snap = alive > 0 && lt >= 0 && (lt < 28 || (live < 2 && hits > 0));
          if (frac >= need || snap) {
            // only fire if we can still escape our own shell
            ops = 0;
            deadline = now() + 8;
            const all = relevant(sh, me) ? threats.concat([sh]) : null;
            fire = !all || survive(me, act, all, 1) >= H;
          }
        }
      }

      return { move: act[0], turn: act[1], fire };
    },
  };
}
