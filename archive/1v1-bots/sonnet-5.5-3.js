// Siege Engine by claude-sonnet-5-5
// A mid-range area-denial bot that holds roomy positions and lays long-lived ricochet crossfire into the enemy's neighbourhood, taking direct bank shots when they appear. Every move and shot is vetted by a depth-first survival search that must find an escape route through all predicted shell paths.
function makeBot(info) {
  const C = info.constants, M = info.maze;
  const TR = C.TANK_R, SR = C.SHELL_R, TURN = C.TURN_RATE, HIT = TR + SR;
  const CS = M.cell, COLS = M.cols, ROWS = M.rows;
  const H = 90, SEG = 6;
  const BS = 32, BW = Math.ceil(M.width / BS), BH = Math.ceil(M.height / BS);
  const buckets = [];
  for (let j = 0; j < BH; j++) for (let i = 0; i < BW; i++) {
    buckets.push(M.walls.filter(w =>
      w.x - 14 < (i + 1) * BS && w.x + w.w + 14 > i * BS &&
      w.y - 14 < (j + 1) * BS && w.y + w.h + 14 > j * BS));
  }
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const near = (x, y) => buckets[clamp(y / BS | 0, 0, BH - 1) * BW + clamp(x / BS | 0, 0, BW - 1)];

  function hitWall(x, y) {
    if (x < 0 || y < 0 || x > M.width || y > M.height) return true;
    const list = near(x, y);
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const dx = x - clamp(x, w.x, w.x + w.w), dy = y - clamp(y, w.y, w.y + w.h);
      if (dx * dx + dy * dy < SR * SR) return true;
    }
    return false;
  }
  function stepShell(s) {
    const nx = s.x + s.vx * 0.5;
    if (hitWall(nx, s.y)) s.vx = -s.vx; else s.x = nx;
    const ny = s.y + s.vy * 0.5;
    if (hitWall(s.x, ny)) s.vy = -s.vy; else s.y = ny;
  }
  function stepTank(p, move, turn) {
    const a = p.a + turn * TURN;
    const sp = move >= 0 ? move * C.TANK_SPEED : move * C.TANK_REVERSE;
    let x = p.x + Math.cos(a) * sp, y = p.y + Math.sin(a) * sp;
    const list = near(x, y);
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const cx = clamp(x, w.x, w.x + w.w), cy = clamp(y, w.y, w.y + w.h);
      const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
      if (d2 < TR * TR && d2 > 1e-9) {
        const d = Math.sqrt(d2);
        x = cx + dx / d * TR; y = cy + dy / d * TR;
      }
    }
    return { x, y, a };
  }

  function hazard(x, y, vx, vy, age, ttl, mine) {
    const s = { x, y, vx, vy };
    const n = Math.max(0, Math.min(H, ttl));
    const p = new Float64Array(n * 4);
    for (let k = 0; k < n; k++) {
      stepShell(s); p[k * 4] = s.x; p[k * 4 + 1] = s.y;
      stepShell(s); p[k * 4 + 2] = s.x; p[k * 4 + 3] = s.y;
    }
    return { p, n, skip: mine ? Math.max(0, C.SELF_GRACE - age) : 0 };
  }
  function muzzle(x, y, a) {
    const d = TR + SR + 1;
    let sx = x + Math.cos(a) * d, sy = y + Math.sin(a) * d;
    if (hitWall(sx, sy)) { sx = x; sy = y; }
    return { x: sx, y: sy, vx: Math.cos(a) * C.SHELL_SPEED, vy: Math.sin(a) * C.SHELL_SPEED };
  }

  // k is the 1-based future tick
  function safeAt(p, k, hz, margin) {
    const r = HIT + margin, r2 = r * r;
    for (let i = 0; i < hz.length; i++) {
      const h = hz[i];
      if (k > h.n || k <= h.skip) continue;
      const j = (k - 1) * 4;
      let dx = h.p[j] - p.x, dy = h.p[j + 1] - p.y;
      if (dx * dx + dy * dy < r2) return false;
      dx = h.p[j + 2] - p.x; dy = h.p[j + 3] - p.y;
      if (dx * dx + dy * dy < r2) return false;
    }
    return true;
  }

  const ACTS = [[1, 0], [1, 1], [1, -1], [-1, 0], [-1, 1], [-1, -1], [0, 0], [0, 1], [0, -1]];
  // depth-first search for an escape route after taking `first`; returns ticks survived
  function survive(me, first, hz, margin) {
    const start = stepTank(me, first[0], first[1]);
    if (!safeAt(start, 1, hz, margin)) return 0;
    const seen = new Set();
    let best = 1, nodes = 220;
    function dfs(p, k, prev) {
      if (k > best) best = k;
      if (k >= H) return true;
      for (let n = -1; n < 9; n++) {
        const i = n < 0 ? prev : n;
        if (n === prev) continue;
        if (nodes-- <= 0) return false;
        let q = p, t = k, ok = true;
        for (let s = 0; s < SEG && t < H; s++) {
          q = stepTank(q, ACTS[i][0], ACTS[i][1]); t++;
          if (!safeAt(q, t, hz, margin)) { ok = false; break; }
        }
        if (!ok) { if (t - 1 > best) best = t - 1; continue; }
        const key = ((q.x / 4) | 0) + "," + ((q.y / 4) | 0) + "," + Math.round(q.a * 4) + "," + t;
        if (seen.has(key)) continue;
        seen.add(key);
        if (dfs(q, t, i)) return true;
      }
      return false;
    }
    dfs(start, 1, 0);
    return best;
  }

  const cellOf = (x, y) => clamp(y / CS | 0, 0, ROWS - 1) * COLS + clamp(x / CS | 0, 0, COLS - 1);
  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const w = M.cells[r][c], i = r * COLS + c, l = [];
    if (!w.n && r > 0) l.push(i - COLS);
    if (!w.s && r < ROWS - 1) l.push(i + COLS);
    if (!w.w && c > 0) l.push(i - 1);
    if (!w.e && c < COLS - 1) l.push(i + 1);
    adj.push(l);
  }
  function bfs(from) {
    const d = new Array(COLS * ROWS).fill(99), prev = new Array(COLS * ROWS).fill(-1), q = [from];
    d[from] = 0;
    for (let h = 0; h < q.length; h++) for (const n of adj[q[h]]) {
      if (d[n] > d[q[h]] + 1) { d[n] = d[q[h]] + 1; prev[n] = q[h]; q.push(n); }
    }
    return { d, prev };
  }
  const centre = i => ({ x: (i % COLS + 0.5) * CS, y: (Math.floor(i / COLS) + 0.5) * CS });
  function lineClear(x0, y0, x1, y1) {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4);
    for (let i = 1; i < n; i++) {
      if (hitWall(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n)) return false;
    }
    return true;
  }

  let lastEnemy = null, vel = { x: 0, y: 0 }, goal = -1, lastFire = -99;

  // evaluate a shot from pose p; enemy predicted both stationary and moving
  function evalShot(p, path, eDist, len) {
    const s = muzzle(p.x, p.y, p.a);
    let hitStill = 0, hitMove = 0, denial = 0;
    for (let k = 1; k <= len; k++) {
      for (let h = 0; h < 2; h++) {
        stepShell(s);
        const e = path[Math.min(k, path.length - 1)];
        if (!hitStill) {
          const dx = s.x - path[0].x, dy = s.y - path[0].y;
          if (dx * dx + dy * dy < (HIT - 1.5) * (HIT - 1.5)) hitStill = k;
        }
        if (!hitMove) {
          const dx = s.x - e.x, dy = s.y - e.y;
          if (dx * dx + dy * dy < (HIT - 1.5) * (HIT - 1.5)) hitMove = k;
        }
        if (k > C.SELF_GRACE && k < 40) {
          const dx = s.x - p.x, dy = s.y - p.y;
          // would come straight back at us
          if (dx * dx + dy * dy < HIT * HIT) return { score: 0, hit: 0, denial: 0 };
        }
      }
      if (hitStill && hitMove) break;
      if (k % 3 === 0) {
        const d = eDist[cellOf(s.x, s.y)];
        if (d < 3) denial += 3 * (d === 0 ? 1 : d === 1 ? 0.45 : 0.12) * Math.exp(-k / 120);
      }
    }
    let score = 0, hit = 0;
    if (hitStill) { score += 600 * Math.exp(-hitStill / 90); hit = hitStill; }
    if (hitMove) { score += 700 * Math.exp(-hitMove / 90); hit = hit ? Math.min(hit, hitMove) : hitMove; }
    return { score: score + denial, hit, denial };
  }

  return {
    tick(obs) {
      const me = { x: obs.self.x, y: obs.self.y, a: obs.self.angle };
      const en = obs.enemy;
      if (lastEnemy) vel = { x: en.x - lastEnemy.x, y: en.y - lastEnemy.y };
      lastEnemy = { x: en.x, y: en.y };

      const path = [{ x: en.x, y: en.y }];
      let ep = { x: en.x, y: en.y };
      const evx = vel.x, evy = vel.y;
      for (let k = 1; k <= 35; k++) {
        const nx = ep.x + evx, ny = ep.y + evy;
        const cell = M.cells[clamp(ep.y / CS | 0, 0, ROWS - 1)][clamp(ep.x / CS | 0, 0, COLS - 1)];
        const lx = ep.x % CS, ly = ep.y % CS, m = TR + C.WALL / 2;
        const bx = (cell.w && evx < 0 && lx + evx < m) || (cell.e && evx > 0 && lx + evx > CS - m);
        const by = (cell.n && evy < 0 && ly + evy < m) || (cell.s && evy > 0 && ly + evy > CS - m);
        ep = { x: bx ? ep.x : nx, y: by ? ep.y : ny };
        path.push(ep);
      }

      const hz = obs.shells.map(s => hazard(s.x, s.y, s.vx, s.vy, s.age, s.ttl, s.mine));
      const m = muzzle(en.x, en.y, en.angle);
      const virt = hazard(m.x, m.y, m.vx, m.vy, 0, 60, false);
      const hzv = hz.concat([virt]);

      const eB = bfs(cellOf(en.x, en.y));
      const myCell = cellOf(me.x, me.y);
      const myB = bfs(myCell);

      // choose a roomy cell at the preferred range
      const want = obs.tick < 1500 ? 3 : obs.tick < 2600 ? 2 : 1;
      let bestG = -1e9, pick = myCell;
      for (let i = 0; i < COLS * ROWS; i++) {
        if (myB.d[i] > 90) continue;
        const c = centre(i);
        let v = -Math.abs(eB.d[i] - want) * 10 + adj[i].length * 4 - myB.d[i] * 3;
        if (i === goal) v += 5;
        // avoid routes passing right by the enemy
        for (let j = i; j !== myCell && j >= 0; j = myB.prev[j]) if (eB.d[j] === 0) v -= 25;
        const off = Math.abs(wrap(Math.atan2(c.y - en.y, c.x - en.x) - en.angle));
        if (off < 0.25 && lineClear(en.x, en.y, c.x, c.y)) v -= 15;
        if (v > bestG) { bestG = v; pick = i; }
      }
      goal = pick;

      let nav = [0, 0];
      let next = goal;
      while (next !== myCell && myB.prev[next] !== myCell && myB.prev[next] >= 0) next = myB.prev[next];
      const wp = centre(next);
      const wd = Math.hypot(wp.x - me.x, wp.y - me.y);
      if (wd > 10) {
        const diff = wrap(Math.atan2(wp.y - me.y, wp.x - me.x) - me.a);
        if (Math.abs(diff) > 2.4) {
          nav = [-1, clamp(wrap(diff + Math.PI) / TURN, -1, 1)];
        } else {
          nav = [Math.abs(diff) < 0.5 ? 1 : Math.abs(diff) < 1.1 ? 0.4 : 0, clamp(diff / TURN, -1, 1)];
        }
      }

      // look for an aim within reach of the turret
      let aim = null, aimScore = 0;
      if (obs.self.shellsLive < C.MAX_SHELLS && obs.self.cooldown < 10) {
        for (let k = -28; k <= 28; k += 2) {
          const off = k * TURN * 0.8;
          const r = evalShot({ x: me.x, y: me.y, a: me.a + off }, path, eB.d, 200);
          const v = r.score * Math.exp(-Math.abs(k) / 50);
          if (v > aimScore) { aimScore = v; aim = { off, r }; }
        }
      }

      let desired = nav;
      const loaded = obs.self.shellsLive < 3;
      if (aim && (aim.r.hit || (loaded && aim.r.denial > 35 && obs.tick - lastFire > 35))) {
        const t = clamp(aim.off / TURN, -1, 1);
        const keepMoving = eB.d[myCell] < want - 1 || !aim.r.hit;
        desired = [keepMoving && Math.abs(nav[1]) < 0.3 ? nav[0] * 0.5 : 0, t];
      }

      const cands = [desired].concat(ACTS.slice().sort((a, b) =>
        (Math.abs(a[0] - desired[0]) + Math.abs(a[1] - desired[1])) -
        (Math.abs(b[0] - desired[0]) + Math.abs(b[1] - desired[1]))));
      let act = null, deepest = -1, fallback = desired;
      const passes = [[hzv, 2], [hz, 1.2], [hz, 0.1]];
      for (let q = 0; q < passes.length && !act; q++) {
        for (const c of cands) {
          const d = survive(me, c, passes[q][0], passes[q][1]);
          if (d >= H) { act = c; break; }
          if (q === 2 && d > deepest) { deepest = d; fallback = c; }
        }
      }
      const cornered = !act;
      if (!act) act = fallback;

      let fire = false;
      if (obs.self.cooldown <= 0 && obs.self.shellsLive < C.MAX_SHELLS && !cornered) {
        const p = stepTank(me, act[0], act[1]);
        const r = evalShot(p, path, eB.d, 280);
        const direct = r.hit && (r.hit < 100 || (r.hit < 220 && obs.self.shellsLive < 3));
        const siege = obs.self.shellsLive < 3 && r.denial > 38 && obs.tick - lastFire > 40;
        if (direct || siege) {
          const s = muzzle(p.x, p.y, p.a);
          // the new shell is born this tick, so its first step coincides with our move
          const own = hazard(s.x, s.y, s.vx, s.vy, 0, C.SHELL_LIFE, true);
          const all = hz.concat([own]);
          if (survive(me, act, all, 1.5) >= H) {
            fire = true;
            lastFire = obs.tick;
          }
        }
      }

      return { move: act[0], turn: act[1], fire };
    },
  };
}
