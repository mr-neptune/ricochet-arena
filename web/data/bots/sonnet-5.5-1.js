// Slipstream by claude-sonnet-5-5
// A survivor-hunter that simulates projectiles to dodge, drifts to low-danger cells and grabs boxes, and fires only bank shots or weapons that its simulation says will hit without endangering itself. Precomputed collision maps, threat pruning, reused buffers and staggered planning keep each tick cheap.
function makeBot(info) {
  const C = info.constants, M = info.maze;
  const COLS = M.cols, ROWS = M.rows, CS = M.cell, W = M.width, HT = M.height;
  const TR = C.TANK_R, NC = COLS * ROWS, H = 40, SEG = 10;
  const sin = Math.sin, cos = Math.cos, sqrt = Math.sqrt, abs = Math.abs, atan2 = Math.atan2;
  const min = Math.min, max = Math.max, floor = Math.floor, ceil = Math.ceil, exp = Math.exp;
  const F32 = Float32Array, U8 = Uint8Array;
  const PI = Math.PI, TAU = PI * 2;
  const norm = a => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };
  const hyp = (a, b) => sqrt(a * a + b * b);
  const walls = M.walls.map(w => ({ x: w.x, y: w.y, w: w.w, h: w.h }));

  // 1px collision maps, one per radius
  function makeMap(r, pad) {
    const g = new U8(W * HT);
    for (const w of walls) {
      const x0 = max(0, floor(w.x - r - 1)), x1 = min(W - 1, ceil(w.x + w.w + r + 1));
      const y0 = max(0, floor(w.y - r - 1)), y1 = min(HT - 1, ceil(w.y + w.h + r + 1));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = max(0, w.x - (x + 0.5) - pad, x + 0.5 - w.x - w.w - pad);
        const dy = max(0, w.y - (y + 0.5) - pad, y + 0.5 - w.y - w.h - pad);
        if (dx * dx + dy * dy < r * r) g[y * W + x] = 1;
      }
    }
    return g;
  }
  const m15 = makeMap(C.PELLET_R, 0), m25 = makeMap(C.SHELL_R, 0), m4 = makeMap(C.MISSILE_R, 0),
    m5 = makeMap(C.BURST_R, 0), mT = makeMap(TR, 0.5), mE = makeMap(TR - 2, 0);
  const mapFor = r => r <= 1.6 ? m15 : r <= 3.2 ? m25 : r <= 4.2 ? m4 : m5;
  const blk = (g, x, y) => x < 0 || y < 0 || x >= W || y >= HT || g[(y | 0) * W + (x | 0)] === 1;

  const B = 32, BW = ceil(W / B) + 1, BH = ceil(HT / B) + 1;
  const buckets = [];
  for (let j = 0; j < BH; j++) for (let i = 0; i < BW; i++)
    buckets.push(walls.filter(w => w.x <= (i + 1) * B + 14 && w.x + w.w >= i * B - 14 &&
      w.y <= (j + 1) * B + 14 && w.y + w.h >= j * B - 14));
  function step(p, mv, tn) {
    p.a += tn * C.TURN_RATE;
    const s = mv > 0 ? mv * C.TANK_SPEED : mv * C.TANK_REVERSE;
    p.x += cos(p.a) * s; p.y += sin(p.a) * s;
    if (!blk(mT, p.x, p.y)) return;
    const l = buckets[max(0, min(BH - 1, (p.y / B) | 0)) * BW + max(0, min(BW - 1, (p.x / B) | 0))];
    for (let k = 0; k < l.length; k++) {
      const w = l[k];
      const qx = p.x < w.x ? w.x : p.x > w.x + w.w ? w.x + w.w : p.x;
      const qy = p.y < w.y ? w.y : p.y > w.y + w.h ? w.y + w.h : p.y;
      const dx = p.x - qx, dy = p.y - qy, d2 = dx * dx + dy * dy;
      if (d2 < TR * TR && d2 > 1e-9) {
        const d = sqrt(d2);
        p.x = qx + dx / d * TR; p.y = qy + dy / d * TR;
      }
    }
  }
  function bounce(q, g) {
    let b = false;
    const nx = q.x + q.vx / 2;
    if (blk(g, nx, q.y)) { q.vx = -q.vx; b = true; } else q.x = nx;
    const ny = q.y + q.vy / 2;
    if (blk(g, q.x, ny)) { q.vy = -q.vy; b = true; } else q.y = ny;
    return b;
  }

  const cellOf = (x, y) => max(0, min(ROWS - 1, (y / CS) | 0)) * COLS + max(0, min(COLS - 1, (x / CS) | 0));
  const cx = c => (c % COLS) * CS + CS / 2;
  const cy = c => ((c / COLS) | 0) * CS + CS / 2;
  const adj = [];
  for (let c = 0; c < NC; c++) {
    const x = c % COLS, y = (c / COLS) | 0, m = M.cells[y][x], l = [];
    if (!m.n && y > 0) l.push(c - COLS);
    if (!m.s && y < ROWS - 1) l.push(c + COLS);
    if (!m.w && x > 0) l.push(c - 1);
    if (!m.e && x < COLS - 1) l.push(c + 1);
    adj.push(l);
  }
  const D = new Int16Array(NC * NC).fill(999);
  for (let s = 0; s < NC; s++) {
    const o = s * NC, q = [s];
    D[o + s] = 0;
    for (let h = 0; h < q.length; h++)
      for (const n of adj[q[h]]) if (D[o + n] > D[o + q[h]] + 1) { D[o + n] = D[o + q[h]] + 1; q.push(n); }
  }
  const dist = (a, b) => D[a * NC + b];
  function nextCell(from, to) {
    for (const n of adj[from]) if (dist(n, to) < dist(from, to)) return n;
    return from;
  }
  const losCache = new U8(NC * NC);
  function los(a, b) {
    let v = losCache[a * NC + b];
    if (!v) {
      const x = cx(a), y = cy(a), dx = cx(b) - x, dy = cy(b) - y, l = hyp(dx, dy);
      v = l < 360 ? 1 : 2;
      for (let s = 10; v === 1 && s < l; s += 10) if (blk(m25, x + dx * s / l, y + dy * s / l)) v = 2;
      losCache[a * NC + b] = losCache[b * NC + a] = v;
    }
    return v === 1;
  }
  function missileStep(m, tx, ty) {
    const c = cellOf(m.x, m.y), tc = cellOf(tx, ty);
    let gx = tx, gy = ty;
    if (c !== tc) { const n = nextCell(c, tc); gx = cx(n); gy = cy(n); }
    const d = norm(atan2(gy - m.y, gx - m.x) - m.a);
    m.a += max(-C.MISSILE_TURN, min(C.MISSILE_TURN, d));
    for (let h = 0; h < 2; h++) {
      m.x += cos(m.a) * C.MISSILE_SPEED / 2;
      m.y += sin(m.a) * C.MISSILE_SPEED / 2;
      if (blk(m4, m.x, m.y)) { m.dead = true; return; }
    }
  }

  const prev = [];
  let enemyMines = [], lastA = 4, goal = null, aim = null, mineSince = -1;
  const pool = [], hard = [], soft = [];
  let used = 0;
  const path0 = new F32(H * 2), path = new F32(H * 2), bestPath = new F32(H * 2);
  const used0 = new U8(128), usedF = new U8(128);
  const EP = new F32(9 * 23 * 2);
  const danger = new F32(NC), cost = new F32(NC), first = new Int16Array(NC), done = new U8(NC);
  const acts = [];
  for (const mv of [1, 0, -1]) for (const tn of [-1, 0, 1]) acts.push([mv, tn]);
  const second = [0, 1, 2, 4, 6, 7, 8];

  // add a projectile path, keeping it only if it could reach me
  function track(list, x, y, vx, vy, r, type, from, ttl, bounces, wt, me) {
    const sp = hyp(vx, vy), reach = TR + r + 10;
    const far = (sp + C.TANK_SPEED) * H + reach;
    if (abs(x - me.x) > far || abs(y - me.y) > far) return;
    let o = pool[used];
    if (!o) o = pool[used] = { pts: new F32(H * 4), n: 0, R: 0, from: 0, w: 1 };
    const pts = o.pts, g = mapFor(r), q = { x, y, vx, vy };
    let n = 0, bn = bounces, close = false;
    const life = min(H, ttl);
    for (let t = 0; t < life; t++) {
      let end = false;
      for (let h = 0; h < 2; h++) {
        if (type === 2) { q.x += q.vx / 2; q.y += q.vy / 2; }
        else if (bounce(q, g) && type === 1 && ++bn > C.LASER_BOUNCES) end = true;
        pts[t * 4 + h * 2] = q.x; pts[t * 4 + h * 2 + 1] = q.y;
      }
      n++;
      if (!close) {
        const R = reach + C.TANK_SPEED * (t + 1), dx = q.x - me.x, dy = q.y - me.y;
        if (dx * dx + dy * dy < R * R) close = true;
      }
      if (end) break;
    }
    if (!close) return;
    o.n = n; o.R = TR + r; o.from = from; o.w = wt;
    used++; list.push(o);
  }

  function predict(foes) {
    for (let i = 0; i < foes.length; i++) {
      const e = foes[i];
      for (let k = 0; k < 23; k++) {
        let x = e.x + e.vx * k, y = e.y + e.vy * k;
        if (blk(mE, x, y)) { x = e.x + e.vx * k * 0.4; y = e.y + e.vy * k * 0.4; }
        EP[(i * 23 + k) * 2] = x; EP[(i * 23 + k) * 2 + 1] = y;
      }
    }
  }
  // trace one of my projectiles: first enemy hit, and whether it endangers me
  // mode: 0 bouncing, 1 laser, 2 rocket
  function trace(x, y, a, speed, r, maxT, mode, foes, myPath) {
    const q = { x, y, vx: cos(a) * speed, vy: sin(a) * speed }, g = mapFor(r);
    let hit = null, ht = 0, hx = 0, hy = 0, self = false, bn = 0;
    const R = TR + r - 2.5, R2 = R * R, S = TR + r + 3, n = foes.length;
    for (let t = 1; t <= maxT && !self; t++) {
      const k = t < 22 ? t : 22;
      for (let h = 0; h < 2; h++) {
        if (mode === 2) { q.x += q.vx / 2; q.y += q.vy / 2; }
        else if (bounce(q, g)) bn++;
        if (mode === 1 && bn > C.LASER_BOUNCES) return { hit, t: ht, self, x: hx, y: hy };
        if (!hit) for (let i = 0; i < n; i++) {
          const j = (i * 23 + k) * 2, dx = EP[j] - q.x, dy = EP[j + 1] - q.y;
          if (dx * dx + dy * dy < R2) { hit = foes[i]; ht = t; hx = q.x; hy = q.y; break; }
        }
        if (hit && (ht < 14 || !myPath)) return { hit, t: ht, self, x: hx, y: hy };
        if (myPath && t <= H + 8 && (mode === 1 ? bn > 0 : t > (mode === 2 ? C.ROCKET_GRACE : C.SELF_GRACE))) {
          const i = min(t, H) - 1, dx = myPath[i * 2] - q.x, dy = myPath[i * 2 + 1] - q.y;
          if (dx * dx + dy * dy < S * S) { self = true; break; }
        }
      }
    }
    return { hit, t: ht, self, x: hx, y: hy };
  }
  function muzzle(p, a, r) {
    const d = TR + r + 1, x = p.x + cos(a) * d, y = p.y + sin(a) * d;
    return blk(mapFor(r), x, y) ? null : [x, y];
  }

  function strategy(obs, me, foes, mines, myC) {
    const fc = foes.map(e => cellOf(e.x, e.y));
    for (let c = 0; c < NC; c++) {
      let v = adj[c].length <= 1 ? 0.8 : adj[c].length >= 3 ? -0.15 : 0;
      for (let i = 0; i < fc.length; i++) {
        const d = dist(c, fc[i]);
        if (d < 8) v += 3 * exp(-d / 1.6);
        if (los(c, fc[i])) v += 0.7;
      }
      danger[c] = v;
    }
    for (const m of mines) danger[cellOf(m.x, m.y)] += 2.5;
    for (const m of obs.missiles) if (m.target === me.id) {
      const mc = cellOf(m.x, m.y);
      for (let c = 0; c < NC; c++) danger[c] += 3 * exp(-dist(c, mc) / 2);
    }
    cost.fill(1e9); done.fill(0); first.fill(myC);
    cost[myC] = 0;
    for (let k = 0; k < NC; k++) {
      let b = -1, bv = 1e10;
      for (let c = 0; c < NC; c++) if (!done[c] && cost[c] < bv) { b = c; bv = cost[c]; }
      if (b < 0) break;
      done[b] = 1;
      for (const n of adj[b]) {
        const v = bv + 1 + max(0, danger[n]) * 1.2;
        if (v < cost[n]) { cost[n] = v; first[n] = b === myC ? n : first[b]; }
      }
    }
    const boxes = [];
    if (!me.weapon) for (const p of obs.pickups) {
      const c = cellOf(p.x, p.y);
      let rival = 999;
      for (let i = 0; i < foes.length; i++) if (!foes[i].weapon) rival = min(rival, dist(c, fc[i]));
      boxes.push({ c, s: rival + 1 >= dist(myC, c) ? 9 : 4 });
    }
    const hunt = me.weapon || foes.length <= 2, wt = foes.length <= 2 ? 0.9 : 0.35;
    let best = myC, bs = -1e9;
    for (let c = 0; c < NC; c++) {
      let s = -danger[c] * 3 - cost[c] * 0.35;
      for (const p of boxes) if (p.c === c) s += p.s;
      if (hunt && fc.length) {
        let d = 999;
        for (let i = 0; i < fc.length; i++) d = min(d, dist(c, fc[i]));
        s -= abs(d - 3) * wt;
      }
      if (goal && goal.c === c) s += 0.8;
      if (s > bs) { bs = s; best = c; }
    }
    goal = { c: best, way: first[best] };
  }

  // simulate my tank over [t0,t1), accumulating hit time and penalty
  function run(st, act, t0, t1, out, flags, T, myId, tanks, mines) {
    const p = st.p;
    for (let t = t0; t < t1; t++) {
      step(p, act[0], act[1]);
      const px = p.x, py = p.y;
      out[t * 2] = px; out[t * 2 + 1] = py;
      for (let i = 0; i < hard.length; i++) {
        const h = hard[i];
        if (t >= h.n || t + 1 <= h.from) continue;
        const q = h.pts, j = t * 4, R = h.R + 1;
        const ax = q[j] - px, ay = q[j + 1] - py;
        if (ax > 24 || ax < -24 || ay > 24 || ay < -24) continue;
        const bx = q[j + 2] - px, by = q[j + 3] - py;
        const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, d2 = a2 < b2 ? a2 : b2;
        if (d2 < R * R) { if (t < st.hit) st.hit = t; }
        else if (d2 < (R + 6) * (R + 6)) st.pen += (R + 6 - sqrt(d2)) * 5 / (1 + t / 18);
      }
      for (let i = 0; i < soft.length; i++) {
        const h = soft[i];
        if (t >= h.n || flags[i]) continue;
        const q = h.pts, j = t * 4, dx = q[j + 2] - px, dy = q[j + 3] - py, R = h.R + 2;
        if (dx * dx + dy * dy < R * R) { flags[i] = 1; st.pen += 90 * h.w / (1 + t / 12); }
      }
      for (let i = 0; i < st.ms.length; i++) {
        const m = st.ms[i];
        if (m.dead || t >= m.ttl) continue;
        let tx = px, ty = py;
        if (m.target !== myId) {
          const e = tanks[m.target];
          if (e && e.alive) { tx = e.x; ty = e.y; }
          else if (dist(cellOf(m.x, m.y), cellOf(px, py)) > C.MISSILE_SEEK) continue;
        }
        missileStep(m, tx, ty);
        if (m.dead) continue;
        const d = hyp(m.x - px, m.y - py);
        if (d < TR + C.MISSILE_R + 2 && (m.owner !== myId || m.age + t > C.MISSILE_GRACE)) {
          if (t < st.hit) st.hit = t;
        } else if (d < 45) st.pen += (45 - d) * 0.12;
      }
      for (let i = 0; i < mines.length; i++) {
        const m = mines[i];
        if (T + t < m.arm - 8 || T + t > m.end) continue;
        const dx = m.x - px, dy = m.y - py, R = C.MINE_TRIGGER + 5;
        if (dx * dx + dy * dy < R * R && t < st.hit) st.hit = t;
      }
    }
  }
  const copyMs = l => l.map(m => ({ x: m.x, y: m.y, a: m.a, target: m.target, owner: m.owner, age: m.age, ttl: m.ttl, dead: m.dead }));

  return {
    tick(obs) {
      const me = obs.self, T = obs.tick;
      const foes = obs.enemies.map(e => {
        const p = prev[e.id];
        let vx = 0, vy = 0;
        if (p && !e.frozen) { vx = e.x - p.x; vy = e.y - p.y; }
        return { id: e.id, x: e.x, y: e.y, angle: e.angle, weapon: e.weapon, frozen: e.frozen, vx, vy };
      });
      for (const t of obs.tanks) {
        const p = prev[t.id];
        if (p && t.id !== me.id) {
          if (p.weapon === 'mine' && t.weapon !== 'mine' && t.alive)
            enemyMines.push({ x: t.x, y: t.y, arm: T + C.MINE_ARM, end: T + C.MINE_LIFE });
          if (p.alive && !t.alive)
            enemyMines = enemyMines.filter(m => hyp(m.x - t.x, m.y - t.y) > C.MINE_BLAST || T < m.arm);
        }
        prev[t.id] = { x: t.x, y: t.y, weapon: t.weapon, alive: t.alive };
      }
      enemyMines = enemyMines.filter(m => m.end > T);
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
      const mines = enemyMines.concat(obs.mines.map(m => ({ x: m.x, y: m.y, arm: T + m.armsIn, end: T + m.ttl })));

      // threats
      used = 0; hard.length = 0; soft.length = 0;
      for (const s of obs.shells) {
        const r = s.kind === 'pellet' ? C.PELLET_R : s.kind === 'burst' ? C.BURST_R : C.SHELL_R;
        track(hard, s.x, s.y, s.vx, s.vy, r, 0, s.owner === me.id ? C.SELF_GRACE - s.age : 0, s.ttl, 0, 1, me);
      }
      for (const l of obs.lasers)
        track(hard, l.x, l.y, l.vx, l.vy, C.LASER_R, 1, l.owner === me.id && l.bounces === 0 ? 8 : 0, l.ttl, l.bounces, 1, me);
      for (const r of obs.rockets)
        track(hard, r.x, r.y, r.vx, r.vy, C.ROCKET_R, 2, r.owner === me.id ? C.ROCKET_GRACE - r.age : 0, H, 0, 1, me);
      for (const f of obs.fragments) track(hard, f.x, f.y, f.vx, f.vy, C.FRAG_R, 2, 0, f.ttl, 0, 1, me);

      for (const e of foes) {
        if (e.frozen || hyp(e.x - me.x, e.y - me.y) > 300) continue;
        const add = (a, sp, r, type, wt) => {
          const d = TR + r + 1;
          let x = e.x + cos(a) * d, y = e.y + sin(a) * d;
          if (type !== 2 && blk(mapFor(r), x, y)) { x = e.x; y = e.y; }
          if (soft.length < 128) track(soft, x, y, cos(a) * sp, sin(a) * sp, r, type, 0, H, 0, wt, me);
        };
        add(e.angle, C.SHELL_SPEED, C.SHELL_R, 0, 1);
        add(e.angle - 0.2, C.SHELL_SPEED, C.SHELL_R, 0, 0.4);
        add(e.angle + 0.2, C.SHELL_SPEED, C.SHELL_R, 0, 0.4);
        if (e.weapon === 'laser') add(e.angle, C.LASER_SPEED, 3, 1, 2.5);
        if (e.weapon === 'rocket') add(e.angle, C.ROCKET_SPEED, 5, 2, 2);
        if (e.weapon === 'shotgun') for (const o of [-0.3, -0.1, 0.1, 0.3]) add(e.angle + o, C.PELLET_SPEED, C.PELLET_R, 0, 1);
      }

      const myC = cellOf(me.x, me.y);
      if (!goal) goal = { c: myC, way: myC };
      if (T % 12 === 4) strategy(obs, me, foes, mines, myC);
      let wx = cx(goal.way), wy = cy(goal.way);
      if (myC === goal.way && goal.c !== myC) { const n = nextCell(myC, goal.c); wx = cx(n); wy = cy(n); }
      if (!me.weapon) for (const p of obs.pickups) if (cellOf(p.x, p.y) === myC) { wx = p.x; wy = p.y; }

      predict(foes);
      // aim search, on ticks that do not run strategy
      if (T % 6 === 2) {
        aim = null;
        let bs = 1e9;
        if (foes.length) for (let k = -12; k <= 12; k++) {
          const a = me.angle + k * 0.1, m = muzzle(me, a, C.SHELL_R);
          if (!m || abs(k) * 1.5 >= bs) continue;
          const res = trace(m[0], m[1], a, C.SHELL_SPEED, C.SHELL_R, 50, 0, foes, null);
          const s = res.t + abs(k) * 1.5;
          if (res.hit && s < bs && hyp(me.x - res.x, me.y - res.y) > 20) { bs = s; aim = a; }
        }
      }

      // plan search
      const myMissiles = [];
      for (const m of obs.missiles)
        if (hyp(m.x - me.x, m.y - me.y) < 300)
          myMissiles.push({ x: m.x, y: m.y, a: m.angle, target: m.target, owner: m.owner, age: m.age, ttl: m.ttl, dead: false });
      const bursts = obs.shells.filter(s => s.kind === 'burst');
      let bestScore = -1e18, bestI = 4, bestHit = 0;
      for (let i = 0; i < 9; i++) {
        const s0 = { p: { x: me.x, y: me.y, a: me.angle }, hit: H, pen: 0, ms: copyMs(myMissiles) };
        used0.fill(0);
        run(s0, acts[i], 0, SEG, path0, used0, T, me.id, obs.tanks, mines);
        const mx = s0.p.x, my = s0.p.y, ma = s0.p.a;
        // parts of the score that depend only on the first action
        let base = 0;
        const head = abs(norm(atan2(wy - my, wx - mx) - ma));
        if (hyp(wx - mx, wy - my) > 14) base -= min(head, PI - head * 0.6) * 5;
        for (const e of foes) {
          const d = hyp(mx - e.x, my - e.y);
          if (d < 100) base -= (100 - d) * 0.4;
        }
        if (aim !== null && me.shellsLive < C.MAX_SHELLS)
          base -= abs(norm(aim - (me.angle + acts[i][1] * C.TURN_RATE * 3))) * 14;
        if (i === lastA) base += 1.5;
        for (let n = 0; n < second.length; n++) {
          const j = second[n];
          const s = { p: { x: mx, y: my, a: ma }, hit: s0.hit, pen: s0.pen, ms: copyMs(s0.ms) };
          usedF.set(used0);
          path.set(path0);
          run(s, acts[j], SEG, H, path, usedF, T, me.id, obs.tanks, mines);
          let score = base - s.pen;
          if (s.hit < H) score -= 100000 - s.hit * 1500;
          score -= hyp(path[42] - wx, path[43] - wy) * 0.55;
          for (const e of foes) {
            const d = hyp(s.p.x - e.x, s.p.y - e.y);
            if (d < 90) score -= (90 - d) * 0.15;
          }
          for (const b of bursts) {
            const d = hyp(path[40] - b.x, path[41] - b.y);
            if (d < 170) score -= (170 - d) * 0.25;
          }
          if (acts[j][0] !== 0) score += 0.3;
          if (score > bestScore) { bestScore = score; bestI = i; bestHit = s.hit; bestPath.set(path); }
        }
      }
      lastA = bestI;
      const act = acts[bestI];

      // shooting
      const np = { x: me.x, y: me.y, a: me.angle };
      step(np, act[0], act[1]);
      let fire = false, special = false;
      const safeNow = bestHit >= H;

      if (me.cooldown === 0 && me.shellsLive < C.MAX_SHELLS && foes.length) {
        const m = muzzle(np, np.a, C.SHELL_R);
        if (m) {
          const res = trace(m[0], m[1], np.a, C.SHELL_SPEED, C.SHELL_R, 80, 0, foes, bestPath);
          if (res.hit && !res.self) {
            const limit = me.shellsLive < 2 ? 75 : me.shellsLive < 4 ? 45 : 22;
            if (res.t <= limit || res.hit.frozen) fire = true;
          }
        }
      }

      const w = me.weapon;
      if (w !== 'mine') mineSince = -1;
      if (w && foes.length) {
        if (w === 'laser' || w === 'rocket' || w === 'burst') {
          const sp = w === 'laser' ? C.LASER_SPEED : w === 'rocket' ? C.ROCKET_SPEED : C.BURST_SPEED;
          const r = w === 'laser' ? C.LASER_R : w === 'rocket' ? C.ROCKET_R : C.BURST_R;
          let m = muzzle(np, np.a, r);
          if (w === 'rocket') m = [np.x + cos(np.a) * (TR + r + 1), np.y + sin(np.a) * (TR + r + 1)];
          if (m) {
            const mode = w === 'laser' ? 1 : w === 'rocket' ? 2 : 0;
            const res = trace(m[0], m[1], np.a, sp, r, 80, mode, foes, bestPath);
            if (res.hit && !res.self) {
              if (w === 'burst') special = res.t <= 65 && hyp(res.x - np.x, res.y - np.y) > 170;
              else special = res.t <= 36 || res.hit.frozen;
            }
          }
        } else if (w === 'shotgun') {
          let hits = 0, self = false;
          for (let k = 0; k < C.PELLETS; k++) {
            const a = np.a - C.PELLET_SPREAD / 2 + C.PELLET_SPREAD * k / (C.PELLETS - 1);
            const m = muzzle(np, a, C.PELLET_R) || [np.x, np.y];
            const res = trace(m[0], m[1], a, C.PELLET_SPEED, C.PELLET_R, 40, 0, foes, bestPath);
            if (res.self) self = true;
            if (res.hit && res.t <= 36) hits++;
          }
          special = !self && hits >= 2;
        } else if (w === 'missile' && safeNow && T % 6 === 5) {
          const here = cellOf(np.x, np.y);
          let tgt = null, td = 999;
          for (const e of foes) {
            const d = dist(here, cellOf(e.x, e.y));
            if (d < td) { td = d; tgt = e; }
          }
          if (tgt && td <= C.MISSILE_SEEK) {
            const m = { x: np.x, y: np.y, a: np.a, dead: false };
            let t = 0, ok = false;
            for (; t < 200 && !m.dead; t++) {
              missileStep(m, tgt.x, tgt.y);
              if (hyp(m.x - tgt.x, m.y - tgt.y) < TR + C.MISSILE_R) { ok = true; break; }
            }
            if (ok) {
              let safe = !obs.missiles.some(x => x.target === me.id);
              const dur = min(120, t + 5), R = (TR + 7) * (TR + 7);
              for (const s of obs.shells.concat(obs.lasers)) {
                if (!safe) break;
                const q = { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
                for (let k = 0; k < dur * 2; k++) {
                  bounce(q, m25);
                  const dx = q.x - np.x, dy = q.y - np.y;
                  if (dx * dx + dy * dy < R) { safe = false; break; }
                }
              }
              for (const e of foes) {
                if (e.frozen) continue;
                if (dist(here, cellOf(e.x, e.y)) <= 2 && (e !== tgt || t > 35)) safe = false;
                const toMe = atan2(np.y - e.y, np.x - e.x);
                if (abs(norm(toMe - e.angle)) < 0.35 && hyp(np.x - e.x, np.y - e.y) < 230) safe = false;
              }
              special = safe;
            }
          }
        } else if (w === 'mine') {
          if (mineSince < 0) mineSince = T;
          let d = 999;
          for (const e of foes) d = min(d, dist(myC, cellOf(e.x, e.y)));
          if (act[0] !== 0 && safeNow && (d <= 3 || T - mineSince > 600)) special = true;
        }
      }
      return { move: act[0], turn: act[1], fire, special };
    }
  };
}
