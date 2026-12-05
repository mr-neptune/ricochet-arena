// Dodge Hunter by claude-haiku-5-5
// Each tick it sums escape vectors from every projectile whose straight-line path passes near the tank, and it steers out of their lines before anything else. Otherwise it leads and aims at the nearest enemy, fires shells along clear lines of sight, saves lasers, shotguns, rockets and bursts for close aligned shots, drops mines when an enemy chases from behind, and collects boxes when no enemy is close.
function makeBot(info) {
  const C = info.constants;
  const WALLS = info.maze.walls;
  const TWO_PI = Math.PI * 2;
  const prev = {};
  const vel = {};
  const NOOP = { move: 0, turn: 0, fire: false, special: false };

  const wrap = (a) => {
    while (a > Math.PI) a -= TWO_PI;
    while (a <= -Math.PI) a += TWO_PI;
    return a;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const isWall = (x, y) => {
    for (const w of WALLS) {
      if (x >= w.x - 2 && x <= w.x + w.w + 2 && y >= w.y - 2 && y <= w.y + w.h + 2) return true;
    }
    return false;
  };

  const hasLOS = (x1, y1, x2, y2) => {
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 12));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (isWall(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return false;
    }
    return true;
  };

  const wallAhead = (x, y, a) =>
    isWall(x + Math.cos(a) * 14, y + Math.sin(a) * 14) ||
    isWall(x + Math.cos(a) * 28, y + Math.sin(a) * 28);

  const steerTo = (desired, cur) => {
    let d = wrap(desired - cur);
    let mv = 1;
    if (Math.abs(d) > Math.PI / 2) {
      d = wrap(desired + Math.PI - cur);
      mv = -1;
    }
    return {
      move: mv * clamp(1 - Math.abs(d) / 0.8, 0, 1),
      turn: clamp(d * 8, -1, 1),
      fire: false,
      special: false,
    };
  };

  const finish = (a, s) => {
    if (a.move > 0 && wallAhead(s.x, s.y, s.angle)) {
      a.move = -0.5;
      a.turn = 1;
    }
    return a;
  };

  // Returns an escape push vector if a projectile's straight-line path
  // comes close to the tank within the horizon, else null.
  const push = (s, x, y, vx, vy, r, hz) => {
    const v2 = vx * vx + vy * vy;
    if (v2 < 1e-6) return null;
    const rx = s.x - x, ry = s.y - y;
    let t = (rx * vx + ry * vy) / v2;
    if (t < -5 || t > hz) return null;
    t = Math.max(t, 0);
    const dx = rx - vx * t, dy = ry - vy * t;
    const d = Math.hypot(dx, dy);
    const lim = C.TANK_R + r + 8;
    if (d > lim) return null;
    let ux, uy;
    if (d > 1e-3) {
      ux = dx / d;
      uy = dy / d;
    } else {
      const L = Math.sqrt(v2);
      ux = -vy / L;
      uy = vx / L;
    }
    const w = (1 + (lim - d) / lim) / (t + 4);
    return [ux * w, uy * w];
  };

  const think = (obs) => {
    const s = obs.self;
    if (!s || s.frozen) return NOOP;

    for (const e of obs.enemies) {
      const p = prev[e.id];
      if (p) vel[e.id] = { x: e.x - p.x, y: e.y - p.y };
      prev[e.id] = { x: e.x, y: e.y };
    }

    const enemies = obs.enemies.filter((t) => t.alive);
    if (!enemies.length) return NOOP;

    // 1) Dodge incoming projectiles and our own mines.
    let px = 0, py = 0;
    const add = (r) => {
      if (r) { px += r[0]; py += r[1]; }
    };
    for (const p of obs.shells) {
      if (p.owner === s.id && p.age < C.SELF_GRACE) continue;
      const r = p.kind === 'burst' ? C.BURST_R : p.kind === 'pellet' ? C.PELLET_R : C.SHELL_R;
      add(push(s, p.x, p.y, p.vx, p.vy, r, 40));
    }
    for (const l of obs.lasers) {
      if (l.owner === s.id && l.bounces === 0) continue;
      add(push(s, l.x, l.y, l.vx, l.vy, C.LASER_R, 12));
    }
    for (const r of obs.rockets) {
      if (r.owner === s.id && r.age < C.ROCKET_GRACE) continue;
      add(push(s, r.x, r.y, r.vx, r.vy, C.ROCKET_R, 40));
    }
    for (const f of obs.fragments) add(push(s, f.x, f.y, f.vx, f.vy, C.FRAG_R, 25));
    for (const m of obs.missiles) {
      if (m.owner === s.id && m.age < C.MISSILE_GRACE) continue;
      add(push(s, m.x, m.y, m.vx, m.vy, C.MISSILE_R, 60));
    }
    for (const m of obs.mines) {
      const dx = s.x - m.x, dy = s.y - m.y, d = Math.hypot(dx, dy);
      if (d < 45 && d > 0.01) {
        const w = ((45 - d) / 45) * 1.5;
        px += (dx / d) * w;
        py += (dy / d) * w;
      }
    }
    if (Math.hypot(px, py) > 0.01) {
      return finish(steerTo(Math.atan2(py, px), s.angle), s);
    }

    // 2) Pick the nearest enemy and lead its position.
    let e = enemies[0], best = Infinity;
    for (const t of enemies) {
      const d = Math.hypot(t.x - s.x, t.y - s.y);
      if (d < best) { best = d; e = t; }
    }
    const dist = Math.max(best, 1);
    const v = vel[e.id] || { x: 0, y: 0 };
    const tt = clamp(dist / C.SHELL_SPEED, 0, 60);
    const aim = Math.atan2(e.y + v.y * tt - s.y, e.x + v.x * tt - s.x);
    const diff = wrap(aim - s.angle);
    const adiff = Math.abs(diff);
    const tol = clamp(12 / dist, 0.025, 0.3);
    const los = hasLOS(s.x, s.y, e.x, e.y);
    const aligned = adiff < tol;
    const behind =
      (e.x - s.x) * Math.cos(s.angle) + (e.y - s.y) * Math.sin(s.angle) < 0;

    // 3) Shooting.
    const fire = aligned && los && s.cooldown === 0 && s.shellsLive < 5;
    let special = false;
    switch (s.weapon) {
      case 'laser':   special = dist < 650 && adiff < 0.03; break;
      case 'shotgun': special = dist < 260 && adiff < 0.2; break;
      case 'missile': special = dist < 240 && adiff < 0.05 && los; break;
      case 'rocket':  special = dist < 500 && aligned; break;
      case 'burst':   special = dist < 400 && aligned && los; break;
      case 'mine':    special = dist < 120 && behind; break;
    }

    // 4) Movement: grab boxes when no enemy is close, otherwise hunt.
    let act;
    if (!s.weapon && obs.pickups.length && dist > 200) {
      let pk = obs.pickups[0], pd = Infinity;
      for (const p of obs.pickups) {
        const d = Math.hypot(p.x - s.x, p.y - s.y);
        if (d < pd) { pd = d; pk = p; }
      }
      act = steerTo(Math.atan2(pk.y - s.y, pk.x - s.x), s.angle);
    } else {
      const mv = dist > 230 ? 1 : dist < 130 ? -0.6 : 0.25;
      act = {
        move: mv * clamp(1 - adiff, 0.2, 1),
        turn: clamp(diff * 8, -1, 1),
        fire: false,
        special: false,
      };
    }
    act.fire = fire;
    act.special = special;
    return finish(act, s);
  };

  return {
    tick(obs) {
      try {
        return think(obs);
      } catch (err) {
        return NOOP;
      }
    },
  };
}
