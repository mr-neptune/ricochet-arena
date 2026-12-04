// Lead Chaser by claude-haiku-5-5
// Pursue the nearest enemy aggressively, leading its tracked velocity and firing only on clear straight lines of fire, with no bounce simulation. Dodge any incoming shell whose straight-line closest approach threatens my tank by stepping sideways off its path.
function makeBot(info) {
  const C = info.constants;
  const walls = info.maze.walls;
  const TR = C.TANK_R;
  const SR = C.SHELL_R;
  const TWO_PI = Math.PI * 2;
  const DODGE_R = TR + SR + 12;
  const DODGE_R2 = DODGE_R * DODGE_R;
  const prev = {};

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function angDiff(a, b) {
    let d = b - a;
    while (d > Math.PI) d -= TWO_PI;
    while (d <= -Math.PI) d += TWO_PI;
    return d;
  }

  // Is the straight segment (x0,y0)-(x1,y1) free of walls?
  function segClear(x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      let t0 = 0, t1 = 1;
      if (Math.abs(dx) < 1e-9) {
        if (x0 < w.x || x0 > w.x + w.w) continue;
      } else {
        let a = (w.x - x0) / dx, b = (w.x + w.w - x0) / dx;
        if (a > b) { const q = a; a = b; b = q; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) continue;
      }
      if (Math.abs(dy) < 1e-9) {
        if (y0 < w.y || y0 > w.y + w.h) continue;
      } else {
        let a = (w.y - y0) / dy, b = (w.y + w.h - y0) / dy;
        if (a > b) { const q = a; a = b; b = q; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) continue;
      }
      return false;
    }
    return true;
  }

  // Is a circle of radius r at (x,y) overlapping any wall?
  function blocked(x, y, r) {
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const cx = clamp(x, w.x, w.x + w.w);
      const cy = clamp(y, w.y, w.y + w.h);
      const ddx = x - cx, ddy = y - cy;
      if (ddx * ddx + ddy * ddy < r * r) return true;
    }
    return false;
  }

  // Find the most urgent incoming shell (straight-line closest approach).
  // Returns an escape heading or null.
  function dodgeAngle(s, shells) {
    let bestT = Infinity, bestAng = null;
    for (let i = 0; i < shells.length; i++) {
      const sh = shells[i];
      if (sh.mine && sh.age <= C.SELF_GRACE) continue;
      const vx = sh.vx, vy = sh.vy;
      const v2 = vx * vx + vy * vy;
      if (v2 < 1e-9) continue;
      const px = s.x - sh.x, py = s.y - sh.y;
      let t = (px * vx + py * vy) / v2;
      if (t < 0) continue;            // already past us
      if (t > 45) continue;           // too far away in time
      const cx = px - vx * t, cy = py - vy * t;
      if (cx * cx + cy * cy < DODGE_R2) {
        if (t < bestT) {
          bestT = t;
          const len = Math.hypot(cx, cy);
          if (len > 1e-6) {
            bestAng = Math.atan2(cy, cx);
          } else {
            bestAng = Math.atan2(vx, -vy);
          }
        }
      }
    }
    return bestAng;
  }

  return {
    tick(obs) {
      const s = obs.self;
      const enemies = obs.enemies || [];
      const shells = obs.shells || [];

      // Track enemy velocities for leading.
      const vel = {};
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        const p = prev[e.id];
        vel[e.id] = p ? { x: e.x - p.x, y: e.y - p.y } : { x: 0, y: 0 };
        prev[e.id] = { x: e.x, y: e.y };
      }

      // Priority 1: dodge incoming shells by stepping off their line.
      const esc = dodgeAngle(s, shells);
      if (esc !== null) {
        const d = angDiff(s.angle, esc);
        const turn = clamp(d * 8, -1, 1);
        const move = Math.abs(d) < 0.6 ? 1 : 0.3;
        return { move, turn, fire: false };
      }

      if (!enemies.length) {
        return { move: 0, turn: 0, fire: false };
      }

      // Pick nearest enemy.
      let e = enemies[0], bd = Infinity;
      for (let i = 0; i < enemies.length; i++) {
        const c = enemies[i];
        const dd = (c.x - s.x) * (c.x - s.x) + (c.y - s.y) * (c.y - s.y);
        if (dd < bd) { bd = dd; e = c; }
      }
      const ev = vel[e.id] || { x: 0, y: 0 };

      // Lead the target: iterate shell flight time.
      let tx = e.x, ty = e.y;
      for (let it = 0; it < 3; it++) {
        const dist = Math.hypot(tx - s.x, ty - s.y);
        const t = dist / C.SHELL_SPEED;
        tx = e.x + ev.x * t;
        ty = e.y + ev.y * t;
      }

      const aimAng = Math.atan2(ty - s.y, tx - s.x);
      const d = angDiff(s.angle, aimAng);
      const dist = Math.hypot(e.x - s.x, e.y - s.y);

      // Wall ahead? back off and turn.
      const cs = Math.cos(s.angle), sn = Math.sin(s.angle);
      if (blocked(s.x + cs * (TR + 14), s.y + sn * (TR + 14), 3)) {
        return { move: -0.5, turn: d >= 0 ? 1 : -1, fire: false };
      }

      const turn = clamp(d * 8, -1, 1);
      let move = Math.abs(d) > 0.8 ? 0.2 : 1;
      if (dist < 90) move = Math.min(move, 0.5);

      // Fire when lined up and the direct line is clear.
      const muzzleX = s.x + cs * (TR + SR + 1);
      const muzzleY = s.y + sn * (TR + SR + 1);
      const fire =
        s.cooldown <= 0 &&
        s.shellsLive < C.MAX_SHELLS &&
        Math.abs(d) < 0.06 &&
        dist < 700 &&
        segClear(muzzleX, muzzleY, e.x, e.y);

      return { move, turn, fire };
    },
  };
}
