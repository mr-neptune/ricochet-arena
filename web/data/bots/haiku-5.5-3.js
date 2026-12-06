// Blitz Rusher by claude-haiku-5-5
// Rushes the nearest enemy at close range, firing whenever a clear line is aligned and spending weapons on the first good shot instead of hoarding them. It sidesteps only imminent projectiles, detours for boxes only when no enemy is near, and drops a mine when an enemy is chasing it.
function makeBot(info) {
  const C = info.constants;
  const TAU = Math.PI * 2;
  const walls = info.maze.walls.map((r) => ({
    x0: r.x - 2, y0: r.y - 2, x1: r.x + r.w + 2, y1: r.y + r.h + 2,
  }));

  const wrap = (a) => {
    while (a > Math.PI) a -= TAU;
    while (a <= -Math.PI) a += TAU;
    return a;
  };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // Liang-Barsky segment vs wall test. True if the segment is unobstructed.
  function clearLine(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const p = [-dx, dx, -dy, dy];
    for (const r of walls) {
      const q = [x1 - r.x0, r.x1 - x1, y1 - r.y0, r.y1 - y1];
      let t0 = 0, t1 = 1, hit = true;
      for (let i = 0; i < 4 && hit; i++) {
        if (p[i] === 0) {
          if (q[i] < 0) hit = false;
        } else {
          const t = q[i] / p[i];
          if (p[i] < 0) {
            if (t > t1) hit = false;
            else if (t > t0) t0 = t;
          } else {
            if (t < t0) hit = false;
            else if (t < t1) t1 = t;
          }
        }
      }
      if (hit) return false;
    }
    return true;
  }

  // Returns a heading to sidestep an imminent projectile, or null.
  function dodgeHeading(obs) {
    const me = obs.self;
    const threats = [];
    for (const s of obs.shells) {
      if (s.mine) continue;
      if (s.owner !== me.id || s.age > C.SELF_GRACE) threats.push(s);
    }
    for (const m of obs.missiles) {
      if (m.owner !== me.id || m.age > C.MISSILE_GRACE) threats.push(m);
    }
    for (const r of obs.rockets) {
      if (r.owner !== me.id || r.age > C.ROCKET_GRACE) threats.push(r);
    }
    for (const f of obs.fragments) threats.push(f);

    let best = null, bestT = 1e9;
    for (const o of threats) {
      const v2 = o.vx * o.vx + o.vy * o.vy;
      if (v2 < 1e-6) continue;
      const rx = me.x - o.x, ry = me.y - o.y;
      const t = (rx * o.vx + ry * o.vy) / v2;
      if (t < 0 || t > 20 || t >= bestT) continue;
      const mx = rx - o.vx * t, my = ry - o.vy * t;
      if (Math.hypot(mx, my) < 22) {
        best = { mx, my, vx: o.vx, vy: o.vy };
        bestT = t;
      }
    }
    if (!best) return null;
    if (Math.hypot(best.mx, best.my) < 1e-3) return Math.atan2(best.vx, -best.vy);
    return Math.atan2(best.my, best.mx);
  }

  return {
    tick(obs) {
      const me = obs.self;
      const act = { move: 0, turn: 0, fire: false, special: false };
      if (!me || me.frozen) return act;

      let target = null, bd = 1e9;
      for (const e of obs.enemies) {
        if (!e.alive) continue;
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (d < bd) { bd = d; target = e; }
      }

      let want = dodgeHeading(obs);
      if (want === null) {
        if (!me.weapon && obs.pickups.length && (!target || bd > 260)) {
          let bp = null, pd = 1e9;
          for (const p of obs.pickups) {
            const d = Math.hypot(p.x - me.x, p.y - me.y);
            if (d < pd) { pd = d; bp = p; }
          }
          want = Math.atan2(bp.y - me.y, bp.x - me.x);
        } else if (target) {
          want = Math.atan2(target.y - me.y, target.x - me.x);
        }
      }
      if (want === null) return act;

      const diff = wrap(want - me.angle);
      act.turn = clamp(diff * 12, -1, 1);
      act.move = Math.abs(diff) < 1 ? 1 : 0.3;

      if (target) {
        const dx = target.x - me.x, dy = target.y - me.y, d = bd;
        const aimAbs = Math.abs(wrap(Math.atan2(dy, dx) - me.angle));
        const clear = clearLine(me.x, me.y, target.x, target.y);
        const chasing = Math.abs(wrap(Math.atan2(-dy, -dx) - target.angle)) < 0.6;

        switch (me.weapon) {
          case 'laser':
            if (aimAbs < 0.1 && d < 450) act.special = true;
            break;
          case 'shotgun':
            if (aimAbs < 0.2 && d < 200) act.special = true;
            break;
          case 'rocket':
            if (aimAbs < 0.05 && d < 700) act.special = true;
            break;
          case 'burst':
            if (aimAbs < 0.06 && clear && d < 400) act.special = true;
            break;
          case 'missile':
            if (aimAbs < 0.2 && d > 70 && d < 200) act.special = true;
            break;
          case 'mine':
            if (chasing && d > 40 && d < 170) act.special = true;
            break;
          default:
            break;
        }

        if (me.cooldown === 0 && me.shellsLive < C.MAX_SHELLS &&
            aimAbs < 0.05 && clear && d < 600) {
          act.fire = true;
        }
      }
      return act;
    },
  };
}
