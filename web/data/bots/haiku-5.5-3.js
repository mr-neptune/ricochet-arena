// Ricochet Sniper by claude-haiku-5-5
// Keeps its distance and only fires shots that its own ray simulation confirms will hit an enemy, including bounce shots off walls, while dodging incoming projectiles. It collects boxes only when no enemy is within 350 px, and it uses laser, rocket, burst, shotgun or mine when the alignment is right.
function makeBot(info) {
  const C = info.constants;
  const TR = C.TANK_R, SR = C.SHELL_R, SS = C.SHELL_SPEED, TURNR = C.TURN_RATE;
  const CW = info.maze.width, CH = info.maze.height;
  const GW = Math.ceil(CW), GH = Math.ceil(CH);
  const grid = new Uint8Array(GW * GH);
  for (const w of info.maze.walls) {
    const x0 = Math.max(0, Math.floor(w.x)), x1 = Math.min(GW, Math.ceil(w.x + w.w));
    const y0 = Math.max(0, Math.floor(w.y)), y1 = Math.min(GH, Math.ceil(w.y + w.h));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) grid[y * GW + x] = 1;
  }
  const wallAt = (x, y) => {
    if (x < 0 || y < 0 || x >= CW || y >= CH) return true;
    return grid[(y | 0) * GW + (x | 0)] === 1;
  };
  const TAU = Math.PI * 2;
  const norm = (a) => {
    a = (a + Math.PI) % TAU;
    if (a < 0) a += TAU;
    return a - Math.PI;
  };
  const clamp = (v) => Math.max(-1, Math.min(1, v));
  const HIT2 = (TR + SR) * (TR + SR);

  // Simulate a shell from (sx,sy) at angle ang. Returns {idx,t,b} for the
  // first enemy hit, {idx:-1} if it would hit us, or null.
  function sim(sx, sy, ang, targets, me, maxT) {
    let x = sx, y = sy;
    let vx = Math.cos(ang) * SS, vy = Math.sin(ang) * SS;
    let b = 0;
    for (let t = 1; t <= maxT; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx / 2;
        if (wallAt(nx, y)) { vx = -vx; b++; } else x = nx;
        const ny = y + vy / 2;
        if (wallAt(x, ny)) { vy = -vy; b++; } else y = ny;
      }
      if (b > 2) return null;
      for (let i = 0; i < targets.length; i++) {
        const T = targets[i];
        const dx = x - T.x, dy = y - T.y;
        if (dx * dx + dy * dy < HIT2) return { idx: i, t, b };
      }
      if (t >= C.SELF_GRACE) {
        const dx = x - me.x, dy = y - me.y;
        if (dx * dx + dy * dy < HIT2) return { idx: -1, t, b };
      }
    }
    return null;
  }

  // Find the best shell angle that hits some enemy (direct first, then bounces).
  function planShot(me, enemies) {
    const cands = [];
    for (const e of enemies) cands.push(Math.atan2(e.y - me.y, e.x - me.x));
    for (let k = 0; k < 180; k++) cands.push(-Math.PI + (k * TAU) / 180);
    const R = TR + SR + 1;
    let best = null;
    for (const a of cands) {
      const mx = me.x + Math.cos(a) * R, my = me.y + Math.sin(a) * R;
      if (wallAt(mx, my)) continue;
      const r = sim(mx, my, a, enemies, me, 160);
      if (!r || r.idx < 0) continue;
      const score = r.b * 60 + r.t * 0.3;
      if (!best || score < best.score) best = { angle: a, score, b: r.b };
    }
    return best;
  }

  return {
    tick(obs) {
      const me = obs.self;
      const out = { move: 0, turn: 0, fire: false, special: false };
      if (me.frozen) return out;

      const turnTo = (a) => clamp(norm(a - me.angle) / TURNR);
      const dirTo = (p) => Math.atan2(p.y - me.y, p.x - me.x);
      const dist = (p) => Math.hypot(p.x - me.x, p.y - me.y);

      // 1. Dodge incoming projectiles.
      const projs = (obs.shells || []).concat(obs.lasers || [], obs.fragments || []);
      let thr = null, thrT = Infinity;
      for (const p of projs) {
        const sp2 = p.vx * p.vx + p.vy * p.vy;
        if (sp2 < 1e-6) continue;
        const rx = me.x - p.x, ry = me.y - p.y;
        const t = (rx * p.vx + ry * p.vy) / sp2;
        if (t < 0 || t > 40 || t >= thrT) continue;
        const cx = p.x + p.vx * t, cy = p.y + p.vy * t;
        const ox = me.x - cx, oy = me.y - cy;
        const d = Math.hypot(ox, oy);
        if (d < TR + 8) { thrT = t; thr = { ox, oy, d, vx: p.vx, vy: p.vy }; }
      }
      if (thr) {
        let ux, uy;
        if (thr.d > 1) { ux = thr.ox / thr.d; uy = thr.oy / thr.d; }
        else {
          const l = Math.hypot(thr.vx, thr.vy) || 1;
          ux = -thr.vy / l; uy = thr.vx / l;
        }
        const a = Math.atan2(uy, ux);
        const fwd = Math.cos(norm(a - me.angle)) >= 0;
        out.turn = turnTo(fwd ? a : a + Math.PI);
        out.move = fwd ? 1 : -1;
        return out;
      }

      // 2. Enemy bookkeeping and shot planning.
      const enemies = obs.enemies || [];
      let near = null, nd = Infinity;
      for (const e of enemies) {
        const d = dist(e);
        if (d < nd) { nd = d; near = e; }
      }
      const canFire = me.cooldown === 0 && me.shellsLive < 5;
      const plan = (enemies.length && (canFire || me.weapon === 'laser')) ? planShot(me, enemies) : null;
      const aligned = !!plan && Math.abs(norm(plan.angle - me.angle)) <= TURNR;

      // 3. Loot boxes when no enemy is close.
      const pickups = obs.pickups || [];
      if (!me.weapon && pickups.length && nd > 350) {
        let bp = null, bd = Infinity;
        for (const p of pickups) {
          const d = dist(p);
          if (d < bd) { bd = d; bp = p; }
        }
        out.turn = turnTo(dirTo(bp));
        out.move = 1;
        if (aligned && canFire) out.fire = true;
        return out;
      }

      // 4. Combat: aim at planned shot, keep range ~220-380 px.
      const aimAng = plan ? plan.angle : (near ? dirTo(near) : me.angle);
      out.turn = turnTo(aimAng);
      const fx = Math.cos(me.angle), fy = Math.sin(me.angle);
      const reverseOk = !wallAt(me.x - fx * 28, me.y - fy * 28) && !wallAt(me.x - fx * 14, me.y - fy * 14);
      const forwardOk = !wallAt(me.x + fx * 28, me.y + fy * 28) && !wallAt(me.x + fx * 14, me.y + fy * 14);
      if (near && nd < 220) out.move = reverseOk ? -1 : 0;
      else if (near && nd > 380) out.move = forwardOk ? 0.6 : 0;
      else out.move = 0;

      if (aligned && canFire) out.fire = true;

      // 5. Weapons.
      const w = me.weapon;
      const nearAim = near ? Math.abs(norm(dirTo(near) - me.angle)) : Infinity;
      if (w === 'laser' && aligned) {
        out.special = true;
        out.fire = false;
      } else if (w === 'rocket' && near && nd < 450 && nearAim < 0.06) {
        out.special = true;
      } else if (w === 'burst' && near && nd < 500 && nearAim < 0.06) {
        out.special = true;
      } else if (w === 'shotgun' && near && nd < 200 && nearAim < 0.25) {
        out.special = true;
      } else if (w === 'mine' && near && nd < 200 && out.move < 0) {
        out.special = true;
      }

      return out;
    },
  };
}
