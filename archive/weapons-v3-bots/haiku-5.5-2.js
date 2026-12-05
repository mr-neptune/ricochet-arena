// Ambush Camper by claude-haiku-5-5
// A patient camper that hides in dead-end corners far from enemies, holds position while it has a clear line of sight, and fires only at aligned targets. It grabs boxes only when it is clearly closer than every enemy, drops mines on chasing enemies, and dodges any projectile predicted to hit within 15 ticks.
function makeBot(info) {
  const C = info.constants;
  const COLS = info.maze.cols, ROWS = info.maze.rows, CELL = info.maze.cell;
  const WALLS = info.maze.walls;
  const N = COLS * ROWS;
  const R = C.TANK_R;
  const H = 15;
  const TAU = Math.PI * 2;
  const IDLE = { move: 0, turn: 0, fire: false, special: false };

  // maze adjacency
  const adj = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const w = info.maze.cells[r][c];
      const L = [];
      if (!w.n && r > 0) L.push((r - 1) * COLS + c);
      if (!w.s && r < ROWS - 1) L.push((r + 1) * COLS + c);
      if (!w.e && c < COLS - 1) L.push(r * COLS + c + 1);
      if (!w.w && c > 0) L.push(r * COLS + c - 1);
      adj[r * COLS + c] = L;
    }
  }

  // all-pairs BFS distances (cells)
  const D = [];
  for (let s = 0; s < N; s++) {
    const d = new Int32Array(N).fill(9999);
    d[s] = 0;
    const q = [s];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const v of adj[u]) {
        if (d[v] === 9999) { d[v] = d[u] + 1; q.push(v); }
      }
    }
    D.push(d);
  }

  const angDiff = (a, b) => {
    let d = a - b;
    while (d > Math.PI) d -= TAU;
    while (d <= -Math.PI) d += TAU;
    return d;
  };
  const cellOf = (x, y) => {
    const c = Math.min(COLS - 1, Math.max(0, Math.floor(x / CELL)));
    const r = Math.min(ROWS - 1, Math.max(0, Math.floor(y / CELL)));
    return r * COLS + c;
  };
  const cx = (i) => (i % COLS + 0.5) * CELL;
  const cy = (i) => (Math.floor(i / COLS) + 0.5) * CELL;

  const blocked = (x, y, pad) => {
    for (const w of WALLS) {
      if (x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad) return true;
    }
    return false;
  };
  const lineClear = (x1, y1, x2, y2) => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(1, Math.ceil(len / 4));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (blocked(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0)) return false;
    }
    return true;
  };

  let hide = -1, hideAt = -1000, prevNear = Infinity;

  return {
    tick(obs) {
      try {
        const me = obs.self;
        if (!me || me.frozen) return IDLE;
        const enemies = (obs.enemies || []).filter((e) => e.alive !== false);
        if (enemies.length === 0) return IDLE;

        const x = me.x, y = me.y, a = me.angle;
        const myCell = cellOf(x, y);
        const ecells = enemies.map((e) => cellOf(e.x, e.y));

        let near = Infinity;
        for (const e of enemies) near = Math.min(near, Math.hypot(e.x - x, e.y - y));

        // choose a hideout: far from enemies, dead ends preferred, close to us
        if (hide < 0 || obs.tick - hideAt > 90) {
          let bv = -Infinity;
          for (let c = 0; c < N; c++) {
            let md = 9999;
            for (const k of ecells) md = Math.min(md, D[k][c]);
            const v = Math.min(md, 12) + (adj[c].length === 1 ? 2 : 0) - 0.25 * D[myCell][c];
            if (v > bv) { bv = v; hide = c; }
          }
          hideAt = obs.tick;
        }

        // nearest enemy with a clear straight line of sight
        let aimE = null, aimA = 0, aimD = Infinity;
        for (const e of enemies) {
          const d = Math.hypot(e.x - x, e.y - y);
          if (d < 650 && d < aimD && lineClear(x, y, e.x, e.y)) {
            aimE = e; aimD = d; aimA = Math.atan2(e.y - y, e.x - x);
          }
        }

        // threats: projectiles near us, mines
        const threats = [];
        const addT = (p, r) => {
          if (Math.hypot(p.x - x, p.y - y) < 320) {
            threats.push({ x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0, r });
          }
        };
        for (const s of obs.shells) addT(s, s.kind === 'pellet' ? C.PELLET_R : C.SHELL_R);
        for (const r of obs.rockets) addT(r, C.ROCKET_R);
        for (const m of obs.missiles) addT(m, C.MISSILE_R);
        const mines = [];
        for (const m of obs.mines) {
          if (Math.hypot(m.x - x, m.y - y) < 320) {
            mines.push({ x: m.x, y: m.y, t0: m.armed ? 0 : (m.armsIn || 0) });
          }
        }

        // navigation goal: hideout, or a box we reach well before any enemy
        let goalCell = hide, goalPt = null;
        if (!me.weapon) {
          let bd = 12;
          for (const p of obs.pickups) {
            const pc = cellOf(p.x, p.y);
            const my = D[myCell][pc];
            let ed = 9999;
            for (const k of ecells) ed = Math.min(ed, D[k][pc]);
            if (my < bd && my < ed - 1) { bd = my; goalCell = pc; goalPt = p; }
          }
        }
        let gx, gy;
        if (myCell === goalCell) {
          gx = goalPt ? goalPt.x : cx(goalCell);
          gy = goalPt ? goalPt.y : cy(goalCell);
        } else {
          let nh = myCell;
          for (const n of adj[myCell]) {
            if (D[goalCell][n] < D[goalCell][nh]) nh = n;
          }
          gx = cx(nh); gy = cy(nh);
        }

        // pick the movement candidate that is safest over the horizon
        let best = null, bestCost = Infinity;
        for (const mv of [1, 0.5, 0, -1]) {
          for (const tn of [-1, 0, 1]) {
            let px = x, py = y, pa = a, cost = 0;
            const sp = mv > 0 ? mv * C.TANK_SPEED : mv * C.TANK_REVERSE;
            for (let t = 1; t <= H; t++) {
              pa += tn * C.TURN_RATE;
              const nx = px + Math.cos(pa) * sp, ny = py + Math.sin(pa) * sp;
              if (!blocked(nx, ny, R)) { px = nx; py = ny; }
              for (const th of threats) {
                const lim = R + th.r + 2;
                const qx = th.x + th.vx * t - px, qy = th.y + th.vy * t - py;
                if (qx * qx + qy * qy < lim * lim) cost += 4000;
              }
              for (const m of mines) {
                if (m.t0 <= t && Math.hypot(m.x - px, m.y - py) < 31) cost += 4000;
              }
            }
            if (aimE) {
              cost += Math.abs(angDiff(pa, aimA)) * 200;
              if (mv !== 0) cost += 30;
              cost += Math.hypot(px - gx, py - gy) * 0.2;
            } else {
              cost += Math.hypot(px - gx, py - gy);
            }
            cost += Math.abs(tn) * 0.01;
            if (cost < bestCost) { bestCost = cost; best = { mv, tn, pa }; }
          }
        }

        // firing, using the angle after this tick's turn
        const angNow = a + best.tn * C.TURN_RATE;
        let fire = false, special = false;
        const w = me.weapon;
        const quiet = threats.every((th) => Math.hypot(th.x - x, th.y - y) > 150);
        if (aimE) {
          const diff = Math.abs(angDiff(angNow, aimA));
          if (w === 'laser' && diff < 0.03 && aimD < 800) special = true;
          else if (w === 'shotgun' && aimD < 220 && diff < 0.2) special = true;
          else if (w === 'rocket' && diff < 0.04 && aimD < 600) special = true;
          else if (w === 'missile' && aimD > 200 && aimD < 600 && quiet) special = true;
          if (diff < 0.035 && me.cooldown === 0 && me.shellsLive < 2) fire = true;
        }
        // mines as traps against chasing enemies
        if (w === 'mine' && near < 170 && near < prevNear - 0.5) special = true;
        prevNear = near;

        return { move: best.mv, turn: best.tn, fire, special };
      } catch (e) {
        return IDLE;
      }
    },
  };
}
