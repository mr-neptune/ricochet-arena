// Careful Kiter by claude-haiku-5-5
// Navigates the maze with BFS and wall-aware steering, dodges incoming projectiles and stays in the safe zone. It keeps distance from enemies, fires only when aimed and in line of sight, and spends each weapon on the situation it suits.
function makeBot(info) {
  const M = info.maze;
  const COLS = M.cols, ROWS = M.rows, CELL = M.cell;
  const walls = M.walls;
  const cells = M.cells;
  const TAU = Math.PI * 2;
  const DR = [-1, 1, 0, 0], DC = [0, 0, -1, 1];
  const OFFS = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.6, -1.6, 2.1, -2.1, Math.PI];
  let mines = [];

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const norm = (a) => {
    a = (a + Math.PI) % TAU;
    if (a < 0) a += TAU;
    return a - Math.PI;
  };
  const inWall = (x, y, r) => {
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const cx = clamp(x, w.x, w.x + w.w), cy = clamp(y, w.y, w.y + w.h);
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  };
  const inRect = (r, x, y, m) => x > r.x0 + m && x < r.x1 - m && y > r.y0 + m && y < r.y1 - m;
  const cellOf = (x, y) => ({
    r: clamp(Math.floor(y / CELL), 0, ROWS - 1),
    c: clamp(Math.floor(x / CELL), 0, COLS - 1),
  });

  const open = (r, c, d) => {
    const k = cells[r][c];
    if (d === 0) return r > 0 && !k.n;
    if (d === 1) return r < ROWS - 1 && !k.s;
    if (d === 2) return c > 0 && !k.w;
    return c < COLS - 1 && !k.e;
  };

  // First step cell on the shortest path from (sr,sc) to (gr,gc).
  const nextStep = (sr, sc, gr, gc) => {
    const N = ROWS * COLS;
    const prev = new Int16Array(N).fill(-1);
    const q = new Int16Array(N);
    let h = 0, t = 0;
    const s = sr * COLS + sc, g = gr * COLS + gc;
    prev[s] = s;
    q[t++] = s;
    while (h < t) {
      const u = q[h++];
      if (u === g) break;
      const r = (u / COLS) | 0, c = u % COLS;
      for (let d = 0; d < 4; d++) {
        if (!open(r, c, d)) continue;
        const v = (r + DR[d]) * COLS + (c + DC[d]);
        if (prev[v] === -1) {
          prev[v] = u;
          q[t++] = v;
        }
      }
    }
    if (prev[g] === -1) return null;
    let cur = g;
    while (prev[cur] !== s) cur = prev[cur];
    return { r: (cur / COLS) | 0, c: cur % COLS };
  };

  const los = (x0, y0, x1, y1) => {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.ceil(d / 6));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (inWall(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 1)) return false;
    }
    return true;
  };

  const clearAt = (x, y, h, d) => !inWall(x + Math.cos(h) * d, y + Math.sin(h) * d, 12);

  const clearHeading = (x, y, h) => {
    if (!clearAt(x, y, h, 14) || !clearAt(x, y, h, 30)) return false;
    const px = x + Math.cos(h) * 30, py = y + Math.sin(h) * 30;
    for (const m of mines) {
      if (Math.hypot(px - m.x, py - m.y) < 22) return false;
    }
    return true;
  };

  const pickHeading = (x, y, want) => {
    for (const o of OFFS) {
      const h = norm(want + o);
      if (clearHeading(x, y, h)) return h;
    }
    return want;
  };

  const drive = (me, heading, out, speed) => {
    const d = norm(heading - me.angle);
    out.turn = clamp(d * 5, -1, 1);
    const ad = Math.abs(d);
    out.move = ad < 0.4 ? speed : ad < 1.0 ? speed * 0.35 : 0;
  };

  const navHeading = (me, tx, ty) => {
    const a = cellOf(me.x, me.y), b = cellOf(tx, ty);
    let gx = tx, gy = ty;
    if (a.r !== b.r || a.c !== b.c) {
      const s = nextStep(a.r, a.c, b.r, b.c);
      if (s) {
        gx = s.c * CELL + CELL / 2;
        gy = s.r * CELL + CELL / 2;
      }
    }
    return pickHeading(me.x, me.y, Math.atan2(gy - me.y, gx - me.x));
  };

  // Straight-line threat check: returns the most imminent projectile
  // whose closest approach to us is within reach in the next 40 ticks.
  const incoming = (me, obs) => {
    let best = null, bestT = Infinity;
    const check = (x, y, vx, vy, rad) => {
      const sp2 = vx * vx + vy * vy;
      if (sp2 < 1e-6) return;
      const px = x - me.x, py = y - me.y;
      const t = -(px * vx + py * vy) / sp2;
      if (t <= 0 || t > 40 || t >= bestT) return;
      const cx = px + vx * t, cy = py + vy * t;
      const reach = rad + 12;
      if (cx * cx + cy * cy < reach * reach) {
        bestT = t;
        best = { vx, vy };
      }
    };
    for (const s of obs.shells) {
      if (s.owner === me.id && s.age < 8) continue;
      check(s.x, s.y, s.vx, s.vy, s.kind === 'burst' ? 5 : 2.5);
    }
    for (const f of obs.fragments) {
      if (f.owner === me.id && f.age < 3) continue;
      check(f.x, f.y, f.vx, f.vy, 1.5);
    }
    for (const r of obs.rockets) {
      if (r.owner === me.id && r.age < 10) continue;
      check(r.x, r.y, r.vx, r.vy, 3);
    }
    for (const m of obs.missiles) {
      check(m.x, m.y, m.vx, m.vy, 4);
    }
    return best;
  };

  const nearestPickup = (obs, me) => {
    let best = null, bd = Infinity;
    for (const p of obs.pickups) {
      const d = Math.hypot(p.x - me.x, p.y - me.y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  };

  return {
    tick(obs) {
      const me = obs.self;
      const out = { move: 0, turn: 0, fire: false, special: false };
      mines = obs.mines.map((m) => ({ x: m.x, y: m.y }));
      const z = obs.zone;

      // 1. Zone: get inside the safe area, and head for the next one early.
      const safeNow = inRect(z.safe, me.x, me.y, 8);
      const needNext =
        z.ticksToNext != null && z.ticksToNext < 900 && !inRect(z.nextSafe, me.x, me.y, 24);
      if (!safeNow || needNext) {
        const r = safeNow ? z.nextSafe : z.safe;
        drive(me, navHeading(me, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2), out, 1);
        return out;
      }

      // 2. Dodge incoming projectiles by moving perpendicular to them.
      const th = incoming(me, obs);
      if (th) {
        const base = Math.atan2(th.vy, th.vx);
        const a1 = norm(base + Math.PI / 2), a2 = norm(base - Math.PI / 2);
        const want =
          Math.abs(norm(a1 - me.angle)) < Math.abs(norm(a2 - me.angle)) ? a1 : a2;
        drive(me, pickHeading(me.x, me.y, want), out, 1);
        return out;
      }

      // 3. Combat geometry.
      const enemy = obs.enemy;
      let enemyDist = Infinity, clear = false, aim = Math.PI, want = me.angle;
      if (enemy) {
        const dx = enemy.x - me.x, dy = enemy.y - me.y;
        enemyDist = Math.hypot(dx, dy);
        want = Math.atan2(dy, dx);
        aim = Math.abs(norm(want - me.angle));
        clear = los(me.x, me.y, enemy.x, enemy.y);
      }

      // 4. Fire the basic shell when lined up with a clear shot.
      if (enemy && clear && aim < 0.07 && enemyDist < 420 && me.cooldown === 0 && me.shellsLive < 5) {
        out.fire = true;
      }

      // 5. Use held weapon when the situation suits it.
      if (enemy && me.weapon) {
        const w = me.weapon;
        if (w === 'laser' && clear && aim < 0.05 && enemyDist < 460) out.special = true;
        else if (w === 'shotgun' && aim < 0.18 && enemyDist < 200) out.special = true;
        else if (w === 'rocket' && aim < 0.05 && enemyDist < 440) out.special = true;
        else if (w === 'burst' && clear && aim < 0.05 && enemyDist < 320) out.special = true;
        else if (w === 'missile' && enemyDist < 240) out.special = true;
        else if (w === 'mine' && enemyDist < 110) {
          // Drop a mine when the enemy is roughly facing us (coming for us).
          const facing = Math.abs(
            norm(Math.atan2(me.y - enemy.y, me.x - enemy.x) - enemy.angle)
          );
          if (facing < 0.5) out.special = true;
        }
      }

      // 6. Movement: pickups, kiting, or pursuit.
      const pick = nearestPickup(obs, me);
      if (!me.weapon && pick && (!enemy || enemyDist > 200)) {
        drive(me, navHeading(me, pick.x, pick.y), out, 1);
      } else if (enemy && clear && enemyDist < 150) {
        drive(me, want, out, 0);
        const back = clearHeading(me.x, me.y, norm(want + Math.PI));
        out.move = back ? -0.5 : 0;
      } else if (enemy && clear && enemyDist < 280) {
        drive(me, want, out, 0);
      } else if (enemy) {
        drive(me, navHeading(me, enemy.x, enemy.y), out, 1);
      } else {
        drive(me, navHeading(me, 448, 320), out, 0.5);
      }
      return out;
    },
  };
}
