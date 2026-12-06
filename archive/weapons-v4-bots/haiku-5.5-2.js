// Dead-End Turtle by claude-haiku-5-5
// Parks in dead-end corridors and fires at predicted-lead targets along clear lines of sight, rather than dodging or chasing. It loots boxes only when no enemy is within 260 px and drops mines on the way to its hideout.
function makeBot(info) {
  const K = info.constants;
  const COLS = info.maze.cols, ROWS = info.maze.rows, CELL = info.maze.cell;
  const CELLS = info.maze.cells;
  const WALLS = info.maze.walls;
  const N = COLS * ROWS;
  const DR = [-1, 0, 1, 0], DC = [0, 1, 0, -1];
  const DIRA = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
  const SHELL_V = K.SHELL_SPEED || 3.2;
  const LASER_V = K.LASER_SPEED || 8;
  const BURST_V = K.BURST_SPEED || 2.8;
  const ROCKET_V = K.ROCKET_SPEED || 5;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const nrm = (a) => {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a <= -Math.PI) a += 2 * Math.PI;
    return a;
  };

  function canGo(r, c, d) {
    const k = CELLS[r][c];
    if (d === 0) return r > 0 && !k.n;
    if (d === 1) return c < COLS - 1 && !k.e;
    if (d === 2) return r < ROWS - 1 && !k.s;
    return c > 0 && !k.w;
  }
  function exits(r, c) {
    const out = [];
    for (let d = 0; d < 4; d++) if (canGo(r, c, d)) out.push(d);
    return out;
  }

  const isDead = new Uint8Array(N);
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      if (exits(r, c).length === 1) isDead[r * COLS + c] = 1;

  function cellId(x, y) {
    const r = clamp(Math.floor(y / CELL), 0, ROWS - 1);
    const c = clamp(Math.floor(x / CELL), 0, COLS - 1);
    return r * COLS + c;
  }
  function ctr(id) {
    return { x: (id % COLS + 0.5) * CELL, y: (Math.floor(id / COLS) + 0.5) * CELL };
  }

  // Liang-Barsky segment vs axis-aligned rectangle
  function segHitsRect(x1, y1, x2, y2, w) {
    const dx = x2 - x1, dy = y2 - y1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - w.x, w.x + w.w - x1, y1 - w.y, w.y + w.h - y1];
    let t0 = 0, t1 = 1;
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return false;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) {
          if (t > t1) return false;
          if (t > t0) t0 = t;
        } else {
          if (t < t0) return false;
          if (t < t1) t1 = t;
        }
      }
    }
    return true;
  }
  function segBlocked(x1, y1, x2, y2) {
    for (const w of WALLS) if (segHitsRect(x1, y1, x2, y2, w)) return true;
    return false;
  }

  // BFS over cells; returns first step cell and goal cell, or null
  function bfs(startId, goalFn, blocked) {
    const prev = new Int32Array(N).fill(-2);
    const q = new Int32Array(N);
    let h = 0, t = 0;
    q[t++] = startId;
    prev[startId] = -1;
    let goal = -1;
    while (h < t) {
      const cur = q[h++];
      if (cur !== startId && goalFn(cur)) { goal = cur; break; }
      const r = (cur / COLS) | 0, c = cur % COLS;
      for (let d = 0; d < 4; d++) {
        if (!canGo(r, c, d)) continue;
        const nid = (r + DR[d]) * COLS + (c + DC[d]);
        if (prev[nid] !== -2 || (blocked && blocked.has(nid))) continue;
        prev[nid] = cur;
        q[t++] = nid;
      }
    }
    if (goal < 0) return null;
    let cur = goal;
    while (prev[cur] !== startId) cur = prev[cur];
    return { first: cur, goal };
  }

  // Aim point using a constant-velocity lead estimate
  function aimAt(e, vel, v, s) {
    let x = e.x, y = e.y;
    let d = Math.hypot(x - s.x, y - s.y);
    for (let i = 0; i < 2; i++) {
      const t = d / v;
      x = clamp(e.x + vel.vx * t, 12, 948);
      y = clamp(e.y + vel.vy * t, 12, 628);
      d = Math.hypot(x - s.x, y - s.y);
    }
    return { x, y, d };
  }

  const lastPos = {};
  let hide = -1;

  return {
    tick(obs) {
      const act = { move: 0, turn: 0, fire: false, special: false };
      const s = obs.self;
      if (!s || s.frozen) return act;
      const me = cellId(s.x, s.y);
      const myR = (me / COLS) | 0, myC = me % COLS;

      // Enemy velocity estimates (per tick)
      const vel = {};
      for (const e of obs.enemies) {
        const p = lastPos[e.id];
        vel[e.id] = p ? { vx: e.x - p.x, vy: e.y - p.y } : { vx: 0, vy: 0 };
        lastPos[e.id] = { x: e.x, y: e.y };
      }

      let tgt = null, dist = Infinity;
      for (const e of obs.enemies) {
        const d = Math.hypot(e.x - s.x, e.y - s.y);
        if (d < dist) { dist = d; tgt = e; }
      }
      const threat = tgt !== null && dist < 260;

      // Cells holding any of my mines are off-limits for walking
      const blocked = new Set();
      for (const m of obs.mines) blocked.add(cellId(m.x, m.y));
      blocked.delete(me);

      let step = -1, staying = false;

      // 1. Loot boxes only when no enemy is close and I'm empty-handed
      if (!s.weapon && !threat && obs.pickups.length) {
        const pk = new Set(obs.pickups.map((p) => cellId(p.x, p.y)));
        const r = bfs(me, (id) => pk.has(id), blocked);
        if (r) step = r.first;
      }

      // 2. Otherwise go to / sit in a dead end
      if (step < 0) {
        if (isDead[me]) {
          staying = true;
          hide = me;
        } else {
          let r = null;
          if (hide >= 0 && isDead[hide] && !blocked.has(hide)) {
            r = bfs(me, (id) => id === hide, blocked);
          }
          if (!r) r = bfs(me, (id) => isDead[id] === 1, blocked);
          if (r) { hide = r.goal; step = r.first; }
          else hide = -1;
        }
      }

      // Shot solutions against the nearest enemy
      let S = null;
      const shot = (speed) => {
        const a = aimAt(tgt, vel[tgt.id], speed, s);
        const clear = !segBlocked(s.x, s.y, a.x, a.y);
        const diff = Math.abs(nrm(Math.atan2(a.y - s.y, a.x - s.x) - s.angle));
        return { x: a.x, y: a.y, d: a.d, clear, diff };
      };
      if (tgt) S = shot(SHELL_V);

      // Facing / steering
      let desired;
      if (staying) {
        const ex = exits(myR, myC);
        const corridor = ex.length ? DIRA[ex[0]] : s.angle;
        if (tgt && S.clear && S.d < 620) {
          desired = Math.atan2(S.y - s.y, S.x - s.x);
        } else {
          desired = corridor;
        }
      } else if (step >= 0) {
        const c = ctr(step);
        desired = Math.atan2(c.y - s.y, c.x - s.x);
      } else {
        desired = tgt ? Math.atan2(tgt.y - s.y, tgt.x - s.x) : s.angle;
      }
      const dA = nrm(desired - s.angle);
      act.turn = clamp(dA * 8, -1, 1);
      act.move = !staying && step >= 0 && Math.abs(dA) < 0.6 ? 1 : 0;

      // Shell fire: lead-aimed, clear line, aligned
      if (tgt) {
        if (s.cooldown <= 0 && s.shellsLive < 5 && S.clear && S.diff < 0.05 && S.d < 620) {
          act.fire = true;
        }

        // Special weapon usage
        const w = s.weapon;
        if (w === 'laser') {
          const L = shot(LASER_V);
          if (L.clear && L.diff < 0.03 && L.d < 700) act.special = true;
        } else if (w === 'burst') {
          const B = shot(BURST_V);
          if (B.clear && B.diff < 0.04 && B.d < 350) act.special = true;
        } else if (w === 'rocket') {
          const R = shot(ROCKET_V);
          if (R.diff < 0.04 && R.d < 450) act.special = true;
        } else if (w === 'shotgun') {
          if (S.clear && S.diff < 0.2 && S.d < 170) act.special = true;
        } else if (w === 'missile') {
          if (S.clear && S.diff < 0.1 && S.d < 240) act.special = true;
        } else if (w === 'mine') {
          // Never drop a mine on my own hideout; drop while moving away
          if (!isDead[me] && dist < 220) act.special = true;
        }
      }

      return act;
    },
  };
}
