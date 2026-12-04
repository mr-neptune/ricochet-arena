// Ghost Runner by claude-opus-5-5
// An evasive survivor that steers through the maze toward the safest cell, far from enemies, out of dead-ends and away from shells. Every tick it runs a two-stage lookahead against simulated shells and "virtual" shells from any enemy aiming at it, and fires only lead-corrected shots that are predicted to land and won't bounce back. Once a single enemy remains, it switches to hunting at medium range.
function makeBot(info) {
  const K = info.constants, M = info.maze, CELL = M.cell, COLS = M.cols, ROWS = M.rows;
  const TR = K.TANK_R, SR = K.SHELL_R, HIT = TR + SR, SS = K.SHELL_SPEED, TRATE = K.TURN_RATE;
  const FWD = K.TANK_SPEED, REV = K.TANK_REVERSE, GRACE = K.SELF_GRACE;
  const WD = M.width, HT = M.height, N = COLS * ROWS, PI = Math.PI;
  const buckets = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * CELL - 16, y0 = r * CELL - 16, x1 = (c + 1) * CELL + 16, y1 = (r + 1) * CELL + 16;
    buckets.push(M.walls.filter(w => w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0));
  }
  const nbr = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const cl = M.cells[r][c], l = [];
    if (!cl.n && r > 0) l.push((r - 1) * COLS + c);
    if (!cl.s && r < ROWS - 1) l.push((r + 1) * COLS + c);
    if (!cl.w && c > 0) l.push(r * COLS + c - 1);
    if (!cl.e && c < COLS - 1) l.push(r * COLS + c + 1);
    nbr.push(l);
  }
  function hitWall(x, y, rad) {
    if (x < rad || y < rad || x > WD - rad || y > HT - rad) return true;
    let c = Math.floor(x / CELL), r = Math.floor(y / CELL);
    if (c < 0) c = 0; if (c >= COLS) c = COLS - 1; if (r < 0) r = 0; if (r >= ROWS) r = ROWS - 1;
    const b = buckets[r * COLS + c], r2 = rad * rad;
    for (let i = 0; i < b.length; i++) {
      const w = b[i];
      const nx = x < w.x ? w.x : (x > w.x + w.w ? w.x + w.w : x);
      const ny = y < w.y ? w.y : (y > w.y + w.h ? w.y + w.h : y);
      const dx = x - nx, dy = y - ny;
      if (dx * dx + dy * dy < r2) return true;
    }
    return false;
  }
  function cellOf(x, y) {
    let c = Math.floor(x / CELL), r = Math.floor(y / CELL);
    if (c < 0) c = 0; if (c >= COLS) c = COLS - 1; if (r < 0) r = 0; if (r >= ROWS) r = ROWS - 1;
    return r * COLS + c;
  }
  function bfs(src) {
    const d = new Int16Array(N).fill(999); d[src] = 0; const q = [src];
    for (let h = 0; h < q.length; h++) { const u = q[h]; for (const v of nbr[u]) if (d[v] > d[u] + 1) { d[v] = d[u] + 1; q.push(v); } }
    return d;
  }
  function angDiff(a, b) { let d = a - b; while (d > PI) d -= 2 * PI; while (d < -PI) d += 2 * PI; return d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function simShell(x, y, vx, vy, T, xs, ys) {
    xs[0] = x; ys[0] = y;
    for (let k = 1; k <= T; k++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx / 2; if (hitWall(nx, y, SR)) vx = -vx; else x = nx;
        const ny = y + vy / 2; if (hitWall(x, ny, SR)) vy = -vy; else y = ny;
      }
      xs[k] = x; ys[k] = y;
    }
  }
  function stepTank(st, m, t) {
    st.a += t * TRATE;
    const sp = m >= 0 ? m * FWD : m * REV;
    const nx = st.x + Math.cos(st.a) * sp; if (!hitWall(nx, st.y, TR)) st.x = nx;
    const ny = st.y + Math.sin(st.a) * sp; if (!hitWall(st.x, ny, TR)) st.y = ny;
  }
  // simulate own shot: returns {k: hit tick (>0), -1 self-hit, 0 miss; back: returns near us after hit}
  function shotEval(sx, sy, ang, ens, maxK) {
    const c = Math.cos(ang), s = Math.sin(ang);
    let x = sx + c * (TR + SR + 1), y = sy + s * (TR + SR + 1), vx = c * SS, vy = s * SS;
    if (hitWall(x, y, SR)) { x = sx; y = sy; }
    let hitK = 0; const lim = maxK + 90; const er = (HIT - 1) * (HIT - 1), mr = (HIT + 10) * (HIT + 10);
    for (let k = 1; k <= lim; k++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx / 2; if (hitWall(nx, y, SR)) vx = -vx; else x = nx;
        const ny = y + vy / 2; if (hitWall(x, ny, SR)) vy = -vy; else y = ny;
        if (!hitK) {
          const kk = Math.min(k, 45);
          for (let i = 0; i < ens.length; i++) {
            const e = ens[i], dx = x - (e.x + e.vx * kk), dy = y - (e.y + e.vy * kk);
            if (dx * dx + dy * dy < er) { hitK = k; break; }
          }
        }
        if (k >= GRACE + 1) {
          const dx = x - sx, dy = y - sy;
          if (dx * dx + dy * dy < mr) return hitK ? { k: hitK, back: true } : { k: -1, back: true };
        }
      }
      if (!hitK && k >= maxK) return { k: 0, back: false };
      if (hitK && k >= hitK + 90) break;
    }
    return { k: hitK, back: false };
  }
  const GRID = [[1, 0], [1, 1], [1, -1], [0, 1], [0, -1], [0, 0], [-1, 0], [-1, 1], [-1, -1]];
  const T = 48, S1 = 8;
  const vel = {}, last = {};
  let target = -1, distT = null, nextRetarget = 0, stuckX = 0, stuckY = 0, stuckT = 0, aim = null;

  function chooseTarget(me, ens, shells, hunt) {
    const myC = cellOf(me.x, me.y), dMe = bfs(myC);
    const dE = ens.map(e => bfs(cellOf(e.x, e.y)));
    const sc0 = new Float32Array(N);
    for (const s of shells) sc0[cellOf(s.x, s.y)] += s.mine ? 0.6 : 1;
    let best = myC, bs = -1e9;
    for (let c = 0; c < N; c++) {
      if (dMe[c] >= 999) continue;
      let sc;
      if (hunt && dE.length) sc = -Math.abs(dE[0][c] - 2) * 2 - 0.3 * dMe[c];
      else {
        let mn = 99, th = 0;
        for (const d of dE) { mn = Math.min(mn, d[c]); th += 1 / (d[c] + 1); }
        sc = 1.5 * Math.min(mn, 6) - 8 * th - 0.35 * dMe[c];
      }
      if (nbr[c].length === 1) sc -= 2.5;
      let sh = sc0[c]; for (const v of nbr[c]) sh += 0.4 * sc0[v];
      sc -= 1.2 * sh;
      if (c === target) sc += 0.8;
      if (sc > bs) { bs = sc; best = c; }
    }
    target = best; distT = bfs(target);
  }

  return {
    tick(obs) {
      const me = obs.self, now = obs.tick;
      const ens = [];
      for (const e of obs.enemies) {
        const l = last[e.id]; let v = vel[e.id] || { x: 0, y: 0 };
        if (l) {
          const dx = e.x - l.x, dy = e.y - l.y;
          if (Math.abs(dx) < 4 && Math.abs(dy) < 4) v = { x: 0.5 * v.x + 0.5 * dx, y: 0.5 * v.y + 0.5 * dy };
        }
        vel[e.id] = v; last[e.id] = { x: e.x, y: e.y };
        ens.push({ id: e.id, x: e.x, y: e.y, angle: e.angle, vx: v.x, vy: v.y });
      }
      const hunt = ens.length === 1;
      const myC = cellOf(me.x, me.y);
      // stuck detection
      if (now - stuckT >= 60) {
        const moved = Math.hypot(me.x - stuckX, me.y - stuckY);
        if (moved < 6 && target !== myC && distT) {
          const d = bfs(myC), opts = [];
          for (let c = 0; c < N; c++) if (d[c] >= 1 && d[c] <= 4) opts.push(c);
          if (opts.length) { target = opts[Math.floor(Math.random() * opts.length)]; distT = bfs(target); nextRetarget = now + 90; }
        }
        stuckX = me.x; stuckY = me.y; stuckT = now;
      }
      if (now >= nextRetarget || !distT) { chooseTarget(me, ens, obs.shells, hunt); nextRetarget = now + 20; }
      // waypoint
      let wx, wy, arrived = false;
      const mcx = (myC % COLS + 0.5) * CELL, mcy = (Math.floor(myC / COLS) + 0.5) * CELL;
      if (myC === target || distT[myC] >= 999) {
        wx = mcx; wy = mcy; if (Math.hypot(wx - me.x, wy - me.y) < 8) arrived = true;
      } else {
        let nx = myC;
        for (const v of nbr[myC]) if (distT[v] < distT[nx]) nx = v;
        const dc = (nx % COLS) - (myC % COLS), dr = Math.floor(nx / COLS) - Math.floor(myC / COLS);
        if ((dc !== 0 && Math.abs(me.y - mcy) > 10) || (dr !== 0 && Math.abs(me.x - mcx) > 10)) { wx = mcx; wy = mcy; }
        else { wx = (nx % COLS + 0.5) * CELL; wy = (Math.floor(nx / COLS) + 0.5) * CELL; }
      }
      // aim search
      if (now % 3 === 0 && ens.length) {
        const angs = [];
        for (const e of ens) {
          const d0 = Math.hypot(e.x - me.x, e.y - me.y); if (d0 > 500) continue;
          let px = e.x, py = e.y;
          for (let it = 0; it < 2; it++) { const t = Math.min(Math.hypot(px - me.x, py - me.y) / SS, 45); px = e.x + e.vx * t; py = e.y + e.vy * t; }
          angs.push(Math.atan2(py - me.y, px - me.x), Math.atan2(e.y - me.y, e.x - me.x));
        }
        for (let i = 0; i < 12; i++) angs.push(me.angle + (i - 5.5) * 0.12);
        aim = null; let bc = 1e9;
        for (const a of angs) {
          const r = shotEval(me.x, me.y, a, ens, 100);
          if (r.k <= 0 || (r.back && r.k > 30)) continue;
          const cost = r.k + Math.abs(angDiff(a, me.angle)) / TRATE * 1.5;
          if (cost < bc) { bc = cost; aim = { a, k: r.k }; }
        }
      }
      // goal action
      let mg = 0, tg = 0;
      if (aim && (arrived || aim.k < 40 || hunt)) {
        tg = clamp(angDiff(aim.a, me.angle) * 6, -1, 1); mg = 0;
      } else if (arrived) {
        let ne = null, bd = 1e9;
        for (const e of ens) { const d = Math.hypot(e.x - me.x, e.y - me.y); if (d < bd) { bd = d; ne = e; } }
        if (ne) tg = clamp(angDiff(Math.atan2(ne.y - me.y, ne.x - me.x), me.angle) * 6, -1, 1);
      } else {
        const des = Math.atan2(wy - me.y, wx - me.x), d = angDiff(des, me.angle);
        if (Math.abs(d) > 2.3) {
          const d2 = angDiff(des + PI, me.angle);
          tg = clamp(d2 * 6, -1, 1); mg = Math.abs(d2) < 0.5 ? -1 : 0;
        } else {
          tg = clamp(d * 6, -1, 1); mg = Math.abs(d) < 0.5 ? 1 : Math.abs(d) < 1.1 ? 0.4 : 0;
        }
      }
      // threats
      const tr = [], rr = (T * SS + HIT + 20) * (T * SS + HIT + 20);
      for (const s of obs.shells) {
        const dx = s.x - me.x, dy = s.y - me.y;
        if (dx * dx + dy * dy > rr) continue;
        const xs = new Float32Array(T + 1), ys = new Float32Array(T + 1);
        simShell(s.x, s.y, s.vx, s.vy, T, xs, ys);
        tr.push({ xs, ys, from: s.mine ? Math.max(1, GRACE - s.age) : 1, to: Math.min(T, s.ttl), virt: false });
      }
      for (const e of ens) {
        const d = Math.hypot(e.x - me.x, e.y - me.y); if (d > 320) continue;
        if (Math.abs(angDiff(Math.atan2(me.y - e.y, me.x - e.x), e.angle)) > 0.4) continue;
        const xs = new Float32Array(T + 1), ys = new Float32Array(T + 1);
        let sx = e.x + Math.cos(e.angle) * (TR + SR + 1), sy = e.y + Math.sin(e.angle) * (TR + SR + 1);
        if (hitWall(sx, sy, SR)) { sx = e.x; sy = e.y; }
        simShell(sx, sy, Math.cos(e.angle) * SS, Math.sin(e.angle) * SS, T, xs, ys);
        tr.push({ xs, ys, from: 1, to: T, virt: true });
      }
      const RH = (HIT + 2.5) * (HIT + 2.5), VH = (HIT + 3) * (HIT + 3);
      function danger(x, y, k, res) {
        for (let i = 0; i < tr.length; i++) {
          const t = tr[i]; if (k < t.from || k > t.to) continue;
          const dx = t.xs[k] - x, dy = t.ys[k] - y, d2 = dx * dx + dy * dy;
          if (t.virt) { if (d2 < VH && res.vh > k) res.vh = k; }
          else {
            if (d2 < RH && res.rh > k) res.rh = k;
            if (d2 < 3600) { const d = Math.sqrt(d2) - HIT; if (d < res.cl) res.cl = d; }
          }
        }
      }
      function score(r) { return Math.min(r.rh, T + 1) * 1000 + Math.min(r.vh, T + 1) * 10 + Math.min(r.cl, 30); }
      let act = [mg, tg];
      if (tr.length) {
        let bestS = -1e18;
        const cands = [[mg, tg]].concat(GRID);
        for (const [m1, t1] of cands) {
          const st = { x: me.x, y: me.y, a: me.angle }, r1 = { rh: 99, vh: 99, cl: 40 };
          for (let k = 1; k <= S1; k++) { stepTank(st, m1, t1); danger(st.x, st.y, k, r1); }
          let b2 = -1e18;
          if (r1.rh < 99) b2 = score(r1);
          else for (const [m2, t2] of GRID) {
            const s2 = { x: st.x, y: st.y, a: st.a }, r = { rh: 99, vh: r1.vh, cl: r1.cl };
            for (let k = S1 + 1; k <= T; k++) { stepTank(s2, m2, t2); danger(s2.x, s2.y, k, r); if (r.rh < 99) break; }
            const sc = score(r); if (sc > b2) b2 = sc;
          }
          const tot = b2 - 8 * (Math.abs(m1 - mg) + Math.abs(t1 - tg));
          if (tot > bestS) { bestS = tot; act = [m1, t1]; }
        }
      }
      // firing
      let fire = false;
      if (me.cooldown === 0 && me.shellsLive < (hunt ? 4 : 3) && ens.length) {
        const st = { x: me.x, y: me.y, a: me.angle }; stepTank(st, act[0], act[1]);
        const r = shotEval(st.x, st.y, st.a, ens, 100);
        if (r.k > 0 && (!r.back || r.k <= 30)) fire = true;
      }
      return { move: act[0], turn: act[1], fire };
    },
  };
}
