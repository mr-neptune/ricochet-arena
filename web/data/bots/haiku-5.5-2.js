// Dead-End Turtle by claude-haiku-5-5
// Camp in a dead-end cell far from enemies and fire only at targets with a clear line of sight, dodging incoming projectiles by sidestepping. Hoard weapons, use them only at close, certain range, and lay one mine at the cell being left when relocating.
function makeBot(info) {
  const C = info.constants;
  const COLS = info.maze.cols, ROWS = info.maze.rows, CELL = info.maze.cell;
  const N = COLS * ROWS;
  const cells = info.maze.cells;
  const walls = info.maze.walls;

  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const w = cells[r][c], i = r * COLS + c, list = [];
    if (!w.n && r > 0) list.push(i - COLS);
    if (!w.e && c < COLS - 1) list.push(i + 1);
    if (!w.s && r < ROWS - 1) list.push(i + COLS);
    if (!w.w && c > 0) list.push(i - 1);
    adj[i] = list;
  }
  const deg = adj.map(a => a.length);
  const minDeg = Math.min(...deg);
  const cand = [];
  for (let i = 0; i < N; i++) if (deg[i] === minDeg) cand.push(i);

  function bfs(src, blocked) {
    const dist = new Array(N).fill(-1), par = new Array(N).fill(-1);
    dist[src] = 0;
    const q = [src];
    for (let k = 0; k < q.length; k++) {
      const u = q[k];
      for (const v of adj[u]) {
        if (dist[v] < 0 && !(blocked && blocked[v])) {
          dist[v] = dist[u] + 1; par[v] = u; q.push(v);
        }
      }
    }
    return { dist, par };
  }
  const ALL = [];
  for (let s = 0; s < N; s++) ALL.push(bfs(s, null).dist);

  function pathTo(src, dst, blocked) {
    if (src === dst) return [];
    const { dist, par } = bfs(src, blocked);
    if (dist[dst] < 0) return null;
    const p = [];
    let c = dst;
    while (c !== src) { p.push(c); c = par[c]; }
    return p.reverse();
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cellOf = (x, y) =>
    clamp(Math.floor(y / CELL), 0, ROWS - 1) * COLS + clamp(Math.floor(x / CELL), 0, COLS - 1);
  const cx = i => (i % COLS + 0.5) * CELL;
  const cy = i => (Math.floor(i / COLS) + 0.5) * CELL;
  const ad = (a, b) => {
    let d = a - b;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };
  const PAD = 0.5;
  const inWall = (x, y) => {
    for (const w of walls) {
      if (x >= w.x - PAD && x <= w.x + w.w + PAD && y >= w.y - PAD && y <= w.y + w.h + PAD) return true;
    }
    return false;
  };
  function clear(x1, y1, x2, y2) {
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 4));
    for (let i = 1; i < n; i++) {
      if (inWall(x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n)) return false;
    }
    return true;
  }
  // Bouncing laser: returns id of first target hit, or -1.
  function laserHit(x, y, ang, targets) {
    let dx = Math.cos(ang), dy = Math.sin(ang), px = x, py = y, len = 0, bounces = 0;
    while (len < C.LASER_RANGE) {
      const nx = px + dx * 2, ny = py + dy * 2;
      len += 2;
      for (const t of targets) if (Math.hypot(t.x - nx, t.y - ny) < C.TANK_R) return t.id;
      if (inWall(nx, ny)) {
        if (++bounces > C.LASER_BOUNCES) return -1;
        const hx = inWall(nx, py), hy = inWall(px, ny);
        if (hx) dx = -dx;
        if (hy) dy = -dy;
        if (!hx && !hy) { dx = -dx; dy = -dy; }
      } else {
        px = nx; py = ny;
      }
    }
    return -1;
  }
  // Linear predictive dodge: returns a point to steer to, or null.
  function dodgeTarget(me, obs) {
    const items = [];
    for (const s of obs.shells) {
      if (s.owner === me.id && s.age < C.SELF_GRACE) continue;
      const R = (s.kind === 'burst' ? C.BURST_R : s.kind === 'pellet' ? C.PELLET_R : C.SHELL_R) + C.TANK_R + 8;
      items.push([s.x, s.y, s.vx, s.vy, R]);
    }
    for (const m of obs.missiles) {
      if (m.owner === me.id) continue;
      items.push([m.x, m.y, m.vx, m.vy, C.MISSILE_R + C.TANK_R + 10]);
    }
    for (const r of obs.rockets) {
      if (r.owner === me.id && r.age < C.ROCKET_GRACE) continue;
      items.push([r.x, r.y, r.vx, r.vy, C.ROCKET_R + C.TANK_R + 8]);
    }
    for (const f of obs.fragments) {
      items.push([f.x, f.y, f.vx, f.vy, C.FRAG_R + C.TANK_R + 8]);
    }
    let best = null, bestT = 1e9;
    for (const [x, y, vx, vy, R] of items) {
      const vv = vx * vx + vy * vy;
      if (vv < 1e-6) continue;
      const px = me.x - x, py = me.y - y;
      const t = -(px * vx + py * vy) / vv;
      if (t < 0 || t > 25) continue;
      const rx = px - vx * t, ry = py - vy * t;
      const d = Math.hypot(rx, ry);
      if (d < R && t < bestT) { bestT = t; best = { rx, ry, d, vx, vy }; }
    }
    if (!best) return null;
    let ux, uy;
    if (best.d > 0.5) {
      ux = best.rx / best.d; uy = best.ry / best.d;
    } else {
      ux = -best.vy; uy = best.vx;
      const n = Math.hypot(ux, uy) || 1;
      ux /= n; uy /= n;
    }
    return { x: me.x + ux * 22, y: me.y + uy * 22 };
  }
  function steer(me, tx, ty, urgent) {
    const d = ad(Math.atan2(ty - me.y, tx - me.x), me.angle);
    const dist = Math.hypot(tx - me.x, ty - me.y);
    let move;
    if (Math.abs(d) < 0.35) move = 1;
    else if (Math.abs(d) < 1.2) move = urgent ? 1 : 0.2;
    else move = urgent ? 0.3 : 0;
    if (dist < 4) move = 0;
    return { move, turn: clamp(d * 4, -1, 1), fire: false, special: false };
  }
  // Pick a dead end far from enemies (by path distance), near us if tied.
  function chooseLair(me, enemies, blocked) {
    const here = cellOf(me.x, me.y);
    let best = -1, bestS = -1e9;
    for (const c of cand) {
      if (blocked[c]) continue;
      let m = 30;
      for (const e of enemies) {
        const d = ALL[cellOf(e.x, e.y)][c];
        if (d >= 0 && d < m) m = d;
      }
      const dh = ALL[here][c];
      const s = Math.min(m, 12) * 2 - Math.max(dh, 0) * 0.25;
      if (s > bestS) { bestS = s; best = c; }
    }
    return best;
  }

  let lair = -1, path = [], boxGoal = null, pendingMine = false, T = 0;

  return {
    tick(obs) {
      T++;
      const me = obs.self;
      const idle = { move: 0, turn: 0, fire: false, special: false };
      if (me.frozen) return idle;

      const here = cellOf(me.x, me.y);
      const enemies = obs.enemies.filter(e => e.alive);
      const blocked = new Array(N).fill(false);
      for (const m of obs.mines) blocked[cellOf(m.x, m.y)] = true;

      if (lair < 0) lair = chooseLair(me, enemies, blocked);
      const dodge = dodgeTarget(me, obs);

      // nearest visible enemy
      let tgt = null, tgtD = 1e9;
      for (const e of enemies) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (d < 480 && d < tgtD && clear(me.x, me.y, e.x, e.y)) { tgt = e; tgtD = d; }
      }
      const aimAng = tgt ? Math.atan2(tgt.y - me.y, tgt.x - me.x) : me.angle;
      const aligned = (a, tol) => Math.abs(ad(a, me.angle)) < tol;

      // weapon box hunting: only short, safe trips when unarmed
      if (boxGoal !== null) {
        const still = obs.pickups.some(p => p.id === boxGoal);
        const threatened = enemies.some(e => {
          const ed = ALL[cellOf(e.x, e.y)][here];
          return ed >= 0 && ed <= 3;
        });
        if (!still || me.weapon || threatened) { boxGoal = null; path = []; }
      } else if (!me.weapon && !dodge && !path.length) {
        for (const p of obs.pickups) {
          const pc = cellOf(p.x, p.y);
          const d = ALL[here][pc];
          if (d < 1 || d > 6) continue;
          let safe = true;
          for (const e of enemies) {
            const ed = ALL[cellOf(e.x, e.y)][pc];
            if (ed >= 0 && ed <= d + 2) { safe = false; break; }
          }
          if (!safe) continue;
          const pth = pathTo(here, pc, blocked);
          if (pth) { path = pth; boxGoal = p.id; break; }
        }
      }

      // return home / relocate
      if (boxGoal === null && !path.length && here !== lair) {
        path = pathTo(here, lair, blocked) || [];
      }
      if (boxGoal === null && !path.length && here === lair && T % 150 === 0) {
        const nl = chooseLair(me, enemies, blocked);
        if (nl >= 0 && nl !== lair) {
          lair = nl;
          if (me.weapon === 'mine') pendingMine = true;
          path = pathTo(here, lair, blocked) || [];
        }
      }

      // advance along path
      if (path.length) {
        const nc = path[0];
        if (Math.hypot(cx(nc) - me.x, cy(nc) - me.y) < 5) path.shift();
      }

      let act;
      if (dodge) {
        act = steer(me, dodge.x, dodge.y, true);
      } else if (path.length) {
        act = steer(me, cx(path[0]), cy(path[0]), false);
      } else if (tgt) {
        act = { move: 0, turn: clamp(ad(aimAng, me.angle) * 4, -1, 1), fire: false, special: false };
      } else {
        const ex = adj[lair] && adj[lair].length ? adj[lair][0] : null;
        const face = ex !== null ? Math.atan2(cy(ex) - me.y, cx(ex) - me.x) : me.angle;
        act = { move: 0, turn: clamp(ad(face, me.angle) * 4, -1, 1), fire: false, special: false };
      }

      // drop a mine on the cell we are leaving when relocating
      if (pendingMine && me.weapon === 'mine' && path.length) {
        act.special = true;
        pendingMine = false;
      }

      // shells: only on a clear, aligned shot
      if (tgt && me.cooldown === 0 && me.shellsLive < 5 && aligned(aimAng, 0.05) && tgtD < 420) {
        act.fire = true;
      }

      // special weapons: strict conditions, otherwise hoard
      if (me.weapon) {
        switch (me.weapon) {
          case 'laser': {
            const mx = me.x + Math.cos(me.angle) * (C.TANK_R + 2);
            const my = me.y + Math.sin(me.angle) * (C.TANK_R + 2);
            if (laserHit(mx, my, me.angle, enemies) >= 0) act.special = true;
            break;
          }
          case 'shotgun':
            if (tgt && tgtD < 260 && aligned(aimAng, 0.25)) act.special = true;
            break;
          case 'rocket':
            for (const e of enemies) {
              const d = Math.hypot(e.x - me.x, e.y - me.y);
              if (d < 500 && Math.abs(ad(Math.atan2(e.y - me.y, e.x - me.x), me.angle)) < 0.04) {
                act.special = true;
                break;
              }
            }
            break;
          case 'burst':
            if (tgt && tgtD < 300 && aligned(aimAng, 0.08)) act.special = true;
            break;
          case 'missile':
            if (tgt && ALL[here][cellOf(tgt.x, tgt.y)] <= 4 && tgtD < 200 && aligned(aimAng, 0.3)) {
              act.special = true;
            }
            break;
        }
      }

      return act;
    },
  };
}
