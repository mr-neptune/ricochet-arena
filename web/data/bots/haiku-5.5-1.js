// Hunter Warden by claude-haiku-5-5
// Dodges incoming shells, missiles, and rockets by sidestepping their flight lines, then hunts the nearest enemy at mid range, firing when aligned with a clear line of sight. Weapons are fired when their range and aim suit the target, and an unarmed tank detours for nearby boxes when no enemy is close.
function makeBot(info) {
  const C = info.constants;
  const walls = info.maze.walls;
  const TWO = Math.PI * 2;

  function norm(a) {
    while (a > Math.PI) a -= TWO;
    while (a <= -Math.PI) a += TWO;
    return a;
  }

  function inWall(x, y, m) {
    for (const w of walls) {
      if (x > w.x - m && x < w.x + w.w + m && y > w.y - m && y < w.y + w.h + m) return true;
    }
    return false;
  }

  function clearLine(x1, y1, x2, y2) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(1, Math.ceil(d / 6));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (inWall(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0)) return false;
    }
    return true;
  }

  function turnDiff(from, to) {
    return norm(to - from);
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  return {
    tick(obs) {
      const act = { move: 0, turn: 0, fire: false, special: false };
      const me = obs.self;
      if (!me || me.frozen) return act;

      // ---- Threat detection: projectiles heading toward us ----
      const threats = [];
      for (const s of obs.shells) {
        if (s.owner === me.id && s.age < C.SELF_GRACE) continue;
        threats.push({ x: s.x, y: s.y, vx: s.vx, vy: s.vy });
      }
      for (const r of obs.rockets) {
        if (r.owner === me.id && r.age < C.ROCKET_GRACE) continue;
        threats.push({ x: r.x, y: r.y, vx: r.vx, vy: r.vy });
      }

      let evadeAngle = null;
      let bestTime = Infinity;
      for (const t of threats) {
        const vs = Math.hypot(t.vx, t.vy);
        if (vs < 1e-6) continue;
        const rx = me.x - t.x;
        const ry = me.y - t.y;
        const along = (rx * t.vx + ry * t.vy) / vs;
        if (along <= 0) continue;
        const timeToPass = along / vs;
        if (timeToPass > 50) continue;
        const side = (rx * (-t.vy) + ry * t.vx) / vs; // signed offset from shell line
        if (Math.abs(side) > 22) continue;
        const sign = side < 0 ? -1 : 1;
        const ex = sign * (-t.vy / vs);
        const ey = sign * (t.vx / vs);
        if (timeToPass < bestTime) {
          bestTime = timeToPass;
          evadeAngle = Math.atan2(ey, ex);
        }
      }

      // Missiles chasing us or fleeing toward us: run directly away when close
      for (const m of obs.missiles) {
        if (m.owner === me.id && m.target !== me.id) continue;
        const d = Math.hypot(me.x - m.x, me.y - m.y);
        if (d < 130 && bestTime > 0) {
          evadeAngle = Math.atan2(me.y - m.y, me.x - m.x);
          bestTime = 0;
        }
      }

      if (evadeAngle !== null) {
        const d = turnDiff(me.angle, evadeAngle);
        act.turn = clamp(d * 8, -1, 1);
        act.move = Math.abs(d) < 0.8 ? 1 : 0.2;
        return act;
      }

      // ---- Wall avoidance ----
      const ahead = { x: me.x + Math.cos(me.angle) * 28, y: me.y + Math.sin(me.angle) * 28 };
      const blocked = inWall(ahead.x, ahead.y, C.TANK_R);

      // ---- Pickup seeking when unarmed and no enemy is close ----
      const e = obs.enemy;
      if (!e) return act;
      const eDist = Math.hypot(e.x - me.x, e.y - me.y);
      let targetAngle = Math.atan2(e.y - me.y, e.x - me.x);
      let seeking = false;

      if (!me.weapon && obs.pickups.length && eDist > 200) {
        let best = null;
        let bd = Infinity;
        for (const p of obs.pickups) {
          const d = Math.hypot(p.x - me.x, p.y - me.y);
          if (d < bd) { bd = d; best = p; }
        }
        if (best && bd < 350) {
          targetAngle = Math.atan2(best.y - me.y, best.x - me.x);
          seeking = true;
        }
      }

      const dist = eDist;
      const ang = Math.atan2(e.y - me.y, e.x - me.x);
      const diff = Math.abs(turnDiff(me.angle, ang));
      const los = clearLine(me.x, me.y, e.x, e.y);

      // ---- Weapon use ----
      const w = me.weapon;
      if (w) {
        if (w === 'laser' && diff < 0.1 && dist < 480) act.special = true;
        else if (w === 'rocket' && diff < 0.05 && dist < 500) act.special = true;
        else if (w === 'burst' && diff < 0.06 && dist < 350 && los) act.special = true;
        else if (w === 'shotgun' && diff < 0.25 && dist < 220) act.special = true;
        else if (w === 'missile' && diff < 0.08 && dist < 350 && los) act.special = true;
        else if (w === 'mine' && dist < 90) act.special = true;
      }

      // ---- Standard shot ----
      if (!act.special && diff < 0.05 && los && dist < 450 && me.cooldown === 0 && me.shellsLive < 5) {
        act.fire = true;
      }

      // ---- Movement ----
      const aimAngle = seeking ? targetAngle : ang;
      const td = turnDiff(me.angle, aimAngle);
      act.turn = clamp(td * 8, -1, 1);

      if (blocked) {
        act.turn = 1;
        act.move = -0.5;
        return act;
      }

      if (seeking) {
        act.move = Math.abs(td) < 0.7 ? 1 : 0.3;
      } else if (dist > 260) {
        act.move = 1;
      } else if (dist < 100) {
        act.move = -0.3;
      } else {
        act.move = 0.4;
      }
      return act;
    },
  };
}
