// Mirror Kiter by claude-opus-5-5
// Each tick it scores 90 two-phase move sequences against the predicted path of every shell, including a hypothetical shot from the enemy's barrel, so dodging always comes first. It aims shots with lead prediction at the enemy's estimated velocity, uses BFS to close in until it has a clear line of sight, then holds a standoff distance and backs off when the enemy gets close.
function makeBot(info) {
  const K = info.constants, M = info.maze, W = M.walls, CS = M.cell, COLS = M.cols, ROWS = M.rows;
  const TR = K.TANK_R, SR = K.SHELL_R, HR = TR + SR, PI = Math.PI, TAU = 2 * PI;
  const H = 48, P1 = 10;
  let prevE = null, evx = 0, evy = 0, lastPos = null, stuck = 0, unstick = 0;
  let cachedSol = null, tcount = 0;

  function hit(x, y, r) {
    if (x < r || y < r || x > M.width - r || y > M.height - r) return true;
    for (let i = 0; i < W.length; i++) {
      const w = W[i];
      const cx = x < w.x ? w.x : (x > w.x + w.w ? w.x + w.w : x);
      const cy = y < w.y ? w.y : (y > w.y + w.h ? w.y + w.h : y);
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  function nrm(a) { while (a > PI) a -= TAU; while (a <= -PI) a += TAU; return a; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function shellStep(s) {
    for (let h = 0; h < 2; h++) {
      s.x += s.vx / 2;
      if (hit(s.x, s.y, SR)) { s.x -= s.vx / 2; s.vx = -s.vx; }
      s.y += s.vy / 2;
      if (hit(s.x, s.y, SR)) { s.y -= s.vy / 2; s.vy = -s.vy; }
    }
  }
  function moveTank(st, mv, tn) {
    st.a = nrm(st.a + tn * K.TURN_RATE);
    const sp = mv > 0 ? mv * K.TANK_SPEED : mv * K.TANK_REVERSE;
    const nx = st.x + Math.cos(st.a) * sp;
    if (!hit(nx, st.y, TR)) st.x = nx;
    const ny = st.y + Math.sin(st.a) * sp;
    if (!hit(st.x, ny, TR)) st.y = ny;
  }
  function los(x1, y1, x2, y2) {
    const d = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(d / 4);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (hit(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 2)) return false;
    }
    return true;
  }
  function cellOf(x, y) {
    return [clamp(Math.floor(y / CS), 0, ROWS - 1), clamp(Math.floor(x / CS), 0, COLS - 1)];
  }
  function bfs(r0, c0) {
    const D = [];
    for (let r = 0; r < ROWS; r++) { D.push(new Array(COLS).fill(1e9)); }
    D[r0][c0] = 0;
    const q = [[r0, c0]];
    while (q.length) {
      const [r, c] = q.shift(), cl = M.cells[r][c], d = D[r][c] + 1;
      if (!cl.n && r > 0 && D[r - 1][c] > d) { D[r - 1][c] = d; q.push([r - 1, c]); }
      if (!cl.s && r < ROWS - 1 && D[r + 1][c] > d) { D[r + 1][c] = d; q.push([r + 1, c]); }
      if (!cl.w && c > 0 && D[r][c - 1] > d) { D[r][c - 1] = d; q.push([r, c - 1]); }
      if (!cl.e && c < COLS - 1 && D[r][c + 1] > d) { D[r][c + 1] = d; q.push([r, c + 1]); }
    }
    return D;
  }

  // Simulate a shot at angle; return hit time or -1
  function simShot(ang, me, E, maxT) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    let s = { x: me.x + ca * (HR + 1), y: me.y + sa * (HR + 1), vx: ca * K.SHELL_SPEED, vy: sa * K.SHELL_SPEED };
    if (hit(s.x, s.y, SR)) { s.x = me.x; s.y = me.y; }
    for (let t = 1; t <= maxT; t++) {
      shellStep(s);
      const lt = Math.min(t, 40) * 0.6;
      const ex = E.x + evx * lt, ey = E.y + evy * lt;
      const dx = s.x - ex, dy = s.y - ey;
      if (dx * dx + dy * dy < (HR - 1.5) * (HR - 1.5)) {
        // also require roughly hitting current position region for robustness on long shots
        return t;
      }
      if (t >= K.SELF_GRACE) {
        const mx = s.x - me.x, my = s.y - me.y;
        if (mx * mx + my * my < (HR + 5) * (HR + 5)) return -1;
      }
    }
    return -1;
  }

  function findSolution(me, E) {
    let best = null;
    const tryA = (a) => {
      const t = simShot(a, me, E, 110);
      if (t < 0) return;
      const turnT = Math.abs(nrm(a - me.angle)) / K.TURN_RATE;
      const sc = t * 0.6 + turnT;
      if (!best || sc < best.sc) best = { a, t, sc };
    };
    const direct = Math.atan2(E.y + evy * 10 - me.y, E.x + evx * 10 - me.x);
    tryA(direct);
    tryA(Math.atan2(E.y - me.y, E.x - me.x));
    for (let i = 0; i < 80; i++) tryA(nrm(i * TAU / 80));
    // refine around best
    if (best) {
      const b = best.a;
      for (let d = -3; d <= 3; d++) if (d) tryA(nrm(b + d * 0.012));
    }
    return best;
  }

  return {
    tick(obs) {
      tcount++;
      const me = obs.self, E = obs.enemy;
      if (prevE) {
        const dx = E.x - prevE.x, dy = E.y - prevE.y;
        evx = 0.6 * evx + 0.4 * dx; evy = 0.6 * evy + 0.4 * dy;
      }
      prevE = { x: E.x, y: E.y };

      // --- shell trajectories ---
      const trajs = [];
      for (const s0 of obs.shells) {
        const s = { x: s0.x, y: s0.y, vx: s0.vx, vy: s0.vy };
        const pts = [];
        const n = Math.min(H, s0.ttl);
        for (let t = 1; t <= n; t++) { shellStep(s); pts.push(s.x, s.y); }
        trajs.push({ pts, mine: s0.mine, age: s0.age, w: 1 });
      }
      // hypothetical enemy shot along its barrel
      const enemyLive = obs.shells.filter(s => !s.mine).length;
      if (enemyLive < K.MAX_SHELLS) {
        const ca = Math.cos(E.angle), sa = Math.sin(E.angle);
        const s = { x: E.x + ca * (HR + 1), y: E.y + sa * (HR + 1), vx: ca * K.SHELL_SPEED, vy: sa * K.SHELL_SPEED };
        if (hit(s.x, s.y, SR)) { s.x = E.x; s.y = E.y; }
        const pts = [];
        for (let t = 1; t <= H; t++) { shellStep(s); pts.push(s.x, s.y); }
        trajs.push({ pts, mine: false, age: 0, w: 0.04 });
      }

      // --- firing ---
      let fire = false;
      const canFire = me.cooldown <= 0 && me.shellsLive < K.MAX_SHELLS;
      if (canFire) {
        const t = simShot(me.angle, me, E, 110);
        if (t > 0) fire = true;
      }
      if (tcount % 2 === 1 || !cachedSol) cachedSol = findSolution(me, E);
      else if (cachedSol && simShot(cachedSol.a, me, E, 110) < 0) cachedSol = findSolution(me, E);
      const sol = cachedSol;

      // --- controller ---
      let dmv = 0, dtn = 0;
      const dist = Math.hypot(E.x - me.x, E.y - me.y);
      const turnTo = (a) => clamp(nrm(a - me.angle) / K.TURN_RATE, -1, 1);
      const seeEnemy = los(me.x, me.y, E.x, E.y);
      if (sol && me.shellsLive < K.MAX_SHELLS) {
        dtn = turnTo(sol.a);
        dmv = dist < 70 ? -0.6 : 0;
      } else if (seeEnemy && dist < 170) {
        dtn = turnTo(Math.atan2(E.y - me.y, E.x - me.x));
        dmv = dist < 90 ? -0.7 : 0;
      } else {
        const [er, ec] = cellOf(E.x, E.y), [mr, mc] = cellOf(me.x, me.y);
        const D = bfs(er, ec);
        let tx = E.x, ty = E.y;
        if (!(mr === er && mc === ec)) {
          let br = mr, bc = mc, bd = D[mr][mc];
          const cl = M.cells[mr][mc];
          const nb = [];
          if (!cl.n && mr > 0) nb.push([mr - 1, mc]);
          if (!cl.s && mr < ROWS - 1) nb.push([mr + 1, mc]);
          if (!cl.w && mc > 0) nb.push([mr, mc - 1]);
          if (!cl.e && mc < COLS - 1) nb.push([mr, mc + 1]);
          for (const [r, c] of nb) if (D[r][c] < bd) { bd = D[r][c]; br = r; bc = c; }
          tx = (bc + 0.5) * CS; ty = (br + 0.5) * CS;
          // if not centred enough in current cell before turning, go to own centre first
          const cx = (mc + 0.5) * CS, cy = (mr + 0.5) * CS;
          if (br !== mr && Math.abs(me.x - cx) > 14) { tx = cx; ty = (me.y + ty) / 2; }
          if (bc !== mc && Math.abs(me.y - cy) > 14) { ty = cy; tx = (me.x + tx) / 2; }
        }
        const da = nrm(Math.atan2(ty - me.y, tx - me.x) - me.angle);
        dtn = clamp(da / K.TURN_RATE, -1, 1);
        dmv = Math.abs(da) < 0.5 ? 1 : (Math.abs(da) < 1.1 ? 0.4 : 0);
      }

      // stuck handling
      if (lastPos && dmv > 0.3 && Math.hypot(me.x - lastPos.x, me.y - lastPos.y) < 0.2) stuck++;
      else stuck = Math.max(0, stuck - 1);
      lastPos = { x: me.x, y: me.y };
      if (stuck > 20) { unstick = 18; stuck = 0; }
      if (unstick > 0) { unstick--; dmv = -1; dtn = 0.7; }

      // --- dodge search ---
      const acts = [];
      for (const mv of [1, 0, -1]) for (const tn of [-1, 0, 1]) acts.push({ mv, tn });
      const firsts = acts.concat([{ mv: dmv, tn: dtn, des: true }]);
      function evalSeq(a, b) {
        const st = { x: me.x, y: me.y, a: me.angle };
        let cost = 0;
        for (let t = 1; t <= H; t++) {
          const ac = t <= P1 ? a : b;
          moveTank(st, ac.mv, ac.tn);
          for (let k = 0; k < trajs.length; k++) {
            const tr = trajs[k];
            if (2 * t > tr.pts.length) continue;
            if (tr.mine && tr.age + t < K.SELF_GRACE) continue;
            const dx = tr.pts[2 * t - 2] - st.x, dy = tr.pts[2 * t - 1] - st.y;
            const d2 = dx * dx + dy * dy;
            if (d2 > 1600) continue;
            const d = Math.sqrt(d2);
            if (d < HR + 1.5) {
              cost += tr.w * (1e5 + 1000 * (H - t));
              if (tr.w >= 1) return cost;
            } else if (d < 32) {
              cost += tr.w * (32 - d) * 4 / (1 + t * 0.05);
            }
          }
        }
        return cost;
      }
      let best = null;
      for (const a of firsts) {
        let mn = Infinity;
        for (const b of acts) {
          const c = evalSeq(a, b);
          if (c < mn) mn = c;
          if (mn === 0) break;
        }
        const goal = (a.mv - dmv) * (a.mv - dmv) * 25 + (a.tn - dtn) * (a.tn - dtn) * 15 + (a.des ? 0 : 1);
        const total = mn + goal;
        if (!best || total < best.c) best = { c: total, a };
      }
      const act = best ? best.a : { mv: dmv, tn: dtn };
      return { move: act.mv, turn: act.tn, fire };
    },
  };
}
