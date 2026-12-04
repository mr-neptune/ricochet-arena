// Lookahead Hunter by claude-haiku-5-5
// Each tick it simulates 26 candidate moves 24 ticks ahead against all live shells, pellets, rockets, missiles and mines, and picks the safest one that still aims at the enemy. It fires only when the shot is clear, aligned and safe, uses lasers and shotguns at close range and missiles or rockets at range, drops mines when chased, and navigates by maze BFS.
function makeBot(info) {
  const C = info.constants;
  const W = info.maze.walls;
  const CELLS = info.maze.cells;
  const COLS = info.maze.cols;
  const ROWS = info.maze.rows;
  const CELL = info.maze.cell;
  const TR = C.TANK_R;
  const H = 24;
  const TAU = Math.PI * 2;

  let me = null;
  let obs = null;

  const norm = (a) => {
    while (a > Math.PI) a -= TAU;
    while (a <= -Math.PI) a += TAU;
    return a;
  };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);

  function inWall(x, y, pad) {
    for (let i = 0; i < W.length; i++) {
      const w = W[i];
      if (x >= w.x - pad && x <= w.x + w.w + pad && y >= w.y - pad && y <= w.y + w.h + pad) return true;
    }
    return false;
  }

  function clear(x1, y1, x2, y2) {
    const n = Math.ceil(dist(x1, y1, x2, y2) / 4);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (inWall(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0)) return false;
    }
    return true;
  }

  // Projectile centre after each of the next H ticks (two half-steps per tick).
  function project(p, bounce) {
    const out = new Array(H);
    let x = p.x, y = p.y, vx = p.vx, vy = p.vy;
    for (let t = 0; t < H; t++) {
      for (let h = 0; h < 2; h++) {
        if (bounce) {
          const nx = x + vx / 2;
          if (inWall(nx, y, 0)) vx = -vx; else x = nx;
          const ny = y + vy / 2;
          if (inWall(x, ny, 0)) vy = -vy; else y = ny;
        } else {
          x += vx / 2;
          y += vy / 2;
        }
      }
      out[t] = [x, y];
    }
    return out;
  }

  function hitAt(h, t, x, y) {
    if (t + 1 < h.from) return false;
    if (h.life !== undefined && t + 1 > h.life) return false;
    if (h.self && h.age + t + 1 < C.SELF_GRACE) return false;
    const p = h.traj[t];
    return dist(p[0], p[1], x, y) < TR + h.r;
  }

  // Our own tank moved for H ticks under a given (move, turn) command.
  function simulate(move, turn) {
    let x = me.x, y = me.y, a = me.angle;
    const sp = move >= 0 ? move * C.TANK_SPEED : move * C.TANK_REVERSE;
    const out = new Array(H);
    for (let t = 0; t < H; t++) {
      a = norm(a + turn * C.TURN_RATE);
      const nx = x + Math.cos(a) * sp;
      const ny = y + Math.sin(a) * sp;
      if (!inWall(nx, y, TR)) x = nx;
      if (!inWall(x, ny, TR)) y = ny;
      out[t] = [x, y];
    }
    return out;
  }

  // Beam trace from the muzzle. Returns 'enemy', 'self' or null.
  function laserTrace(ang) {
    let vx = Math.cos(ang) * 2, vy = Math.sin(ang) * 2;
    let x = me.x + Math.cos(ang) * (TR + C.SHELL_R + 1);
    let y = me.y + Math.sin(ang) * (TR + C.SHELL_R + 1);
    let traveled = 0, bounces = 0;
    while (traveled < C.LASER_RANGE) {
      let bounced = false;
      const nx = x + vx;
      if (inWall(nx, y, 0)) { vx = -vx; bounced = true; } else x = nx;
      const ny = y + vy;
      if (inWall(x, ny, 0)) { vy = -vy; bounced = true; } else y = ny;
      traveled += 2;
      if (bounced) {
        bounces++;
        if (bounces > C.LASER_BOUNCES) return null;
      }
      for (const e of obs.enemies) {
        if (e.alive !== false && dist(e.x, e.y, x, y) < TR) return 'enemy';
      }
      if (bounces > 0 && dist(me.x, me.y, x, y) < TR) return 'self';
    }
    return null;
  }

  // First cell step on the BFS path from our cell to the target cell.
  function nextCell(tx, ty) {
    const sr = clamp(Math.floor(me.y / CELL), 0, ROWS - 1);
    const sc = clamp(Math.floor(me.x / CELL), 0, COLS - 1);
    const gr = clamp(Math.floor(ty / CELL), 0, ROWS - 1);
    const gc = clamp(Math.floor(tx / CELL), 0, COLS - 1);
    if (sr === gr && sc === gc) return null;
    const start = sr * COLS + sc, goal = gr * COLS + gc;
    const prev = new Int16Array(COLS * ROWS).fill(-1);
    prev[start] = start;
    const q = [start];
    for (let qi = 0; qi < q.length && prev[goal] === -1; qi++) {
      const cur = q[qi];
      const r = Math.floor(cur / COLS), c = cur % COLS;
      const cell = CELLS[r][c];
      const nb = [];
      if (!cell.n && r > 0) nb.push(cur - COLS);
      if (!cell.s && r < ROWS - 1) nb.push(cur + COLS);
      if (!cell.w && c > 0) nb.push(cur - 1);
      if (!cell.e && c < COLS - 1) nb.push(cur + 1);
      for (const id of nb) {
        if (prev[id] === -1) { prev[id] = cur; q.push(id); }
      }
    }
    if (prev[goal] === -1) return null;
    let cur = goal;
    while (prev[cur] !== start) cur = prev[cur];
    return [Math.floor(cur / COLS), cur % COLS];
  }

  // Direct point if visible, otherwise centre of the next maze cell toward it.
  function aimPoint(tx, ty) {
    if (clear(me.x, me.y, tx, ty)) return [tx, ty];
    const nc = nextCell(tx, ty);
    return nc ? [nc[1] * CELL + CELL / 2, nc[0] * CELL + CELL / 2] : [tx, ty];
  }

  return {
    tick(o) {
      obs = o;
      me = o.self;
      const idle = { move: 0, turn: 0, fire: false, special: false };
      const enemy = o.enemy;
      if (!enemy || me.frozen) return idle;
      const dE = dist(me.x, me.y, enemy.x, enemy.y);

      // Goal: nearest box when unarmed and it is close or the enemy is far; else hunt.
      let gx = enemy.x, gy = enemy.y, mode = 'hunt';
      if (!me.weapon && o.pickups.length) {
        let best = null, bd = Infinity;
        for (const p of o.pickups) {
          const d = dist(me.x, me.y, p.x, p.y);
          if (d < bd) { bd = d; best = p; }
        }
        if (best && (bd < 300 || dE > 350)) { gx = best.x; gy = best.y; mode = 'pickup'; }
      }
      const [ax, ay] = aimPoint(gx, gy);
      const dAim = dist(me.x, me.y, ax, ay);
      const dAng = norm(Math.atan2(ay - me.y, ax - me.x) - me.angle);
      const turnBase = clamp(dAng / C.TURN_RATE, -1, 1);
      let moveBase;
      if (Math.abs(dAng) > 1.5) moveBase = 0;
      else if (mode === 'hunt' && dE < 130) moveBase = -0.4;
      else if (mode === 'hunt' && dE > 260) moveBase = 1;
      else moveBase = dAim > 40 ? 0.7 : 0.2;

      // Hazards that could reach us within the horizon.
      const hz = [];
      const near = (x, y, R) => dist(me.x, me.y, x, y) < R;
      for (const s of o.shells) {
        if (!near(s.x, s.y, 300)) continue;
        hz.push({
          traj: project(s, true),
          r: s.kind === 'pellet' ? C.PELLET_R : C.SHELL_R,
          life: s.ttl, age: s.age || 0, from: 0, self: s.owner === me.id,
        });
      }
      for (const m of o.missiles) {
        if (m.owner === me.id || !near(m.x, m.y, 320)) continue;
        hz.push({ traj: project(m, false), r: C.MISSILE_R, life: m.ttl, age: 0, from: 0, self: false });
      }
      for (const r of o.rockets) {
        if (r.owner === me.id || !near(r.x, r.y, 320)) continue;
        hz.push({ traj: project(r, false), r: C.ROCKET_R, life: undefined, age: 0, from: 0, self: false });
      }
      for (const m of o.mines) {
        if (!near(m.x, m.y, 200)) continue;
        hz.push({
          traj: new Array(H).fill([m.x, m.y]),
          r: C.MINE_BLAST - TR,
          life: undefined, age: 0,
          from: m.armed ? 0 : (m.armsIn || 0),
          self: false,
        });
      }

      // Score candidate actions by simulated hits (earlier hits cost more).
      const moves = [1, 0.5, 0, -0.6, -1];
      const turns = [-1, -0.5, 0, 0.5, 1];
      const cands = [{ move: moveBase, turn: turnBase, base: true }];
      for (const mv of moves) for (const tn of turns) cands.push({ move: mv, turn: tn, base: false });

      let bestC = null, bestS = Infinity, bestHits = 0;
      for (const c of cands) {
        const path = simulate(c.move, c.turn);
        let danger = 0, hits = 0;
        for (let t = 0; t < H; t++) {
          const px = path[t][0], py = path[t][1];
          for (const h of hz) {
            if (hitAt(h, t, px, py)) { danger += (H - t) * 10; hits++; }
          }
        }
        const s = danger
          + Math.abs(c.turn - turnBase) * 0.5
          + Math.abs(c.move - moveBase) * 0.5
          - (c.base ? 0.01 : 0);
        if (s < bestS) { bestS = s; bestC = c; bestHits = hits; }
      }

      const act = { move: bestC.move, turn: bestC.turn, fire: false, special: false };
      const post = norm(me.angle + bestC.turn * C.TURN_RATE); // heading after this tick's turn
      const dEn = dist(me.x, me.y, enemy.x, enemy.y);
      const dPost = norm(Math.atan2(enemy.y - me.y, enemy.x - me.x) - post);
      const perp = dEn * Math.abs(Math.sin(dPost));
      const safe = bestHits === 0;

      // Regular shell.
      if (me.cooldown === 0 && me.shellsLive < C.MAX_SHELLS && safe &&
          dEn < 600 && Math.abs(dPost) < 0.6 && perp < 9 &&
          clear(me.x, me.y, enemy.x, enemy.y)) {
        act.fire = true;
      }

      // Special weapons.
      if (me.weapon) {
        const w = me.weapon;
        if (w === 'laser') {
          if (laserTrace(post) === 'enemy') act.special = true;
        } else if (w === 'shotgun') {
          if (dEn < 260 && Math.abs(dPost) < 0.22) act.special = true;
        } else if (w === 'missile') {
          const crowded = o.enemies.some((e) => dist(me.x, me.y, e.x, e.y) < 200);
          if (dEn > 150 && dEn < 600 && Math.abs(dPost) < 0.5 && safe && !crowded) act.special = true;
        } else if (w === 'rocket') {
          if (dEn < 350 && Math.abs(dPost) < 0.05 && safe) act.special = true;
        } else if (w === 'mine') {
          // Drop behind us while fleeing a close enemy.
          if (dEn < 130 && Math.abs(dPost) > 2.3) act.special = true;
        }
      }

      return act;
    },
  };
}
