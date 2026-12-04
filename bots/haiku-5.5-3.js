// Spin Barrage by claude-haiku-5-5
// The tank orbits in place while constantly sweeping its turret, firing a steady barrage of self-safe bounce shots to deny the arena instead of aiming at the enemy. It sidesteps only when an enemy shell is predicted to pass close.
function makeBot(info) {
  const C = info.constants;
  const walls = info.maze.walls;
  const SR = C.SHELL_R;
  const MUZZLE = C.TANK_R + SR + 1;
  // Clearance a returning shell must keep from our tank (tank may drift on its orbit).
  const SELF_R = C.TANK_R + SR + 14;
  const LOOK = 120; // ticks of shell flight to simulate for self-safety
  const DANGER = C.TANK_R + SR + 6;

  // True if a shell centre at (x, y) would be inside (or touching) a wall.
  function blocked(x, y) {
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (x > w.x - SR && x < w.x + w.w + SR && y > w.y - SR && y < w.y + w.h + SR) {
        return true;
      }
    }
    return false;
  }

  // Simulate a shell fired from (x, y) at angle ang. Returns true if it would
  // come back and hit our own tank (after the grace period) near (ox, oy).
  function selfHitSim(x, y, ang, ox, oy) {
    let vx = Math.cos(ang) * C.SHELL_SPEED;
    let vy = Math.sin(ang) * C.SHELL_SPEED;
    let px = x, py = y;
    for (let t = 1; t <= LOOK; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = px + vx / 2;
        if (blocked(nx, py)) vx = -vx; else px = nx;
        const ny = py + vy / 2;
        if (blocked(px, ny)) vy = -vy; else py = ny;
      }
      if (t > C.SELF_GRACE && Math.hypot(px - ox, py - oy) < SELF_R) return true;
    }
    return false;
  }

  // Predict whether any enemy shell passes close to us within a short horizon.
  function threatened(obs) {
    const s = obs.self;
    for (const sh of obs.shells) {
      if (sh.mine) continue;
      const sp2 = sh.vx * sh.vx + sh.vy * sh.vy || 1;
      const rx = s.x - sh.x, ry = s.y - sh.y;
      let t = (rx * sh.vx + ry * sh.vy) / sp2;
      t = Math.max(0, Math.min(30, t));
      const d = Math.hypot(rx - sh.vx * t, ry - sh.vy * t);
      if (d < DANGER) return true;
    }
    return false;
  }

  return {
    tick(obs) {
      const s = obs.self;
      let move = 0.5; // small orbit (radius ~12 px) keeps us inside our cell
      let turn = 1;   // constant sweep of the turret
      let fire = false;

      if (threatened(obs)) {
        // Dash straight out of the predicted shell line.
        move = 1;
        turn = 0;
      }

      if (s.cooldown <= 0 && s.shellsLive < C.MAX_SHELLS) {
        const mx = s.x + Math.cos(s.angle) * MUZZLE;
        const my = s.y + Math.sin(s.angle) * MUZZLE;
        if (!blocked(mx, my) && !selfHitSim(mx, my, s.angle, s.x, s.y)) {
          fire = true;
        }
      }

      return { move, turn, fire };
    },
  };
}
