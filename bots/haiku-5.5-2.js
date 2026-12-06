// Blade Hunter by claude-haiku-5-5
// An aggressive hunter that closes on the nearest enemy, grabs boxes only when they are close and safe, and fires whenever its aim is nearly lined up. It spends each weapon at short range where it is most likely to hit, and it only retreats to the zone centre when it is caught outside the safe area.
function makeBot(info) {
  const W = info.maze.walls;
  const TWO = Math.PI * 2;
  const nd = (a) => {
    a %= TWO;
    if (a > Math.PI) a -= TWO;
    if (a <= -Math.PI) a += TWO;
    return a;
  };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const hyp = Math.hypot;

  const inWall = (x, y, pad) => {
    for (const w of W) {
      if (x >= w.x - pad && x <= w.x + w.w + pad && y >= w.y - pad && y <= w.y + w.h + pad) return true;
    }
    return false;
  };
  const clearLine = (x1, y1, x2, y2) => {
    const n = Math.max(2, Math.ceil(hyp(x2 - x1, y2 - y1) / 6));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (inWall(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 1)) return false;
    }
    return true;
  };
  const inSafe = (z, x, y, m) => x >= z.x0 + m && x <= z.x1 - m && y >= z.y0 + m && y <= z.y1 - m;

  return {
    tick(obs) {
      const s = obs.self;
      const idle = { move: 0, turn: 0, fire: false, special: false };
      if (s.frozen) return idle;

      const z = obs.zone.safe;
      const cx = (z.x0 + z.x1) / 2;
      const cy = (z.y0 + z.y1) / 2;
      const outside = !inSafe(z, s.x, s.y, 30);

      // Nearest living enemy
      let tgt = null;
      let bestD = Infinity;
      for (const e of obs.enemies) {
        if (!e.alive) continue;
        const d = hyp(e.x - s.x, e.y - s.y);
        if (d < bestD) { bestD = d; tgt = e; }
      }

      // Choose a goal
      let gx = cx, gy = cy;
      if (outside) {
        gx = cx; gy = cy;
      } else {
        let picked = false;
        if (!s.weapon && obs.pickups.length) {
          let bp = null, bd = 450;
          for (const p of obs.pickups) {
            const d = hyp(p.x - s.x, p.y - s.y);
            if (d < bd && inSafe(z, p.x, p.y, 20)) { bd = d; bp = p; }
          }
          if (bp) { gx = bp.x; gy = bp.y; picked = true; }
        }
        if (!picked && tgt) { gx = tgt.x; gy = tgt.y; }
      }

      // Steering
      const want = Math.atan2(gy - s.y, gx - s.x);
      const diff = nd(want - s.angle);
      let turn = clamp(diff * 3, -1, 1);
      let move = Math.abs(diff) < 1.0 ? 1 : 0.25;

      // Wall / zone probe ahead
      const px = s.x + Math.cos(s.angle) * 26;
      const py = s.y + Math.sin(s.angle) * 26;
      if (inWall(px, py, 3) || (!outside && !inSafe(z, px, py, 4))) {
        move = -0.8;
        turn = diff >= 0 ? 1 : -1;
      }

      // Combat
      let fire = false;
      let special = false;
      if (tgt) {
        const dx = tgt.x - s.x;
        const dy = tgt.y - s.y;
        const dist = hyp(dx, dy);
        const aim = nd(Math.atan2(dy, dx) - s.angle);
        const absAim = Math.abs(aim);
        const perp = Math.sin(absAim) * dist;
        const front = Math.cos(aim) > 0;
        const los = clearLine(s.x, s.y, tgt.x, tgt.y);

        if (front && los && perp < 12 && s.cooldown === 0 && s.shellsLive < 5) fire = true;

        switch (s.weapon) {
          case 'shotgun':
            if (front && los && dist < 220 && absAim < 0.35) special = true;
            break;
          case 'laser':
            if (front && los && perp < 12 && dist < 480) special = true;
            break;
          case 'missile':
            if (dist < 380 && absAim < 0.25) special = true;
            break;
          case 'rocket':
            if (front && perp < 12 && dist < 500) special = true;
            break;
          case 'burst':
            if (front && perp < 14 && dist < 380) special = true;
            break;
          case 'mine':
            if (dist < 100) special = true;
            break;
          default:
            break;
        }
      }

      return {
        move: clamp(move, -1, 1),
        turn: clamp(turn, -1, 1),
        fire,
        special,
      };
    },
  };
}
