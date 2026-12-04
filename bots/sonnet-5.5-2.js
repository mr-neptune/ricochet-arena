// Box Raider by claude-sonnet-5-5
// An aggressive hunter that races for weapon boxes, then stalks the most exposed target (frozen, unarmed or isolated) and presses in with led and banked shots. A short-horizon dodge planner overrides the attack only when something threatens it.
function makeBot(info) {
  const K = info.constants, M = info.maze;
  const C = M.cell, COLS = M.cols, ROWS = M.rows, W = M.width, H = M.height;
  const R = K.TANK_R, TR = K.TURN_RATE, HOR = 96, DODGE = 48, STEER = 30, PT = 101;
  const PI = Math.PI, TAU = PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const wrap = a => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };
  const dist = (a, b) => { const x = a.x - b.x, y = a.y - b.y; return Math.sqrt(x * x + y * y); };

  // wall rasters at half-pixel resolution, inflated by a projectile radius
  const GW = W * 2, GH = H * 2;
  function raster(r) {
    const g = new Uint8Array(GW * GH);
    for (const w of M.walls) {
      const x0 = Math.max(0, Math.floor((w.x - r) * 2)), x1 = Math.min(GW - 1, Math.ceil((w.x + w.w + r) * 2) - 1);
      const y0 = Math.max(0, Math.floor((w.y - r) * 2)), y1 = Math.min(GH - 1, Math.ceil((w.y + w.h + r) * 2) - 1);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y * GW + x] = 1;
    }
    return g;
  }
  const gShell = raster(K.SHELL_R), gThin = raster(0), gTank = raster(R - 1);
  const solid = (g, x, y) => x < 0 || y < 0 || x >= W || y >= H || g[((y * 2) | 0) * GW + ((x * 2) | 0)] === 1;

  const near = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    near.push(M.walls.filter(w => w.x < (c + 1) * C + 24 && w.x + w.w > c * C - 24 && w.y < (r + 1) * C + 24 && w.y + w.h > r * C - 24));
  }
  const cellOf = (x, y) => clamp((y / C) | 0, 0, ROWS - 1) * COLS + clamp((x / C) | 0, 0, COLS - 1);
  const centre = i => ({ x: (i % COLS + 0.5) * C, y: (((i / COLS) | 0) + 0.5) * C });
  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const q = M.cells[r][c], i = r * COLS + c, a = [];
    if (!q.n && r > 0) a.push(i - COLS);
    if (!q.s && r < ROWS - 1) a.push(i + COLS);
    if (!q.w && c > 0) a.push(i - 1);
    if (!q.e && c < COLS - 1) a.push(i + 1);
    adj.push(a);
  }
  function bfs(from, blocked) {
    const d = new Array(COLS * ROWS).fill(999), q = [from];
    d[from] = 0;
    for (let h = 0; h < q.length; h++) for (const n of adj[q[h]]) {
      if (d[n] < 999 || (blocked && blocked.has(n))) continue;
      d[n] = d[q[h]] + 1; q.push(n);
    }
    return d;
  }
  const all = [];
  for (let i = 0; i < COLS * ROWS; i++) all.push(bfs(i));

  function drive(p, move, turn) {
    if (turn !== 0) p.a = wrap(p.a + turn * TR);
    if (move === 0) return;
    const s = move > 0 ? move * K.TANK_SPEED : move * K.TANK_REVERSE;
    p.x += Math.cos(p.a) * s; p.y += Math.sin(p.a) * s;
    const list = near[cellOf(p.x, p.y)];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const dx = p.x - clamp(p.x, w.x, w.x + w.w), dy = p.y - clamp(p.y, w.y, w.y + w.h), d2 = dx * dx + dy * dy;
      if (d2 < R * R && d2 > 1e-6) {
        const k = R / Math.sqrt(d2) - 1;
        p.x += dx * k; p.y += dy * k;
      }
    }
  }
  function bounce(b) {
    const x = b.x + b.vx / 2;
    if (solid(gShell, x, b.y)) b.vx = -b.vx; else b.x = x;
    const y = b.y + b.vy / 2;
    if (solid(gShell, b.x, y)) b.vy = -b.vy; else b.y = y;
  }
  function clearLine(a, b, g) {
    const n = Math.ceil(dist(a, b) / 4);
    for (let i = 1; i < n; i++) if (solid(g, a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n)) return false;
    return true;
  }

  let threats = [], soft = [], mines = [];
  const last = {}, vel = {};
  let weaponSince = -1, aimAbs = null, aimTick = -99, aimWeapon = null;

  function buildThreats(obs) {
    const me = obs.self;
    threats = []; soft = [];
    mines = obs.mines.filter(m => dist(m, me) < 110);
    // keep only threats that could come within reach of this tank
    const add = (path, rad, from, until) => {
      for (let t = from; t < until; t++) {
        const lim = R + rad + 7 + 1.6 * Math.min(t + 1, STEER);
        const dx = path[t * 4 + 2] - me.x, dy = path[t * 4 + 3] - me.y;
        if (dx * dx + dy * dy < lim * lim) { threats.push({ path, rad, from: t, until }); return; }
      }
    };
    for (const s of obs.shells) {
      const reach = (Math.abs(s.vx) + Math.abs(s.vy) + 1.6) * HOR + 30;
      if (Math.abs(s.x - me.x) > reach || Math.abs(s.y - me.y) > reach) continue;
      const n = Math.min(HOR, s.ttl), path = new Float32Array(n * 4), b = { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
      for (let i = 0; i < n * 2; i++) { bounce(b); path[i * 2] = b.x; path[i * 2 + 1] = b.y; }
      add(path, s.kind === 'pellet' ? K.PELLET_R : K.SHELL_R, s.mine ? Math.max(0, K.SELF_GRACE - s.age) : 0, n);
    }
    for (const r of obs.rockets) {
      const path = new Float32Array(HOR * 4);
      for (let i = 0; i < HOR * 2; i++) { path[i * 2] = r.x + r.vx * (i + 1) / 2; path[i * 2 + 1] = r.y + r.vy * (i + 1) / 2; }
      add(path, K.ROCKET_R, r.owner === me.id ? Math.max(0, K.ROCKET_GRACE - r.age) : 0, HOR);
    }
    for (const m of obs.missiles) {
      const t = obs.tanks[m.target] || me, path = new Float32Array(HOR * 4), goal = cellOf(t.x, t.y);
      let x = m.x, y = m.y, a = m.angle, n = Math.min(HOR, m.ttl);
      for (let i = 0; i < n; i++) {
        const c = cellOf(x, y);
        let aim = t;
        if (c !== goal) {
          let best = c;
          for (const q of adj[c]) if (all[goal][q] < all[goal][best]) best = q;
          aim = centre(best);
        }
        a += clamp(wrap(Math.atan2(aim.y - y, aim.x - x) - a), -K.MISSILE_TURN, K.MISSILE_TURN);
        const sx = Math.cos(a) * K.MISSILE_SPEED / 2, sy = Math.sin(a) * K.MISSILE_SPEED / 2;
        for (let h = 0; h < 2; h++) { x += sx; y += sy; path[i * 4 + h * 2] = x; path[i * 4 + h * 2 + 1] = y; }
        if (solid(gThin, x, y)) n = i;
      }
      add(path, K.MISSILE_R + 2, m.owner === me.id ? Math.max(0, K.MISSILE_GRACE - m.age) : 0, n);
    }
    // soft danger: where enemies are currently aiming (only points near us matter)
    const addSoft = (pts, w) => {
      const close = [];
      for (let i = 0; i < pts.length; i += 2) {
        if (Math.abs(pts[i] - me.x) < 36 && Math.abs(pts[i + 1] - me.y) < 36) close.push(pts[i], pts[i + 1]);
      }
      if (close.length) soft.push({ pts: close, w });
    };
    for (const e of obs.enemies) {
      if (e.frozen) continue;
      const cx = Math.cos(e.angle), cy = Math.sin(e.angle);
      if (e.weapon === 'laser') addSoft(laserPath(e.x, e.y, e.angle), 40);
      else if (e.weapon === 'rocket') {
        const pts = [];
        for (let s = 14; s < 1100; s += 9) pts.push(e.x + cx * s, e.y + cy * s);
        addSoft(pts, 20);
      }
      if (dist(e, me) < 200) {
        const b = { x: e.x + cx * 14, y: e.y + cy * 14, vx: cx * K.SHELL_SPEED, vy: cy * K.SHELL_SPEED };
        if (solid(gShell, b.x, b.y)) { b.x = e.x; b.y = e.y; }
        const pts = [];
        for (let i = 0; i < 130; i++) { bounce(b); if ((i & 3) === 3) pts.push(b.x, b.y); }
        addSoft(pts, e.weapon === 'shotgun' ? 25 : 10);
      }
    }
  }

  function laserPath(x, y, a) {
    let vx = Math.cos(a) * 6, vy = Math.sin(a) * 6, n = 0;
    let px = x + Math.cos(a) * 12, py = y + Math.sin(a) * 12;
    if (solid(gThin, px, py)) { px = x; py = y; }
    const pts = [];
    for (let s = 0; s < K.LASER_RANGE && n <= K.LASER_BOUNCES; s += 6) {
      if (solid(gThin, px + vx, py)) { vx = -vx; n++; } else px += vx;
      if (solid(gThin, px, py + vy)) { vy = -vy; n++; } else py += vy;
      pts.push(px, py);
    }
    return pts;
  }

  // is position p lethal at tick t; also tracks the tightest gap
  function hitAt(p, t, track) {
    for (let i = 0; i < threats.length; i++) {
      const th = threats[i];
      if (t >= th.until || t < th.from) continue;
      const path = th.path;
      for (let k = t * 4, end = k + 4; k < end; k += 2) {
        const dx = path[k] - p.x, dy = path[k + 1] - p.y;
        if (dx > 26 || dx < -26 || dy > 26 || dy < -26) continue;
        const gap = Math.sqrt(dx * dx + dy * dy) - R - th.rad;
        if (gap < track.gap) track.gap = gap;
        if (gap < 0.7) return true;
      }
    }
    for (let i = 0; i < mines.length; i++) {
      const m = mines[i], dx = m.x - p.x, dy = m.y - p.y, lim = K.MINE_TRIGGER + 3;
      if (t + 1 >= m.armsIn && dx * dx + dy * dy < lim * lim) return true;
    }
    return false;
  }
  function softCost(p) {
    let c = 0;
    for (const s of soft) {
      for (let i = 0; i < s.pts.length; i += 2) {
        if (Math.abs(s.pts[i] - p.x) < 15 && Math.abs(s.pts[i + 1] - p.y) < 15) { c += s.w; break; }
      }
    }
    return c;
  }

  const acts = [];
  for (const m of [1, 0, -1]) for (const t of [0, 1, -1]) acts.push([m, t]);

  function plan(me, want) {
    if (!threats.length && !mines.length && !soft.length) return want;
    let best = null, bestScore = -Infinity;
    for (let i = -1; i < acts.length; i++) {
      const m = i < 0 ? want.move : acts[i][0], t = i < 0 ? want.turn : acts[i][1];
      const p = { x: me.x, y: me.y, a: me.angle }, tr = { gap: 12 };
      let life = 0, cost = 0, gap;
      for (; life < 10; life++) { drive(p, m, t); if (hitAt(p, life, tr)) break; }
      gap = tr.gap;
      if (life === 10) {
        cost = softCost(p);
        let bl = 0, bg = -9;
        for (let j = 0; j < acts.length; j++) {
          const q = { x: p.x, y: p.y, a: p.a }, tr2 = { gap: tr.gap };
          let k = 10;
          for (; k < DODGE; k++) { if (k < STEER) drive(q, acts[j][0], acts[j][1]); if (hitAt(q, k, tr2)) break; }
          if (k > bl || (k === bl && tr2.gap > bg)) { bl = k; bg = tr2.gap; }
          if (bl === DODGE && bg >= 4) break;
        }
        life = bl; gap = bg;
      }
      const score = life * 2500 / DODGE * 48 + Math.min(gap, 5) * 25 - cost
        - Math.abs(m - want.move) * 22 - Math.abs(t - want.turn) * 16;
      if (score > bestScore) { bestScore = score; best = { move: m, turn: t }; }
      if (i < 0 && life === DODGE && gap >= 4 && cost === 0) break;
    }
    return best;
  }

  function predict(e, t) {
    const v = vel[e.id];
    if (!v || e.frozen) return e;
    const k = Math.min(t, 22);
    const x = e.x + v.x * k, y = e.y + v.y * k;
    return solid(gTank, x, y) ? e : { x, y };
  }
  // predicted enemy positions, computed once per tick
  const PX = new Float32Array(9 * PT), PY = new Float32Array(9 * PT);
  function fillPredictions(obs) {
    obs.enemies.forEach((e, j) => {
      for (let t = 0; t < PT; t++) {
        const p = t > 22 ? null : predict(e, t), k = j * PT + t;
        PX[k] = p ? p.x : PX[k - 1]; PY[k] = p ? p.y : PY[k - 1];
      }
    });
  }

  // simulate a bouncing shot: first enemy hit, a self hit, or null
  function trial(obs, pose, angle, speed, life, rad) {
    const cx = Math.cos(angle), cy = Math.sin(angle);
    const b = { x: pose.x + cx * (R + rad + 1), y: pose.y + cy * (R + rad + 1), vx: cx * speed, vy: cy * speed };
    if (solid(gShell, b.x, b.y)) { b.x = pose.x; b.y = pose.y; }
    const list = [], es = obs.enemies, range = speed * life + 50;
    for (let j = 0; j < es.length; j++) if (Math.abs(es[j].x - pose.x) < range && Math.abs(es[j].y - pose.y) < range) list.push(j);
    if (!list.length) return null;
    const own = (R + rad + 1) * (R + rad + 1);
    for (let t = 1; t <= life; t++) {
      for (let h = 0; h < 2; h++) {
        bounce(b);
        const sx = b.x - pose.x, sy = b.y - pose.y;
        if (t > K.SELF_GRACE && sx * sx + sy * sy < own) return { self: true, t };
        for (let i = 0; i < list.length; i++) {
          const j = list[i], k = j * PT + t, dx = b.x - PX[k], dy = b.y - PY[k];
          const lim = es[j].frozen ? R + rad - 1 : R + rad - 3;
          if (dx * dx + dy * dy < lim * lim) return { id: es[j].id, t };
        }
      }
    }
    return null;
  }
  const good = r => r !== null && !r.self;

  function laserHits(obs, pose, a) {
    let vx = Math.cos(a) * 4, vy = Math.sin(a) * 4, n = 0;
    let x = pose.x + Math.cos(a) * 12, y = pose.y + Math.sin(a) * 12;
    if (solid(gThin, x, y)) { x = pose.x; y = pose.y; }
    const es = obs.enemies, lim = (R - 2) * (R - 2), own = (R + 2) * (R + 2);
    for (let s = 0; s < K.LASER_RANGE && n <= K.LASER_BOUNCES; s += 4) {
      if (solid(gThin, x + vx, y)) { vx = -vx; n++; } else x += vx;
      if (solid(gThin, x, y + vy)) { vy = -vy; n++; } else y += vy;
      if (n > K.LASER_BOUNCES) break;
      if (n > 0 && (x - pose.x) * (x - pose.x) + (y - pose.y) * (y - pose.y) < own) return false;
      for (let j = 0; j < es.length; j++) {
        const dx = x - es[j].x, dy = y - es[j].y;
        if (dx * dx + dy * dy < lim) return true;
      }
    }
    return false;
  }
  function rocketHits(obs, pose, a) {
    const cx = Math.cos(a), cy = Math.sin(a);
    return obs.enemies.some(e => {
      let along = (e.x - pose.x) * cx + (e.y - pose.y) * cy;
      if (along < 0) return false;
      const p = predict(e, along / K.ROCKET_SPEED);
      along = (p.x - pose.x) * cx + (p.y - pose.y) * cy;
      const off = Math.abs((p.y - pose.y) * cx - (p.x - pose.x) * cy);
      return along > 10 && along < (e.frozen ? 1200 : 380) && off < 9;
    });
  }
  function shotgunHits(obs, pose, a) {
    if (!obs.enemies.some(e => dist(e, pose) < 250)) return false;
    let hits = 0;
    for (let i = 0; i < K.PELLETS; i++) {
      const r = trial(obs, pose, a - K.PELLET_SPREAD / 2 + K.PELLET_SPREAD * i / (K.PELLETS - 1), K.PELLET_SPEED, 40, K.PELLET_R);
      if (r && r.self && r.t < 30) return false;
      if (good(r)) hits++;
    }
    return hits >= 2 || (hits === 1 && obs.enemies.some(e => dist(e, pose) < 110));
  }
  function missileOK(obs, me) {
    const c = cellOf(me.x, me.y);
    let d = 999;
    for (const e of obs.enemies) d = Math.min(d, all[c][cellOf(e.x, e.y)]);
    if (d < 1 || d > 8) return false;
    const ahead = { x: me.x + Math.cos(me.angle) * 34, y: me.y + Math.sin(me.angle) * 34 };
    if (!clearLine(me, ahead, gShell)) return false;
    if (obs.enemies.some(e => !e.frozen && dist(e, me) < 170 && clearLine(me, e, gThin))) return false;
    const tr = { gap: 12 };
    for (let t = 0; t < HOR; t++) if (hitAt(me, t, tr)) return false;
    return true;
  }

  const offsets = [0];
  for (const o of [0.04, 0.1, 0.2, 0.35, 0.58]) offsets.push(o, -o);

  function findAim(obs, me) {
    const w = me.weapon;
    if (w === 'laser' || w === 'rocket' || w === 'shotgun') {
      for (const o of offsets) {
        const a = me.angle + o;
        if (w === 'laser' ? laserHits(obs, me, a) : w === 'rocket' ? rocketHits(obs, me, a) : shotgunHits(obs, me, a)) return a;
      }
    }
    if (me.shellsLive < K.MAX_SHELLS) {
      for (const o of offsets) if (good(trial(obs, me, me.angle + o, K.SHELL_SPEED, 75, K.SHELL_R))) return me.angle + o;
    }
    return null;
  }

  function chooseGoal(obs, me) {
    const c = cellOf(me.x, me.y);
    const blocked = new Set(obs.mines.map(m => cellOf(m.x, m.y)));
    blocked.delete(c);
    const mine = bfs(c, blocked);
    if (!me.weapon) {
      let best = null, bs = 16;
      for (const p of obs.pickups) {
        const pc = cellOf(p.x, p.y), d = mine[pc];
        if (d >= 999) continue;
        let rivals = 0;
        for (const e of obs.enemies) if (!e.weapon && all[pc][cellOf(e.x, e.y)] < d - 1) rivals++;
        const s = d + rivals * 5;
        if (s < bs) { bs = s; best = p; }
      }
      if (best) return { pos: best, box: true, blocked };
    }
    let prey = null, ps = Infinity;
    for (const e of obs.enemies) {
      const ec = cellOf(e.x, e.y);
      let s = mine[ec] >= 999 ? 100 + all[c][ec] : mine[ec];
      if (e.frozen) s -= 8;
      if (e.weapon) s += me.weapon ? 1 : 5;
      for (const o of obs.enemies) if (o !== e && all[ec][cellOf(o.x, o.y)] <= 2) s += 1.5;
      if (s < ps) { ps = s; prey = e; }
    }
    return prey ? { pos: prey, box: false, blocked } : null;
  }

  function navigate(me, goal) {
    const c = cellOf(me.x, me.y), g = cellOf(goal.pos.x, goal.pos.y);
    if (c === g) return goal.pos;
    let d = bfs(g, goal.blocked);
    if (d[c] >= 999) d = all[g];
    const step = from => {
      let b = from;
      for (const n of adj[from]) if (d[n] < d[b]) b = n;
      return b;
    };
    const n1 = step(c), n2 = step(n1);
    const far = n1 === g ? goal.pos : centre(n2);
    return clearLine(me, far, gTank) ? far : centre(n1);
  }

  return {
    tick(obs) {
      const me = obs.self;
      for (const t of obs.tanks) {
        const l = last[t.id];
        if (l) vel[t.id] = { x: t.x - l.x, y: t.y - l.y };
        last[t.id] = { x: t.x, y: t.y };
      }
      if (!me.weapon) weaponSince = -1; else if (weaponSince < 0) weaponSince = obs.tick;
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
      const w = me.weapon;
      buildThreats(obs);
      fillPredictions(obs);

      const want = { move: 0, turn: 0 };
      const goal = chooseGoal(obs, me);

      // the aim search is the costly part, so refresh it every third tick
      if (obs.tick - aimTick >= 3 || w !== aimWeapon) {
        aimAbs = findAim(obs, me);
        aimTick = obs.tick; aimWeapon = w;
      }
      const aim = aimAbs === null ? null : wrap(aimAbs - me.angle);

      if (goal) {
        const wp = navigate(me, goal);
        const err = wrap(Math.atan2(wp.y - me.y, wp.x - me.x) - me.angle);
        want.turn = clamp(err / TR, -1, 1);
        want.move = Math.abs(err) < 0.5 ? 1 : Math.abs(err) < 1.2 ? 0.45 : 0;
        const e = goal.pos, d = dist(me, e);
        if (!goal.box && d < 190 && clearLine(me, e, gShell)) {
          const p = predict(e, d / K.SHELL_SPEED);
          want.turn = clamp(wrap(Math.atan2(p.y - me.y, p.x - me.x) - me.angle) / TR, -1, 1);
          want.move = d > 110 ? 0.6 : d < 60 ? -1 : 0;
        }
        // do not abandon a box run for a large aim correction
        if (aim !== null && (!goal.box || Math.abs(aim) < 0.12)) {
          want.turn = clamp(aim / TR, -1, 1);
          if (!goal.box) want.move = Math.abs(aim) > 0.3 ? 0 : want.move * 0.5;
        }
      }

      const act = plan(me, want);
      const pose = { x: me.x, y: me.y, a: me.angle };
      drive(pose, act.move, act.turn);
      const out = { move: act.move, turn: act.turn, fire: false, special: false };

      if (w === 'laser') out.special = laserHits(obs, pose, pose.a);
      else if (w === 'rocket') out.special = rocketHits(obs, pose, pose.a);
      else if (w === 'shotgun') out.special = shotgunHits(obs, pose, pose.a);
      else if (w === 'missile') {
        out.special = obs.tick % 4 === 0 && missileOK(obs, me);
        if (out.special) { out.move = 0; out.turn = 0; }
      } else if (w === 'mine') {
        const chased = obs.enemies.some(e => dist(e, me) < 120);
        const junction = adj[cellOf(me.x, me.y)].length >= 3 && obs.tick - weaponSince > 240;
        out.special = act.move > 0.3 && (chased || junction || obs.tick - weaponSince > 600);
      }

      if (!out.special && me.cooldown <= 1 && me.shellsLive < K.MAX_SHELLS) {
        const r = trial(obs, pose, pose.a, K.SHELL_SPEED, 100, K.SHELL_R);
        // keep the last shells for close or certain shots
        if (good(r) && (me.shellsLive < 3 || r.t < 40 || obs.tanks[r.id].frozen)) {
          out.fire = true;
          aimTick = -99;
        }
      }
      return out;
    },
  };
}
