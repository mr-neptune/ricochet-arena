// Ricochet Lite by claude-haiku-5-5
// Scans 72 headings with a cheap bounce simulation and fires only at verified hits that avoid self-collision, using a refined fine search near the best angle. Movement evaluates a short lookahead against incoming shells and keeps a preferred distance from the enemy.
function makeBot(info) {
  const C = info.constants;
  const W = info.maze.width, H = info.maze.height;
  const S = C.SHELL_SPEED, TR = C.TANK_R, SR = C.SHELL_R, HIT = TR + SR;
  const GRACE = C.SELF_GRACE;
  const AIM_K = 150, HT = 10;

  const wallG = new Uint8Array(W * H);
  const tankG = new Uint8Array(W * H);
  const paint = (g, x0, y0, x1, y1) => {
    const xa = Math.max(0, Math.floor(x0)), xb = Math.min(W - 1, Math.ceil(x1) - 1);
    const ya = Math.max(0, Math.floor(y0)), yb = Math.min(H - 1, Math.ceil(y1) - 1);
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++) g[y * W + x] = 1;
  };
  for (const r of info.maze.walls) {
    paint(wallG, r.x, r.y, r.x + r.w, r.y + r.h);
    paint(tankG, r.x - TR, r.y - TR, r.x + r.w + TR, r.y + r.h + TR);
  }

  const inG = (g, x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return true;
    return g[iy * W + ix] === 1;
  };

  // Shared scratch shell state (avoids allocation in hot loops).
  const P = { x: 0, y: 0, vx: 0, vy: 0 };
  const stepP = () => {
    for (let h = 0; h < 2; h++) {
      const nx = P.x + P.vx / 2;
      if (inG(wallG, nx, P.y)) P.vx = -P.vx; else P.x = nx;
      const ny = P.y + P.vy / 2;
      if (inG(wallG, P.x, ny)) P.vy = -P.vy; else P.y = ny;
    }
  };

  const nd = (a) => {
    a = (a + Math.PI) % (2 * Math.PI);
    if (a < 0) a += 2 * Math.PI;
    return a - Math.PI;
  };
  const ad = (a, b) => nd(a - b);

  // >0: tick at which shell hits enemy; -2: would hit self; -1: nothing.
  const simShot = (x0, y0, ang, en, ev) => {
    const d = TR + SR + 1;
    let x = x0 + Math.cos(ang) * d, y = y0 + Math.sin(ang) * d;
    if (inG(wallG, x, y)) { x = x0; y = y0; }
    P.x = x; P.y = y; P.vx = S * Math.cos(ang); P.vy = S * Math.sin(ang);
    for (let k = 1; k <= AIM_K; k++) {
      stepP();
      if (k > GRACE) {
        const sx = P.x - x0, sy = P.y - y0;
        if (sx * sx + sy * sy < (HIT + 3) * (HIT + 3)) return -2;
      }
      const dx = P.x - (en.x + ev.x * k), dy = P.y - (en.y + ev.y * k);
      if (dx * dx + dy * dy < HIT * HIT) return k;
    }
    return -1;
  };

  let prevE = null;
  let ev = { x: 0, y: 0 };

  return {
    tick(obs) {
      try {
        const self = obs.self, en = obs.enemy;
        if (prevE) ev = { x: en.x - prevE.x, y: en.y - prevE.y };
        prevE = { x: en.x, y: en.y };

        // Coarse scan over 72 headings, keep the one closest to current heading.
        let aimA = null, bestDiff = Infinity;
        for (let i = 0; i < 72; i++) {
          const a = -Math.PI + i * (Math.PI / 36);
          if (simShot(self.x, self.y, a, en, ev) > 0) {
            const df = Math.abs(ad(a, self.angle));
            if (df < bestDiff) { bestDiff = df; aimA = a; }
          }
        }
        // Fine refinement around the best coarse hit.
        if (aimA !== null) {
          const c = aimA;
          let fineBest = null, fineDiff = Infinity;
          for (let j = -9; j <= 9; j++) {
            const a = c + j * 0.01;
            if (simShot(self.x, self.y, a, en, ev) > 0) {
              const df = Math.abs(ad(a, self.angle));
              if (df < fineDiff) { fineDiff = df; fineBest = a; }
            }
          }
          if (fineBest !== null) aimA = fineBest;
        }
        if (aimA === null) aimA = Math.atan2(en.y - self.y, en.x - self.x);

        // Fire only if the current heading yields a verified hit.
        const exact = simShot(self.x, self.y, self.angle, en, ev);
        const fire = exact > 0 && self.cooldown <= 0 && self.shellsLive < C.MAX_SHELLS;

        // Precompute short paths of incoming / own shells.
        const threats = [];
        for (const sh of (obs.shells || [])) {
          P.x = sh.x; P.y = sh.y; P.vx = sh.vx; P.vy = sh.vy;
          const xs = new Array(HT), ys = new Array(HT);
          for (let k = 0; k < HT; k++) {
            stepP();
            xs[k] = P.x; ys[k] = P.y;
          }
          threats.push({ xs, ys, mine: sh.mine, age: sh.age, ttl: sh.ttl });
        }

        // Evaluate movement candidates.
        const MS = [-1, 0, 1], TS = [-1, -0.5, 0, 0.5, 1];
        let best = { m: 0, t: 0 }, bestCost = Infinity;
        for (const m of MS) {
          for (const t of TS) {
            let px = self.x, py = self.y, a = self.angle;
            const sp = m > 0 ? C.TANK_SPEED * m : C.TANK_REVERSE * m;
            let hits = 0, blocked = 0;
            for (let k = 1; k <= HT; k++) {
              a += t * C.TURN_RATE;
              const nx = px + Math.cos(a) * sp, ny = py + Math.sin(a) * sp;
              if (!inG(tankG, nx, ny)) { px = nx; py = ny; } else blocked++;
              for (const th of threats) {
                if (k > th.ttl) continue;
                if (th.mine && th.age + k <= GRACE) continue;
                const dx = th.xs[k - 1] - px, dy = th.ys[k - 1] - py;
                if (dx * dx + dy * dy < (HIT + 2) * (HIT + 2)) hits++;
              }
            }
            const na = self.angle + t * C.TURN_RATE;
            const dE = Math.hypot(en.x - px, en.y - py);
            const cost = hits * 100 + blocked * 5
                       + Math.abs(ad(na, aimA)) * 2
                       + Math.abs(dE - 240) / 60;
            if (cost < bestCost) { bestCost = cost; best = { m, t }; }
          }
        }

        return { move: best.m, turn: best.t, fire };
      } catch (e) {
        return { move: 0, turn: 0, fire: false };
      }
    },
  };
}
