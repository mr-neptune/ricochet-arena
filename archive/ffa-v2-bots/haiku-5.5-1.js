// Dodger Sniper by claude-haiku-5-5
// Each tick, simulate every nearby shell's bounced path and pick the move/turn that keeps my tank farthest from those paths while avoiding walls and facing the nearest enemy. Fire with lead when the enemy is aligned, within range, and has a clear line of sight.
function makeBot(info) {
  const K = info.constants;
  const WALLS = info.maze.walls;
  const AW = info.maze.width, AH = info.maze.height;
  const TR = K.TANK_R, SR = K.SHELL_R, CLR = TR + SR;
  const HOR = 30;

  // point-in-wall test; pad expands walls (tank radius) and bounds
  function inWall(x, y, pad) {
    if (x < pad || y < pad || x > AW - pad || y > AH - pad) return true;
    for (let i = 0; i < WALLS.length; i++) {
      const w = WALLS[i];
      if (x > w.x - pad && x < w.x + w.w + pad &&
          y > w.y - pad && y < w.y + w.h + pad) return true;
    }
    return false;
  }

  function wrap(d) {
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d <= -Math.PI) d += 2 * Math.PI;
    return d;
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

  // simulate a shell's future positions (with bounces), two half-steps per tick
  function simShell(s, out) {
    let x = s.x, y = s.y, vx = s.vx, vy = s.vy;
    const steps = Math.min(HOR, s.ttl);
    for (let k = 0; k < steps; k++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx * 0.5;
        if (inWall(nx, y, 0)) vx = -vx; else x = nx;
        const ny = y + vy * 0.5;
        if (inWall(x, ny, 0)) vy = -vy; else y = ny;
      }
      out[k] = [x, y];
    }
    return steps;
  }

  return {
    tick(obs) {
      const me = obs.self;
      const x = me.x, y = me.y, a = me.angle;

      // precompute trajectories of nearby shells
      const shells = [];
      for (const s of obs.shells) {
        if (Math.hypot(s.x - x, s.y - y) > 450) continue;
        const traj = new Array(HOR);
        const n = simShell(s, traj);
        if (n > 0) shells.push({ traj, n });
      }

      // nearest enemy and lead-aimed angle
      let tgt = null, best = Infinity;
      for (const e of obs.enemies) {
        const d = Math.hypot(e.x - x, e.y - y);
        if (d < best) { best = d; tgt = e; }
      }
      let aimAng = a;
      if (tgt) {
        const lead = 0.5 * K.TANK_SPEED * (best / K.SHELL_SPEED);
        const ax = tgt.x + Math.cos(tgt.angle) * lead;
        const ay = tgt.y + Math.sin(tgt.angle) * lead;
        aimAng = Math.atan2(ay - y, ax - x);
      }

      // evaluate candidate actions
      let bestScore = -Infinity;
      let bestMv = 0, bestTn = 0;
      for (const mv of [1, 0, -1]) {
        for (const tn of [-1, 0, 1]) {
          const na = a + tn * K.TURN_RATE;
          const sp = mv > 0 ? K.TANK_SPEED * mv : K.TANK_REVERSE * mv;
          const dx = sp * Math.cos(na), dy = sp * Math.sin(na);

          let minM = 80;
          let hitWall = false;
          for (let k = 1; k <= HOR; k++) {
            const px = x + dx * k, py = y + dy * k;
            if (inWall(px, py, TR)) { hitWall = true; break; }
            for (let j = 0; j < shells.length; j++) {
              const sh = shells[j];
              if (k - 1 < sh.n) {
                const q = sh.traj[k - 1];
                const m = Math.hypot(px - q[0], py - q[1]) - CLR;
                if (m < minM) minM = m;
              }
            }
          }

          let score = minM;
          if (hitWall) score -= 500;
          if (tgt) score -= 0.5 * Math.abs(wrap(na - aimAng));
          if (mv === 1) score += 1;

          if (score > bestScore) {
            bestScore = score;
            bestMv = mv;
            bestTn = tn;
          }
        }
      }

      // turn toward aim when the chosen turn is neutral and no danger
      if (tgt && bestTn === 0 && bestMv !== 0) {
        const diff = wrap(aimAng - a);
        if (Math.abs(diff) > 0.02) bestTn = diff > 0 ? 1 : -1;
      }

      // firing decision
      let fire = false;
      if (tgt && me.cooldown <= 0 && me.shellsLive < K.MAX_SHELLS) {
        const diff = Math.abs(wrap(aimAng - a));
        const tol = Math.atan2(TR * 0.9, best);
        const mx = x + Math.cos(a) * (CLR + 1);
        const my = y + Math.sin(a) * (CLR + 1);
        if (diff < tol && !inWall(mx, my, 0) && clearLine(x, y, tgt.x, tgt.y)) {
          fire = true;
        }
      }

      return { move: bestMv, turn: bestTn, fire };
    },
  };
}
