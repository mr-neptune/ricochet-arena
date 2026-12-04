// Corner Sentinel by claude-opus-5-5
// It plays a positional game instead of chasing. It picks a covered cell about three maze steps from the enemy by BFS, scans ricochet angles every few ticks for shots that hit the enemy (assumed either still or moving in a straight line), and fires only when the shot cannot come back at itself first. Every tick it checks 24 move/turn plans against the exact paths of all live shells and a possible enemy shot so dodging comes first, and it moves closer to the enemy as the clock runs down to avoid draws.
function makeBot(info) {
  const C = info.constants, M = info.maze, W = M.walls;
  const CELL = M.cell, COLS = M.cols, ROWS = M.rows;
  const TR = C.TANK_R, SR = C.SHELL_R, HITR = TR + SR;
  const PI = Math.PI;
  // per-cell wall buckets
  const buckets = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * CELL - 16, y0 = r * CELL - 16, x1 = (c + 1) * CELL + 16, y1 = (r + 1) * CELL + 16;
    const list = [];
    for (const w of W) if (w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0) list.push(w);
    buckets.push(list);
  }
  function hitWall(x, y, r) {
    if (x < r || y < r || x > M.width - r || y > M.height - r) return true;
    let c = Math.floor(x / CELL), rr = Math.floor(y / CELL);
    if (c < 0) c = 0; if (c >= COLS) c = COLS - 1; if (rr < 0) rr = 0; if (rr >= ROWS) rr = ROWS - 1;
    const list = buckets[rr * COLS + c];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const cx = x < w.x ? w.x : (x > w.x + w.w ? w.x + w.w : x);
      const cy = y < w.y ? w.y : (y > w.y + w.h ? w.y + w.h : y);
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  function stepShell(s) {
    for (let h = 0; h < 2; h++) {
      s.x += s.vx / 2; if (hitWall(s.x, s.y, SR)) { s.x -= s.vx / 2; s.vx = -s.vx; }
      s.y += s.vy / 2; if (hitWall(s.x, s.y, SR)) { s.y -= s.vy / 2; s.vy = -s.vy; }
    }
  }
  function stepTank(t, move, turn) {
    t.a += turn * C.TURN_RATE;
    const sp = move > 0 ? move * C.TANK_SPEED : move * C.TANK_REVERSE;
    const dx = Math.cos(t.a) * sp, dy = Math.sin(t.a) * sp;
    t.x += dx; if (hitWall(t.x, t.y, TR)) t.x -= dx;
    t.y += dy; if (hitWall(t.x, t.y, TR)) t.y -= dy;
  }
  function norm(a) { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; }
  function cellOf(x, y) {
    const c = Math.max(0, Math.min(COLS - 1, Math.floor(x / CELL)));
    const r = Math.max(0, Math.min(ROWS - 1, Math.floor(y / CELL)));
    return r * COLS + c;
  }
  function nbrs(id) {
    const r = Math.floor(id / COLS), c = id % COLS, cl = M.cells[r][c], out = [];
    if (!cl.n && r > 0) out.push(id - COLS);
    if (!cl.s && r < ROWS - 1) out.push(id + COLS);
    if (!cl.w && c > 0) out.push(id - 1);
    if (!cl.e && c < COLS - 1) out.push(id + 1);
    return out;
  }
  function bfs(src) {
    const d = new Array(COLS * ROWS).fill(1e9); d[src] = 0; const q = [src];
    for (let i = 0; i < q.length; i++) for (const n of nbrs(q[i])) if (d[n] > d[q[i]] + 1) { d[n] = d[q[i]] + 1; q.push(n); }
    return d;
  }
  const wallCount = [];
  for (let i = 0; i < COLS * ROWS; i++) wallCount.push(4 - nbrs(i).length);

  let prevE = null, ev = { x: 0, y: 0 }, targetCell = -1, aimAngle = null, aimGood = 0;
  const H = 40, SHOT_H = 170;

  function enemyPred(e, horizon) {
    const lin = [], t = { x: e.x, y: e.y, a: 0 };
    lin.push({ x: t.x, y: t.y });
    for (let i = 1; i <= horizon; i++) {
      if (i <= 45) {
        t.x += ev.x; if (hitWall(t.x, t.y, TR)) t.x -= ev.x;
        t.y += ev.y; if (hitWall(t.x, t.y, TR)) t.y -= ev.y;
      }
      lin.push({ x: t.x, y: t.y });
    }
    return lin;
  }
  // simulate a shot; returns {hitS, hitL, t, self}
  function simShot(x, y, a, e, lin, me) {
    const s = { x: x + Math.cos(a) * (TR + SR + 1), y: y + Math.sin(a) * (TR + SR + 1), vx: Math.cos(a) * C.SHELL_SPEED, vy: Math.sin(a) * C.SHELL_SPEED };
    if (hitWall(s.x, s.y, SR)) { s.x = x; s.y = y; }
    const R2 = (HITR - 1.5) * (HITR - 1.5), S2 = (HITR + 5) * (HITR + 5);
    let hitS = 0, hitL = 0;
    for (let t = 1; t <= SHOT_H; t++) {
      stepShell(s);
      if (t >= C.SELF_GRACE) { const dx = s.x - me.x, dy = s.y - me.y; if (dx * dx + dy * dy < S2) return { hitS, hitL, t, self: true }; }
      let dx = s.x - e.x, dy = s.y - e.y; if (dx * dx + dy * dy < R2) hitS = 1;
      const p = lin[t]; dx = s.x - p.x; dy = s.y - p.y; if (dx * dx + dy * dy < R2) hitL = 1;
      if (hitS || hitL) {
        // continue a few ticks to see if other model also hits
        for (let k = 1; k <= 8 && t + k <= SHOT_H; k++) {
          stepShell(s);
          const q = lin[t + k]; let ddx = s.x - q.x, ddy = s.y - q.y; if (ddx * ddx + ddy * ddy < R2) hitL = 1;
          ddx = s.x - e.x; ddy = s.y - e.y; if (ddx * ddx + ddy * ddy < R2) hitS = 1;
        }
        return { hitS, hitL, t, self: false };
      }
    }
    return { hitS: 0, hitL: 0, t: 999, self: false };
  }
  function shotValue(r, espd) {
    if (r.self || (!r.hitS && !r.hitL)) return -1;
    let v = r.hitS && r.hitL ? 3 : r.hitL ? 2 : (espd < 0.3 ? 2 : 1);
    return v - r.t / 120;
  }

  const cands = [];
  for (const m of [1, 0.5, 0, -1]) for (const tr of [-1, 0, 1]) for (const L of [H, 12]) cands.push({ m, tr, L });

  return {
    tick(obs) {
      const me = obs.self, e = obs.enemy;
      if (prevE) {
        const vx = e.x - prevE.x, vy = e.y - prevE.y;
        if (Math.abs(vx) < 3 && Math.abs(vy) < 3) { ev.x = 0.5 * ev.x + 0.5 * vx; ev.y = 0.5 * ev.y + 0.5 * vy; }
      }
      prevE = { x: e.x, y: e.y };
      const espd = Math.hypot(ev.x, ev.y);
      const lin = enemyPred(e, SHOT_H + 10);
      const myCell = cellOf(me.x, me.y), eCell = cellOf(e.x, e.y);

      // positioning
      if (obs.tick % 20 === 1 || targetCell < 0) {
        const de = bfs(eCell), dm = bfs(myCell);
        const D = obs.tick < 1400 ? 3 : obs.tick < 2600 ? 2 : 1;
        let best = -1e9;
        for (let i = 0; i < COLS * ROWS; i++) {
          if (de[i] >= 1e9) continue;
          let s = -Math.abs(de[i] - D) * 10 - dm[i] * 1.5 + wallCount[i] * 2;
          if (de[i] < D) s -= 15;
          if (i === targetCell) s += 3;
          if (s > best) { best = s; targetCell = i; }
        }
      }
      let wp;
      if (myCell === targetCell) {
        wp = { x: (targetCell % COLS + 0.5) * CELL, y: (Math.floor(targetCell / COLS) + 0.5) * CELL };
      } else {
        const dt = bfs(targetCell); let nb = myCell;
        for (const n of nbrs(myCell)) if (dt[n] < dt[nb]) nb = n;
        wp = { x: (nb % COLS + 0.5) * CELL, y: (Math.floor(nb / COLS) + 0.5) * CELL };
      }

      // aim scan
      if (obs.tick % 3 === 1 || aimAngle === null) {
        let best = -1, bestA = Math.atan2(e.y - me.y, e.x - me.x);
        const angs = [bestA];
        for (let i = 0; i < 96; i++) angs.push(-PI + i * 2 * PI / 96);
        for (const a of angs) {
          const r = simShot(me.x, me.y, a, e, lin, me);
          let v = shotValue(r, espd);
          if (v < 0) continue;
          v -= Math.abs(norm(a - me.angle)) * 0.25;
          if (v > best) { best = v; bestA = a; }
        }
        aimAngle = bestA; aimGood = best > 0 ? 1 : 0;
      }

      // threat trajectories
      const trajs = [];
      for (const s of obs.shells) {
        const c = { x: s.x, y: s.y, vx: s.vx, vy: s.vy }, arr = [];
        for (let t = 1; t <= H; t++) { stepShell(c); arr.push((s.mine && s.age + t < C.SELF_GRACE) ? null : { x: c.x, y: c.y }); }
        trajs.push(arr);
      }
      let virt = null;
      const enemyShells = obs.shells.filter(s => !s.mine);
      const youngest = enemyShells.reduce((m, s) => Math.min(m, s.age), 999);
      if (enemyShells.length < C.MAX_SHELLS) {
        const a = e.angle, c = { x: e.x + Math.cos(a) * (TR + SR + 1), y: e.y + Math.sin(a) * (TR + SR + 1), vx: Math.cos(a) * C.SHELL_SPEED, vy: Math.sin(a) * C.SHELL_SPEED };
        if (hitWall(c.x, c.y, SR)) { c.x = e.x; c.y = e.y; }
        const delay = Math.max(0, C.FIRE_COOLDOWN - youngest);
        virt = []; for (let t = 1; t <= H; t++) { if (t > delay) stepShell(c); virt.push(t > delay ? { x: c.x, y: c.y } : null); }
      }

      // evaluate candidates
      let bestC = null, bestS = -1e18;
      const aimW = aimGood ? 25 : 6;
      const atGoal = myCell === targetCell && Math.hypot(wp.x - me.x, wp.y - me.y) < 14;
      for (const cd of cands) {
        const t = { x: me.x, y: me.y, a: me.angle };
        let hitT = 0, vHit = 0, clear = 40;
        for (let i = 1; i <= H; i++) {
          if (i <= cd.L) stepTank(t, cd.m, cd.tr); else stepTank(t, 0, 0);
          for (const tj of trajs) {
            const p = tj[i - 1]; if (!p) continue;
            const d = Math.hypot(p.x - t.x, p.y - t.y) - HITR;
            if (d < 1.5 && !hitT) hitT = i;
            if (d < clear) clear = d * (1 + i / H * 0.0) ;
          }
          if (virt && !vHit) { const p = virt[i - 1]; if (p && Math.hypot(p.x - t.x, p.y - t.y) < HITR + 2) vHit = i; }
          if (hitT) break;
        }
        let s = 0;
        if (hitT) s -= 100000 - hitT * 1000;
        if (vHit) s -= 3000 - vHit * 30;
        s += Math.max(-5, Math.min(clear, 25)) * 3;
        s -= Math.hypot(t.x - wp.x, t.y - wp.y) * 3;
        s -= Math.abs(norm(t.a - aimAngle)) * aimW;
        if (atGoal) s -= Math.abs(cd.m) * 4;
        if (s > bestS) { bestS = s; bestC = cd; }
      }

      // firing decision using the post-move pose
      let fire = false;
      if (me.cooldown === 0 && me.shellsLive < C.MAX_SHELLS) {
        const t = { x: me.x, y: me.y, a: me.angle };
        stepTank(t, bestC.m, bestC.tr);
        const r = simShot(t.x, t.y, t.a, e, lin, t);
        if (!r.self) {
          const late = obs.tick > 2400;
          if (r.hitS && r.hitL) fire = r.t < (late ? 160 : 120);
          else if (r.hitL) fire = r.t < (late ? 90 : 60);
          else if (r.hitS) fire = r.t < (espd < 0.3 ? 100 : 35);
        }
        // don't fire into a spot where our own shell would trap us right now
        if (fire && bestS < -50000) fire = false;
      }
      return { move: bestC.m, turn: bestC.tr, fire };
    },
  };
}
