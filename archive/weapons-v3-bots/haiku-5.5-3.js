// Open Road Kiter by claude-haiku-5-5
// Never stops: it steers each tick toward the longest clear sightline while moving away from enemies and incoming projectiles, grabbing only uncontested boxes nearby. It fires only along a clean aligned line and drops mines when enemies close in.
function makeBot(info) {
  const C = info.constants;
  const TR = C.TANK_R;
  const walls = info.maze.walls;
  const TAU = Math.PI * 2;
  const NDIR = 24;
  const RANGE = 220;

  function norm(a) {
    while (a > Math.PI) a -= TAU;
    while (a <= -Math.PI) a += TAU;
    return a;
  }

  // Distance along a ray to the first wall (walls inflated by pad), capped at maxD.
  function rayDist(px, py, dx, dy, maxD, pad) {
    let best = maxD;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const x0 = w.x - pad, x1 = w.x + w.w + pad;
      const y0 = w.y - pad, y1 = w.y + w.h + pad;
      let t0 = -Infinity, t1 = Infinity;
      if (Math.abs(dx) < 1e-9) {
        if (px < x0 || px > x1) continue;
      } else {
        let ta = (x0 - px) / dx, tb = (x1 - px) / dx;
        if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
      }
      if (Math.abs(dy) < 1e-9) {
        if (py < y0 || py > y1) continue;
      } else {
        let ta = (y0 - py) / dy, tb = (y1 - py) / dy;
        if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
      }
      if (t1 >= t0 && t1 >= 0) {
        const e = t0 > 0 ? t0 : 0;
        if (e < best) best = e;
      }
    }
    return best;
  }

  return {
    tick(obs) {
      const me = obs.self;
      const out = { move: 0, turn: 0, fire: false, special: false };
      if (!me || me.frozen) return out;

      const ax = me.x, ay = me.y, a = me.angle;
      const enemies = obs.enemies.filter(e => e.alive);

      // Nearby uncontested weapon box to steer toward (only when empty-handed).
      let goal = null, goalD = 320;
      if (!me.weapon) {
        for (const p of obs.pickups) {
          const d = Math.hypot(p.x - ax, p.y - ay);
          if (d >= goalD) continue;
          let contested = false;
          for (const e of enemies) {
            if (Math.hypot(e.x - p.x, e.y - p.y) < d - 10) { contested = true; break; }
          }
          if (!contested) { goal = p; goalD = d; }
        }
      }

      // Nearest enemy, used for aiming and for the bias toward sniping range.
      let tgt = null, td = Infinity;
      for (const e of enemies) {
        const d = Math.hypot(e.x - ax, e.y - ay);
        if (d < td) { td = d; tgt = e; }
      }
      const angT = tgt ? Math.atan2(tgt.y - ay, tgt.x - ax) : 0;

      const threats = obs.shells.concat(obs.missiles, obs.rockets);

      // Pick the heading with the best mix of open sightline and safety.
      let bestH = a, bestS = -Infinity;
      for (let k = 0; k < NDIR; k++) {
        const h = -Math.PI + (k + 0.5) * TAU / NDIR;
        const dx = Math.cos(h), dy = Math.sin(h);
        let s = rayDist(ax, ay, dx, dy, RANGE, TR);

        // Flee from enemies: penalise headings pointing at them.
        for (const e of enemies) {
          const ex = e.x - ax, ey = e.y - ay;
          const ed = Math.hypot(ex, ey);
          if (ed > 450 || ed < 1e-6) continue;
          const cs = (ex * dx + ey * dy) / ed;
          s -= 90 * cs * (1 - ed / 450);
        }

        // Dodge incoming projectiles: penalise headings pointing at them.
        for (const p of threats) {
          const px = p.x - ax, py = p.y - ay;
          const pd = Math.hypot(px, py);
          if (pd > 120 || pd < 1e-6) continue;
          const cs = (px * dx + py * dy) / pd;
          if (cs > 0) s -= 60 * cs * (1 - pd / 120);
        }

        // Keep a loose sniping distance from the nearest enemy.
        if (tgt && td > 200) {
          s += 15 * Math.cos(norm(h - angT));
        }

        // Pull toward a contested-free box.
        if (goal) {
          const ang = Math.atan2(goal.y - ay, goal.x - ax);
          s += 60 * Math.cos(norm(h - ang));
        }

        // Turning costs time, so prefer headings near the current one.
        s -= 25 * Math.abs(norm(h - a)) / Math.PI;
        s += Math.random() * 2;

        if (s > bestS) { bestS = s; bestH = h; }
      }

      const diff = norm(bestH - a);
      out.turn = Math.max(-1, Math.min(1, diff * 5));
      out.move = Math.abs(diff) < 0.5 ? 1 : 0.25;

      // Weapons and firing: only along a clear, aligned line of fire.
      if (tgt) {
        const df = Math.abs(norm(angT - a));
        const aim = df < Math.min(0.2, 8 / Math.max(td, 1));
        const clearShot = aim && rayDist(ax, ay, Math.cos(a), Math.sin(a), td + 1, 0) > td;

        if (me.weapon === 'laser' && aim && td < 700) {
          out.special = true;
        } else if (me.weapon === 'rocket' && aim && td < 800) {
          out.special = true; // rockets pass through walls, so no wall check needed
        } else if (me.weapon === 'shotgun' && df < 0.25 && td < 180) {
          out.special = true;
        } else if (me.weapon === 'missile' && df < 0.25 && td > 250 && td < 600 && enemies.length <= 2) {
          out.special = true;
        } else if (me.weapon === 'mine' && td < 260) {
          out.special = true; // drop behind us as we flee; it arms after 90 ticks
        }

        if (!out.special && clearShot && td < 500 && me.cooldown === 0 && me.shellsLive < 5) {
          out.fire = true;
        }
      }

      return out;
    },
  };
}
