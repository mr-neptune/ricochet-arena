// Turret Camper by claude-haiku-5-5
// The bot holds a fixed post, never chases, and turns to track the nearest enemy, firing only with a clear line of fire. It grabs boxes only when no enemy is near, drops mines behind itself to guard its post, dodges incoming projectiles, and moves only to stay in the safe zone.
function makeBot(info) {
  const K = info.constants;
  const WALLS = info.maze.walls;
  const R = K.TANK_R;
  let camp = null;
  let mineHold = 0;
  let goalPickup = null;

  const inWall = (x, y, pad) => {
    for (let i = 0; i < WALLS.length; i++) {
      const w = WALLS[i];
      if (x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad) return true;
    }
    return false;
  };
  const clearLine = (x0, y0, x1, y1) => {
    const dx = x1 - x0, dy = y1 - y0;
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (inWall(x0 + dx * t, y0 + dy * t, 1)) return false;
    }
    return true;
  };
  const angDiff = (from, to) => {
    let d = to - from;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const inRect = (x, y, r) => x >= r.x0 + R && x <= r.x1 - R && y >= r.y0 + R && y <= r.y1 - R;

  return {
    tick(obs) {
      const act = { move: 0, turn: 0, fire: false, special: false };
      const me = obs.self;
      if (!me || me.frozen) return act;
      const x = me.x, y = me.y, a = me.angle;
      if (!camp) camp = { x, y };
      const foes = obs.enemies.filter(e => e.alive);
      const mines = obs.mines || [];

      const blockedAhead = (dist) => {
        const px = x + Math.cos(a) * dist, py = y + Math.sin(a) * dist;
        if (inWall(px, py, R)) return true;
        for (const m of mines) if (Math.hypot(m.x - px, m.y - py) < 40) return true;
        return false;
      };
      const steer = (tx, ty) => {
        const diff = angDiff(a, Math.atan2(ty - y, tx - x));
        act.turn = clamp(diff / (K.TURN_RATE * 10), -1, 1);
        return diff;
      };
      const driveTo = (tx, ty) => {
        const diff = steer(tx, ty);
        if (blockedAhead(24)) { act.move = 0; act.turn = 1; }
        else act.move = Math.abs(diff) < 0.6 ? 1 : 0.3;
      };

      // Nearest enemy overall, and nearest enemy with a clear line.
      let nearest = null, nearD = Infinity;
      let seen = null, seenD = Infinity;
      for (const e of foes) {
        const d = Math.hypot(e.x - x, e.y - y);
        if (d < nearD) { nearD = d; nearest = e; }
        if (d < seenD && clearLine(x, y, e.x, e.y)) { seenD = d; seen = e; }
      }
      const aimT = seen || nearest;
      const aimD = seen ? seenD : nearD;
      const hasLos = !!seen;

      // Zone handling: leave the closed area or prepare for the next ring.
      const z = obs.zone;
      let goal = null;
      if (!inRect(x, y, z.safe)) {
        goal = { x: (z.safe.x0 + z.safe.x1) / 2, y: (z.safe.y0 + z.safe.y1) / 2 };
      } else if (z.ticksToNext != null && z.ticksToNext < 900 && z.nextSafe && !inRect(x, y, z.nextSafe)) {
        goal = { x: (z.nextSafe.x0 + z.nextSafe.x1) / 2, y: (z.nextSafe.y0 + z.nextSafe.y1) / 2 };
      }
      if (goal) camp = goal;

      // Box pickup: only when no enemy is close.
      if (goalPickup && me.weapon) { camp = { x, y }; goalPickup = null; }
      if (!goal && !me.weapon && !goalPickup && nearD > 280) {
        let best = null, bd = 200;
        for (const p of obs.pickups) {
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < bd) { bd = d; best = p; }
        }
        if (best) goalPickup = { id: best.id };
      }
      let dest = camp;
      if (goal) dest = goal;
      else if (goalPickup) {
        const p = obs.pickups.find(q => q.id === goalPickup.id);
        if (!p || nearD < 220) goalPickup = null;
        else dest = { x: p.x, y: p.y };
      }

      // Dodge incoming projectiles.
      let danger = false;
      const incoming = obs.shells.concat(obs.fragments || [], obs.rockets || []);
      for (const s of incoming) {
        if (s.owner === me.id) continue;
        const dx = x - s.x, dy = y - s.y;
        if (Math.hypot(dx, dy) < 45 && s.vx * dx + s.vy * dy > 0) { danger = true; break; }
      }

      // Movement or aiming.
      let diff = null;
      if (Math.hypot(dest.x - x, dest.y - y) > 10) {
        driveTo(dest.x, dest.y);
      } else if (aimT) {
        diff = steer(aimT.x, aimT.y);
      }
      if (danger) act.move = blockedAhead(25) ? -1 : 1;

      // Shooting.
      if (diff !== null && aimT) {
        const ad = Math.abs(diff);
        if (hasLos && aimD < 450 && ad < 0.07 && me.cooldown === 0 && me.shellsLive < 5) act.fire = true;

        switch (me.weapon) {
          case 'laser':
            if (hasLos && ad < 0.04 && aimD < 480) act.special = true;
            break;
          case 'rocket':
            if (ad < 0.05 && aimD < 650) act.special = true;
            break;
          case 'shotgun':
            if (ad < 0.2 && aimD < 260) act.special = true;
            break;
          case 'burst':
            if (hasLos && ad < 0.06 && aimD < 400) act.special = true;
            break;
          case 'missile':
            if (hasLos && ad < 0.12 && aimD < 340) act.special = true;
            break;
          case 'mine':
            if (aimD < 240 && mineHold === 0) { act.special = true; mineHold = 60; }
            break;
        }
      }

      // After dropping a mine, back away from it so the blast cannot reach us.
      if (mineHold > 0) { act.move = -1; mineHold--; }

      return act;
    },
  };
}
