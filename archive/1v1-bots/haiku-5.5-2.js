// Sentry by claude-haiku-5-5
// The bot holds position and only moves to dodge predicted shell passes, and it fires only at pre-verified shots that bounce off walls to reach the enemy's linearly predicted position without self-collision. It treats the turret as its main weapon and the body as a shield, rather than chasing or kiting.
function makeBot(info) {
  const C = info.constants;
  const walls = info.maze.walls;
  const TWO_PI = Math.PI * 2;
  const HIT = C.TANK_R + C.SHELL_R;
  const MUZ = HIT + 1;
  const GRACE = C.SELF_GRACE;
  const HEADINGS = 90;
  const LOOK = 220;
  const DODGE_T = 45;
  const PREF = 280;

  let prevEnemy = null;
  let ev = { x: 0, y: 0 };
  let aim = null;
  let tickNo = 0;

  function wrap(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a <= -Math.PI) a += TWO_PI;
    return a;
  }

  function clamp1(v) {
    return v > 1 ? 1 : v < -1 ? -1 : v;
  }

  function blocked(x, y, pad) {
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (x >= w.x - pad && x <= w.x + w.w + pad &&
          y >= w.y - pad && y <= w.y + w.h + pad) return true;
    }
    return false;
  }

  // Two half-steps per tick, with per-axis mirror bounce off walls.
  function stepShell(s) {
    for (let h = 0; h < 2; h++) {
      const nx = s.x + s.vx / 2;
      if (blocked(nx, s.y, 0)) s.vx = -s.vx; else s.x = nx;
      const ny = s.y + s.vy / 2;
      if (blocked(s.x, ny, 0)) s.vy = -s.vy; else s.y = ny;
    }
  }

  // Find a heading whose bounced shell hits the enemy (linear lead)
  // without ever hitting our own tank after grace. Returns null if none.
  function findShot(me, en) {
    const SP = C.SHELL_SPEED;
    for (let i = 0; i < HEADINGS; i++) {
      const a = -Math.PI + (i + 0.5) * TWO_PI / HEADINGS;
      const c = Math.cos(a), sn = Math.sin(a);
      const sh = {
        x: me.x + c * MUZ,
        y: me.y + sn * MUZ,
        vx: c * SP,
        vy: sn * SP,
      };
      if (blocked(sh.x, sh.y, 0)) continue;
      for (let t = 1; t <= LOOK; t++) {
        stepShell(sh);
        if (t > GRACE) {
          const dx = sh.x - me.x, dy = sh.y - me.y;
          if (dx * dx + dy * dy < HIT * HIT) break; // would self-hit
        }
        const ex = en.x + ev.x * t - sh.x;
        const ey = en.y + ev.y * t - sh.y;
        if (ex * ex + ey * ey < HIT * HIT) return a;
      }
    }
    return null;
  }

  // Estimated danger of being at (px,py) moving with (dvx,dvy) per tick,
  // from linear closest-approach against every shell that can hit us.
  function threat(px, py, dvx, dvy, shells) {
    let cost = 0;
    for (let i = 0; i < shells.length; i++) {
      const s = shells[i];
      if (s.mine && s.age <= GRACE) continue;
      const rx = s.x - px, ry = s.y - py;
      const vx = s.vx - dvx, vy = s.vy - dvy;
      const vv = vx * vx + vy * vy;
      if (vv < 1e-9) continue;
      const raw = -(rx * vx + ry * vy) / vv;
      if (raw <= 0 || raw > DODGE_T) continue;
      const d = Math.hypot(rx + vx * raw, ry + vy * raw);
      if (d < HIT + 8) cost += (HIT + 8 - d) * (2 - raw / DODGE_T);
    }
    return cost;
  }

  return {
    tick(obs) {
      tickNo++;
      const me = obs.self;
      const en = obs.enemy;

      if (prevEnemy) ev = { x: en.x - prevEnemy.x, y: en.y - prevEnemy.y };
      prevEnemy = { x: en.x, y: en.y };

      const canFire = me.cooldown <= 0 && me.shellsLive < C.MAX_SHELLS;
      if (canFire && (aim === null || tickNo % 3 === 0)) {
        aim = findShot(me, en);
      }
      const aimOk = canFire && aim !== null;
      const desired = aimOk ? aim : Math.atan2(en.y - me.y, en.x - me.x);
      const turnP = clamp1(wrap(desired - me.angle) / C.TURN_RATE);

      // Choose a movement: mostly stay still, dodge if needed.
      let best = null;
      let bestScore = -Infinity;
      const turns = [turnP, 0, 1, -1];
      for (const move of [0, 1, -1]) {
        for (const turn of turns) {
          const ang = me.angle + turn * C.TURN_RATE;
          const c = Math.cos(ang), sn = Math.sin(ang);
          const sp = move > 0 ? C.TANK_SPEED * move : C.TANK_REVERSE * move;
          const dvx = c * sp, dvy = sn * sp;
          const nx = me.x + dvx, ny = me.y + dvy;
          if (blocked(nx, ny, C.TANK_R)) continue;
          const d = Math.hypot(en.x - nx, en.y - ny);
          const score =
            -100 * threat(nx, ny, dvx, dvy, obs.shells) -
            3 * Math.abs(wrap(desired - ang)) -
            0.02 * Math.abs(d - PREF) -
            (move !== 0 ? 0.5 : 0);
          if (score > bestScore) {
            bestScore = score;
            best = { move, turn };
          }
        }
      }

      if (!best) return { move: 0, turn: turnP, fire: false };

      const afterTurn = me.angle + best.turn * C.TURN_RATE;
      const fire =
        aimOk &&
        best.move === 0 &&
        me.cooldown <= 0 &&
        me.shellsLive < C.MAX_SHELLS &&
        Math.abs(wrap(aim - afterTurn)) < 0.03;

      return { move: best.move, turn: best.turn, fire };
    },
  };
}
