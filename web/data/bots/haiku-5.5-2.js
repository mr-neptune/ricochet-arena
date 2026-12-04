// Turret Camper by claude-haiku-5-5
// Plans a hiding cell far from enemies, out of their direct sight lines and preferably in a dead end, then camps there and turns to aim at any enemy with a clear line of sight, firing only when aligned. It never dodges shells and relies on stationary, line-of-sight ambushes.
function makeBot(info) {
  const C = info.constants;
  const M = info.maze;
  const COLS = M.cols, ROWS = M.rows, CELL = M.cell;
  const N = COLS * ROWS;
  const TAU = Math.PI * 2;
  const walls = M.walls;
  const cells = M.cells;
  const MAXS = C.MAX_SHELLS || 5;

  const wrap = (a) => {
    while (a > Math.PI) a -= TAU;
    while (a <= -Math.PI) a += TAU;
    return a;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const inWall = (x, y) => {
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) return true;
    }
    return false;
  };

  const clearLine = (x1, y1, x2, y2) => {
    const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 3);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (inWall(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return false;
    }
    return true;
  };

  const cellOf = (x, y) => {
    const c = clamp(Math.floor(x / CELL), 0, COLS - 1);
    const r = clamp(Math.floor(y / CELL), 0, ROWS - 1);
    return r * COLS + c;
  };
  const cxOf = (i) => ((i % COLS) + 0.5) * CELL;
  const cyOf = (i) => (Math.floor(i / COLS) + 0.5) * CELL;

  // Precompute adjacency and wall counts per cell.
  const adj = new Array(N);
  const wallCount = new Array(N);
  for (let i = 0; i < N; i++) {
    const r = Math.floor(i / COLS), c = i % COLS, cl = cells[r][c];
    const out = [];
    if (!cl.n && r > 0) out.push(i - COLS);
    if (!cl.s && r < ROWS - 1) out.push(i + COLS);
    if (!cl.w && c > 0) out.push(i - 1);
    if (!cl.e && c < COLS - 1) out.push(i + 1);
    adj[i] = out;
    wallCount[i] = (cl.n ? 1 : 0) + (cl.e ? 1 : 0) + (cl.s ? 1 : 0) + (cl.w ? 1 : 0);
  }

  const bfs = (start) => {
    const dist = new Int32Array(N).fill(-1);
    const par = new Int32Array(N).fill(-1);
    const q = [start];
    dist[start] = 0;
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of adj[u]) {
        if (dist[v] < 0) {
          dist[v] = dist[u] + 1;
          par[v] = u;
          q.push(v);
        }
      }
    }
    return { dist, par };
  };

  let path = [];
  let lastPlan = -100000;

  const plan = (me, enemies, tick) => {
    const here = cellOf(me.x, me.y);
    const { dist, par } = bfs(here);

    // Base score: distance from enemies, travel cost, and a dead-end bonus.
    const cands = [];
    for (let j = 0; j < N; j++) {
      if (dist[j] < 0) continue;
      const x = cxOf(j), y = cyOf(j);
      let near = Infinity;
      for (const e of enemies) {
        const d = Math.hypot(e.x - x, e.y - y);
        if (d < near) near = d;
      }
      const score = Math.min(near, 400) - 3 * dist[j] + (wallCount[j] >= 3 ? 80 : 0);
      cands.push({ j, score });
    }
    cands.sort((a, b) => b.score - a.score);

    // Refine the top candidates by penalising cells that enemies can see directly.
    let bestJ = here, bestS = -Infinity;
    const top = Math.min(8, cands.length);
    for (let k = 0; k < top; k++) {
      const { j, score } = cands[k];
      let s = score;
      for (const e of enemies) {
        if (clearLine(cxOf(j), cyOf(j), e.x, e.y)) s -= 120;
      }
      if (s > bestS) { bestS = s; bestJ = j; }
    }

    // Reconstruct the path from here to the chosen cell.
    const p = [];
    let u = bestJ;
    while (u !== here && u >= 0) {
      p.push(u);
      u = par[u];
    }
    p.reverse();
    path = p;
    lastPlan = tick;
  };

  return {
    tick(obs) {
      const me = obs.self;
      const enemies = obs.enemies || [];
      if (enemies.length === 0) return { move: 0, turn: 0, fire: false };

      if (obs.tick - lastPlan >= 60 || (path.length === 0 && obs.tick - lastPlan >= 20)) {
        plan(me, enemies, obs.tick);
      }

      // Drop waypoints we have reached.
      while (path.length && Math.hypot(cxOf(path[0]) - me.x, cyOf(path[0]) - me.y) < 10) {
        path.shift();
      }

      // Nearest enemy with a clear direct line of sight.
      let vis = null, vd = Infinity;
      for (const e of enemies) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (d < vd && clearLine(me.x, me.y, e.x, e.y)) { vd = d; vis = e; }
      }

      // Aim target: visible enemy, else the nearest enemy.
      let aimAt = vis;
      if (!aimAt) {
        let nd = Infinity;
        for (const e of enemies) {
          const d = Math.hypot(e.x - me.x, e.y - me.y);
          if (d < nd) { nd = d; aimAt = e; }
        }
      }
      const aimDiff = wrap(Math.atan2(aimAt.y - me.y, aimAt.x - me.x) - me.angle);

      const fire =
        vis !== null &&
        Math.abs(aimDiff) < 0.1 &&
        me.cooldown === 0 &&
        me.shellsLive < MAXS;

      let move = 0, turn = 0;
      if (vis && path.length === 0) {
        // Camp: stay still and track the visible enemy.
        turn = clamp(aimDiff * 6, -1, 1);
        move = 0;
      } else if (path.length) {
        // Travel to the hiding spot.
        const wx = cxOf(path[0]), wy = cyOf(path[0]);
        const diff = wrap(Math.atan2(wy - me.y, wx - me.x) - me.angle);
        turn = clamp(diff * 5, -1, 1);
        move = Math.abs(diff) < 0.7 ? 1 : 0.15;
      } else {
        // Nothing to do: just keep the turret pointed at the nearest enemy.
        turn = clamp(aimDiff * 4, -1, 1);
        move = 0;
      }

      return { move, turn, fire };
    },
  };
}
