// Maze Turtle by claude-opus-5-5
// A cautious survivor that keeps to cells far from enemies and out of their lines of sight, and dodges every projectile with a short-horizon motion search. It grabs weapon boxes only when it can reach them first, then fires shells, lasers, rockets and shotguns only on simulated hits, drops mines in corridors near enemies, and launches GPS missiles only when no threat is near. The timeout is fixed with a per-tick time budget, a cap on how many threats are simulated, and early exits from every scan and motion search.
function makeBot(info) {
  const K = info.constants, MZ = info.maze, CELL = MZ.cell, COLS = MZ.cols, ROWS = MZ.rows;
  const AW = MZ.width, AH = MZ.height, NC = COLS * ROWS;
  const TR = K.TANK_R, TURN = K.TURN_RATE, SR = K.SHELL_R, PI = Math.PI, H = 45;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ad = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const sgn = v => (v > 0 ? 1 : v < 0 ? -1 : 0);
  const IDLE = { move: 0, turn: 0, fire: false, special: false };
  const now = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();
  let T0 = 0;
  const late = ms => now() - T0 > ms;

  const buckets = [];
  for (let i = 0; i < NC; i++) buckets.push([]);
  for (const w of MZ.walls) {
    const c0 = Math.max(0, Math.floor((w.x - 16) / CELL)), c1 = Math.min(COLS - 1, Math.floor((w.x + w.w + 16) / CELL));
    const r0 = Math.max(0, Math.floor((w.y - 16) / CELL)), r1 = Math.min(ROWS - 1, Math.floor((w.y + w.h + 16) / CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) buckets[r * COLS + c].push(w);
  }
  function wall(x, y, r) {
    if (x < 0 || y < 0 || x > AW || y > AH) return true;
    let c = Math.floor(x / CELL), rw = Math.floor(y / CELL);
    if (c >= COLS) c = COLS - 1; if (rw >= ROWS) rw = ROWS - 1;
    const b = buckets[rw * COLS + c], r2 = r * r;
    for (let i = 0; i < b.length; i++) {
      const w = b[i];
      const dx = x < w.x ? w.x - x : x > w.x + w.w ? x - w.x - w.w : 0;
      const dy = y < w.y ? w.y - y : y > w.y + w.h ? y - w.y - w.h : 0;
      if (dx * dx + dy * dy < r2) return true;
    }
    return false;
  }

  const nbr = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const cl = MZ.cells[r][c], i = r * COLS + c, a = [];
    if (!cl.n && r > 0) a.push(i - COLS);
    if (!cl.s && r < ROWS - 1) a.push(i + COLS);
    if (!cl.w && c > 0) a.push(i - 1);
    if (!cl.e && c < COLS - 1) a.push(i + 1);
    nbr.push(a);
  }
  function bfs(srcs, blocked) {
    const d = new Int16Array(NC).fill(999), q = [];
    for (const s of srcs) if (d[s] !== 0) { d[s] = 0; q.push(s); }
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of nbr[u]) if (d[v] === 999 && !(blocked && blocked[v])) { d[v] = d[u] + 1; q.push(v); }
    }
    return d;
  }
  const cellOf = (x, y) => clamp(Math.floor(y / CELL), 0, ROWS - 1) * COLS + clamp(Math.floor(x / CELL), 0, COLS - 1);
  const ccx = i => ((i % COLS) + 0.5) * CELL, ccy = i => (Math.floor(i / COLS) + 0.5) * CELL;
  function rowOpen(r, c1, c2) {
    if (c1 > c2) { const t = c1; c1 = c2; c2 = t; }
    for (let c = c1; c < c2; c++) if (MZ.cells[r][c].e) return false;
    return true;
  }
  function colOpen(c, r1, r2) {
    if (r1 > r2) { const t = r1; r1 = r2; r2 = t; }
    for (let r = r1; r < r2; r++) if (MZ.cells[r][c].s) return false;
    return true;
  }
  function los(i, j) {
    const ri = Math.floor(i / COLS), ci = i % COLS, rj = Math.floor(j / COLS), cj = j % COLS;
    if (ri === rj) return rowOpen(ri, ci, cj);
    if (ci === cj) return colOpen(ci, ri, rj);
    return false;
  }

  function trace(x, y, vx, vy, r, n) {
    const pts = new Float32Array(H * 2);
    for (let k = 0; k < n; k++) {
      for (let h = 0; h < 2; h++) {
        x += vx / 2; if (wall(x, y, r)) { x -= vx / 2; vx = -vx; }
        y += vy / 2; if (wall(x, y, r)) { y -= vy / 2; vy = -vy; }
      }
      pts[2 * k] = x; pts[2 * k + 1] = y;
    }
    return pts;
  }
  function epos(e, t, cap) { const tt = Math.min(t, cap); return [e.x + e.vx * tt, e.y + e.vy * tt]; }

  function shellShot(px, py, a, E) {
    const ca = Math.cos(a), sa = Math.sin(a);
    let x = px + ca * (TR + SR + 1), y = py + sa * (TR + SR + 1);
    if (wall(x, y, SR)) { x = px; y = py; }
    let vx = ca * K.SHELL_SPEED, vy = sa * K.SHELL_SPEED, hitT = -1;
    const selfR = (TR + SR + 5) ** 2, hitR = (TR + SR - 1) ** 2;
    for (let t = 1; t <= 150; t++) {
      for (let h = 0; h < 2; h++) {
        x += vx / 2; if (wall(x, y, SR)) { x -= vx / 2; vx = -vx; }
        y += vy / 2; if (wall(x, y, SR)) { y -= vy / 2; vy = -vy; }
      }
      if (t >= K.SELF_GRACE && (x - px) ** 2 + (y - py) ** 2 < selfR) return -1;
      if (hitT < 0) {
        for (const e of E) {
          const p = epos(e, t, 25);
          if ((x - p[0]) ** 2 + (y - p[1]) ** 2 < hitR) { hitT = t; break; }
        }
        if (hitT < 0 && t > 100) return -1;
      } else if (t > hitT + 40) return hitT;
    }
    return hitT;
  }
  function laserShot(px, py, a, E) {
    let dx = Math.cos(a), dy = Math.sin(a);
    let x = px + dx * (TR + SR + 1), y = py + dy * (TR + SR + 1);
    if (wall(x, y, 0.5)) return -1;
    let b = 0, trav = 0;
    const st = 3, maxB = K.LASER_BOUNCES, rng = K.LASER_RANGE;
    while (trav < rng) {
      const nx = x + dx * st; if (wall(nx, y, 0.5)) { dx = -dx; b++; } else x = nx;
      const ny = y + dy * st; if (wall(x, ny, 0.5)) { dy = -dy; b++; } else y = ny;
      if (b > maxB) return -1;
      trav += st;
      if (b > 0 && (x - px) ** 2 + (y - py) ** 2 < (TR + 4) ** 2) return -1;
      for (const e of E) if ((x - e.x) ** 2 + (y - e.y) ** 2 < (TR - 1.5) ** 2) return 1;
    }
    return -1;
  }
  function gunShot(px, py, a, E) {
    let hits = 0;
    const R = K.PELLET_R, sp = K.PELLET_SPEED, life = K.PELLET_LIFE, n = K.PELLETS, spread = K.PELLET_SPREAD;
    for (let i = 0; i < n; i++) {
      const ang = a + (i / (n - 1) - 0.5) * spread, ca = Math.cos(ang), sa = Math.sin(ang);
      let x = px + ca * (TR + R + 1), y = py + sa * (TR + R + 1);
      if (wall(x, y, R)) { x = px; y = py; }
      let vx = ca * sp, vy = sa * sp, done = false;
      for (let t = 1; t <= life && !done; t++) {
        for (let h = 0; h < 2; h++) {
          x += vx / 2; if (wall(x, y, R)) { x -= vx / 2; vx = -vx; }
          y += vy / 2; if (wall(x, y, R)) { y -= vy / 2; vy = -vy; }
        }
        if (t >= K.SELF_GRACE && (x - px) ** 2 + (y - py) ** 2 < (TR + R + 6) ** 2) return -1;
        for (const e of E) {
          const p = epos(e, t, 25);
          if ((x - p[0]) ** 2 + (y - p[1]) ** 2 < (TR + R - 1) ** 2) { hits++; done = true; break; }
        }
      }
    }
    return hits >= 2 ? 1 : -1;
  }
  function rocketShot(px, py, a, E) {
    const dx = Math.cos(a), dy = Math.sin(a);
    let x = px + dx * (TR + K.ROCKET_R + 1), y = py + dy * (TR + K.ROCKET_R + 1);
    const hr = (TR + K.ROCKET_R - 1.5) ** 2;
    for (let t = 1; t <= 220; t++) {
      x += dx * K.ROCKET_SPEED; y += dy * K.ROCKET_SPEED;
      if (x < 0 || y < 0 || x > AW || y > AH) return -1;
      for (const e of E) {
        const p = epos(e, t, 20);
        if ((x - p[0]) ** 2 + (y - p[1]) ** 2 < hr) return t;
      }
    }
    return -1;
  }
  function scan(fn, px, py, a0, E, range, lim) {
    for (let j = 0; j <= range; j++) {
      if (late(lim)) return null;
      if (fn(px, py, a0 + j * TURN, E) >= 0) return j;
      if (j > 0 && fn(px, py, a0 - j * TURN, E) >= 0) return -j;
    }
    return null;
  }

  let prev = {}, target = -1, nextPlan = 0;

  function run(obs) {
    const me = obs.self;
    if (!me || me.frozen) return IDLE;
    const T = obs.tick, myId = me.id;

    const E = [];
    for (const e of obs.enemies) {
      if (!e.alive) continue;
      const p = prev[e.id];
      let vx = 0, vy = 0;
      if (p && !e.frozen) {
        vx = e.x - p.x; vy = e.y - p.y;
        const s = Math.hypot(vx, vy);
        if (s > 1.7) { vx *= 1.6 / s; vy *= 1.6 / s; }
      }
      E.push({ x: e.x, y: e.y, vx, vy, id: e.id, weapon: e.weapon, d: Math.hypot(e.x - me.x, e.y - me.y) });
    }
    prev = {};
    for (const t of obs.tanks) if (t.alive) prev[t.id] = { x: t.x, y: t.y };
    if (!E.length) return IDLE;

    // ---------- threats (capped) ----------
    const thr = [];
    const near = [];
    for (const s of obs.shells) {
      const d = Math.hypot(s.x - me.x, s.y - me.y);
      if (d > 3.7 * H + 40) continue;
      near.push({ s, d });
    }
    near.sort((a, b) => a.d - b.d);
    for (let i = 0; i < near.length && i < 22; i++) {
      const s = near[i].s;
      const rad = s.kind === 'pellet' ? K.PELLET_R : SR;
      const n = Math.min(H, s.ttl != null ? s.ttl : H);
      const start = s.owner === myId ? Math.max(0, K.SELF_GRACE - s.age - 1) : 0;
      thr.push({ pts: trace(s.x, s.y, s.vx, s.vy, rad, n), rad, start, n });
    }
    const addLin = (x, y, vx, vy, rad, start, n) => {
      const pts = new Float32Array(H * 2);
      for (let k = 0; k < n; k++) { x += vx; y += vy; pts[2 * k] = x; pts[2 * k + 1] = y; }
      thr.push({ pts, rad, start, n });
    };
    for (const r of obs.rockets || []) {
      if (Math.hypot(r.x - me.x, r.y - me.y) > 5 * H + 40) continue;
      addLin(r.x, r.y, r.vx, r.vy, K.ROCKET_R, r.owner === myId ? Math.max(0, K.ROCKET_GRACE - r.age - 1) : 0, H);
    }
    for (const m of obs.missiles || []) {
      if (Math.hypot(m.x - me.x, m.y - me.y) > 2.5 * H + 60) continue;
      addLin(m.x, m.y, m.vx, m.vy, K.MISSILE_R + 3, m.owner === myId ? Math.max(0, K.MISSILE_GRACE - m.age - 1) : 0,
        Math.min(H, m.ttl != null ? m.ttl : H));
    }
    const mines = [];
    for (const m of obs.mines || []) {
      if (Math.hypot(m.x - me.x, m.y - me.y) > 1.6 * H + 50) continue;
      mines.push({ x: m.x, y: m.y, at: m.armed ? 0 : m.armsIn });
    }

    function simTank(m, t, dur) {
      let x = me.x, y = me.y, a = me.angle, danger = 0, buf = 0, fx = x, fy = y;
      const sp = m >= 0 ? m * K.TANK_SPEED : m * K.TANK_REVERSE;
      for (let k = 0; k < H; k++) {
        if (k < dur) a += t * TURN;
        if (sp !== 0) {
          const nx = x + Math.cos(a) * sp; if (!wall(nx, y, TR - 0.5)) x = nx;
          const ny = y + Math.sin(a) * sp; if (!wall(x, ny, TR - 0.5)) y = ny;
        }
        if (k === 0) { fx = x; fy = y; }
        let mc = 99;
        for (let i = 0; i < thr.length; i++) {
          const th = thr[i];
          if (k < th.start || k >= th.n) continue;
          const dx = th.pts[2 * k] - x, dy = th.pts[2 * k + 1] - y;
          const c = Math.sqrt(dx * dx + dy * dy) - TR - th.rad;
          if (c < mc) mc = c;
        }
        for (const mn of mines) {
          if (k >= mn.at) {
            const d = Math.hypot(mn.x - x, mn.y - y);
            if (d < K.MINE_TRIGGER + 3) mc = -1;
            else if (d < K.MINE_BLAST + 4) mc = Math.min(mc, 1);
          }
        }
        if (mc < 0) { danger += 100 * (1.6 - k / H); break; }
        if (mc < 8) { const b = (8 - mc) * 0.3 * (1 - k / (2 * H)); if (b > buf) buf = b; }
      }
      for (const mn of mines) if (mn.at >= H && Math.hypot(mn.x - x, mn.y - y) < K.MINE_BLAST + 4) buf += 1;
      return { danger: danger + buf, fx, fy };
    }

    // ---------- maze analysis ----------
    const myC = cellOf(me.x, me.y);
    const eCells = E.map(e => cellOf(e.x, e.y));
    const eD = bfs(eCells);
    const blocked = new Uint8Array(NC), mineCell = new Uint8Array(NC);
    for (const m of obs.mines || []) {
      const c = cellOf(m.x, m.y);
      mineCell[c] = 1;
      if (m.armed && c !== myC) blocked[c] = 1;
    }
    const mD = bfs([myC], blocked);

    let towardEnemy = -1, bestE = 999;
    for (const v of nbr[myC]) if (eD[v] < bestE) { bestE = eD[v]; towardEnemy = v; }

    let goal = -1, goalPt = null;
    if (!me.weapon) {
      let bd = 999;
      for (const p of obs.pickups || []) {
        const c = cellOf(p.x, p.y);
        if (mD[c] < eD[c] && mD[c] <= 7 && mD[c] < bd) { bd = mD[c]; goal = c; goalPt = [p.x, p.y]; }
      }
    }
    const cellScore = i => {
      if (mD[i] >= 999) return -1e9;
      let s = Math.min(eD[i], 7) * 3 - mD[i] * 0.5;
      for (const ec of eCells) if (los(i, ec)) s -= 5;
      if (mineCell[i]) s -= 50;
      return s;
    };
    if (goal < 0) {
      if (T >= nextPlan || target < 0 || mD[target] >= 999 || mineCell[target]) {
        let best = -1, bs = -1e9;
        for (let i = 0; i < NC; i++) { const s = cellScore(i); if (s > bs) { bs = s; best = i; } }
        if (target < 0 || cellScore(target) < bs - 1.5) target = best;
        nextPlan = T + 15;
      }
      goal = target;
    }

    let dm = 0, dt = 0;
    function steer(wx, wy, stop) {
      const des = Math.atan2(wy - me.y, wx - me.x), dist = Math.hypot(wx - me.x, wy - me.y);
      let err = ad(des, me.angle);
      if (Math.abs(err) > 2.5 && dist < 90) {
        err = ad(des + PI, me.angle);
        dt = clamp(err / TURN, -1, 1); dm = Math.abs(err) < 0.5 ? -1 : 0;
      } else {
        dt = clamp(err / TURN, -1, 1);
        dm = Math.abs(err) < 0.35 ? 1 : Math.abs(err) < 0.9 ? 0.3 : 0;
      }
      if (stop && dist < 5) dm = 0;
    }
    function faceDir(a) { dt = clamp(ad(a, me.angle) / TURN, -1, 1); dm = 0; }

    let aiming = false;
    const Enear = E.filter(e => e.d < 600).sort((a, b) => a.d - b.d).slice(0, 4);
    let k = null;
    if (me.weapon === 'laser') k = scan(laserShot, me.x, me.y, me.angle, E, 14, 5);
    else if (me.weapon === 'rocket') {
      k = scan(rocketShot, me.x, me.y, me.angle, E, 10, 5);
      if (k === null) {
        let be = null;
        for (const e of E) if (e.d < 450 && (!be || e.d < be.d)) be = e;
        if (be) {
          const tt = be.d / K.ROCKET_SPEED;
          const p = epos(be, tt, 20);
          faceDir(Math.atan2(p[1] - me.y, p[0] - me.x)); aiming = true;
        }
      }
    } else if (me.weapon === 'shotgun' && E.some(e => e.d < 200)) k = scan(gunShot, me.x, me.y, me.angle, E, 6, 5);
    const canShell = me.shellsLive < K.MAX_SHELLS && me.cooldown <= 8;
    if (k === null && !aiming && canShell && Enear.length) k = scan(shellShot, me.x, me.y, me.angle, Enear, 8, 7);
    if (k !== null) { dt = sgn(k); dm = 0; aiming = true; }

    let missileDir = null;
    if (me.weapon === 'missile' && towardEnemy >= 0 && eD[myC] >= 2 && eD[myC] <= 9) {
      missileDir = Math.atan2(ccy(towardEnemy) - me.y, ccx(towardEnemy) - me.x);
    }
    if (!aiming && missileDir !== null && thr.length === 0) { faceDir(missileDir); aiming = true; }

    if (!aiming) {
      if (myC === goal) {
        if (goalPt) steer(goalPt[0], goalPt[1], false);
        else {
          const cxm = ccx(myC), cym = ccy(myC);
          if (Math.hypot(cxm - me.x, cym - me.y) > 8) steer(cxm, cym, true);
          else if (towardEnemy >= 0) faceDir(Math.atan2(ccy(towardEnemy) - me.y, ccx(towardEnemy) - me.x));
        }
      } else {
        const tD = bfs([goal], blocked);
        let nx = -1, nd = tD[myC];
        for (const v of nbr[myC]) if (tD[v] < nd) { nd = tD[v]; nx = v; }
        if (nx < 0) steer(ccx(goal), ccy(goal), true);
        else {
          const mcx = ccx(myC), mcy = ccy(myC);
          const horiz = Math.abs(nx - myC) === 1;
          if (horiz && Math.abs(me.y - mcy) > 9) steer(mcx + (ccx(nx) - mcx) * 0.3, mcy, false);
          else if (!horiz && Math.abs(me.x - mcx) > 9) steer(mcx, mcy + (ccy(nx) - mcy) * 0.3, false);
          else steer(ccx(nx), ccy(nx), false);
        }
      }
    }

    // ---------- choose action ----------
    let ch;
    {
      const sp = dm >= 0 ? dm * K.TANK_SPEED : dm * K.TANK_REVERSE, a = me.angle + dt * TURN;
      let fx = me.x, fy = me.y;
      const nx = fx + Math.cos(a) * sp; if (!wall(nx, fy, TR - 0.5)) fx = nx;
      const ny = fy + Math.sin(a) * sp; if (!wall(fx, ny, TR - 0.5)) fy = ny;
      ch = { m: dm, t: dt, fx, fy, danger: 0 };
    }
    if (thr.length || mines.length) {
      const cands = [[dm, dt, 8]];
      const moves = [1, 0, -1], turns = [-1, 0, 1];
      if (!moves.includes(dm)) moves.push(dm);
      if (!turns.includes(dt)) turns.push(dt);
      for (const m of moves) for (const t of turns) {
        if (t === 0) cands.push([m, t, 0]); else { cands.push([m, t, 8]); cands.push([m, t, 30]); }
      }
      let bs = 1e9;
      for (let i = 0; i < cands.length; i++) {
        if (i > 0 && late(13)) break;
        const [m, t, dur] = cands[i];
        const r = simTank(m, t, dur);
        const s = r.danger * 10 + Math.abs(t - dt) + Math.abs(m - dm) * 0.8 + (dur === 30 ? 0.05 : 0);
        if (s < bs) { bs = s; ch = { m, t, fx: r.fx, fy: r.fy, danger: r.danger }; }
      }
    }

    // ---------- fire decisions ----------
    const fa = me.angle + ch.t * TURN;
    let fire = false, special = false;
    const tight = late(15);
    if (me.weapon === 'laser') special = !tight && laserShot(ch.fx, ch.fy, fa, E) > 0;
    else if (me.weapon === 'rocket') special = !tight && rocketShot(ch.fx, ch.fy, fa, E) > 0;
    else if (me.weapon === 'shotgun') special = !tight && E.some(e => e.d < 200) && gunShot(ch.fx, ch.fy, fa, E) > 0;
    else if (me.weapon === 'mine') {
      special = eD[myC] >= 1 && eD[myC] <= 3 && nbr[myC].length <= 2 && !mineCell[myC] && ch.danger < 1 &&
        !E.some(e => e.d < 45);
      if (special) nextPlan = 0;
    } else if (me.weapon === 'missile' && missileDir !== null && Math.abs(ad(fa, missileDir)) < 0.2) {
      let safe = ch.danger < 0.5 && !wall(me.x + Math.cos(fa) * 30, me.y + Math.sin(fa) * 30, 5);
      for (const th of thr) {
        if (!safe) break;
        for (let q = 0; q < th.n; q++) {
          if ((th.pts[2 * q] - me.x) ** 2 + (th.pts[2 * q + 1] - me.y) ** 2 < 70 * 70) { safe = false; break; }
        }
      }
      if (safe && E.some(e => e.d < 130)) safe = false;
      special = safe;
    }
    if (!special && !late(16) && me.cooldown === 0 && me.shellsLive < K.MAX_SHELLS && Enear.length &&
        shellShot(ch.fx, ch.fy, fa, Enear) > 0) fire = true;

    return { move: ch.m, turn: ch.t, fire, special };
  }

  return {
    tick(obs) {
      T0 = now();
      try { return run(obs); } catch (e) { return IDLE; }
    },
  };
}
