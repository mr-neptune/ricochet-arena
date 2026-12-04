// Ricochet Oracle by claude-opus-5-5
// Simulates every live shell's exact ricochet path and picks the safest move/turn using a two-phase lookahead. It scans 144 firing angles for bank shots that hit the enemy without coming back at itself, fires only on a predicted hit, and otherwise chases the enemy through the maze by BFS.
function makeBot(info) {
  const C = info.constants, M = info.maze;
  const W = M.width, H = M.height, CELL = M.cell, COLS = M.cols, ROWS = M.rows;
  const TR = C.TANK_R, SR = C.SHELL_R, SS = C.SHELL_SPEED, TS = C.TANK_SPEED, TRV = C.TANK_REVERSE;
  const TURN = C.TURN_RATE, GR = C.SELF_GRACE, HITR = TR + SR, walls = M.walls;
  const PI = Math.PI;
  const buckets = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * CELL - 16, y0 = r * CELL - 16, x1 = x0 + CELL + 32, y1 = y0 + CELL + 32;
    buckets.push(walls.filter(w => w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0));
  }
  function cellOf(x, y) {
    let c = Math.floor(x / CELL), r = Math.floor(y / CELL);
    if (c < 0) c = 0; if (c >= COLS) c = COLS - 1; if (r < 0) r = 0; if (r >= ROWS) r = ROWS - 1;
    return [r, c];
  }
  function circHit(x, y, rad) {
    if (x < rad || y < rad || x > W - rad || y > H - rad) return true;
    const rc = cellOf(x, y), b = buckets[rc[0] * COLS + rc[1]];
    for (let i = 0; i < b.length; i++) {
      const w = b[i];
      const cx = x < w.x ? w.x : (x > w.x + w.w ? w.x + w.w : x);
      const cy = y < w.y ? w.y : (y > w.y + w.h ? w.y + w.h : y);
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < rad * rad) return true;
    }
    return false;
  }
  function stepShell(s) {
    for (let h = 0; h < 2; h++) {
      const nx = s.x + s.vx / 2;
      if (circHit(nx, s.y, SR)) s.vx = -s.vx; else s.x = nx;
      const ny = s.y + s.vy / 2;
      if (circHit(s.x, ny, SR)) s.vy = -s.vy; else s.y = ny;
    }
  }
  function tstep(s, mv, tn) {
    s.a += tn * TURN;
    const sp = mv >= 0 ? mv * TS : mv * TRV;
    const nx = s.x + Math.cos(s.a) * sp;
    if (!circHit(nx, s.y, TR)) s.x = nx;
    const ny = s.y + Math.sin(s.a) * sp;
    if (!circHit(s.x, ny, TR)) s.y = ny;
  }
  function norm(a) { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  // returns tick of enemy hit, or -1
  function shot(x, y, a, ex, ey, maxT) {
    const ca = Math.cos(a), sa = Math.sin(a);
    let sx = x + ca * (TR + SR + 1), sy = y + sa * (TR + SR + 1);
    if (circHit(sx, sy, SR)) { sx = x; sy = y; }
    const s = { x: sx, y: sy, vx: ca * SS, vy: sa * SS };
    const eR = (HITR - 1.5) * (HITR - 1.5), sR = (HITR + 3) * (HITR + 3);
    for (let t = 1; t <= maxT; t++) {
      stepShell(s);
      let dx = s.x - ex, dy = s.y - ey;
      if (dx * dx + dy * dy < eR) return t;
      if (t > GR) { dx = s.x - x; dy = s.y - y; if (dx * dx + dy * dy < sR) return -1; }
    }
    return -1;
  }

  function bfs(sr, sc, tr, tc) {
    const prev = new Array(ROWS * COLS).fill(-2);
    const q = [sr * COLS + sc]; prev[q[0]] = -1;
    const D = [['n', -1, 0], ['e', 0, 1], ['s', 1, 0], ['w', 0, -1]];
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi], r = Math.floor(cur / COLS), c = cur % COLS;
      if (r === tr && c === tc) break;
      const cell = M.cells[r][c];
      for (const [k, dr, dc] of D) {
        if (cell[k]) continue;
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= ROWS || nc >= COLS) continue;
        const id = nr * COLS + nc;
        if (prev[id] !== -2) continue;
        prev[id] = cur; q.push(id);
      }
    }
    const tid = tr * COLS + tc;
    if (prev[tid] === -2) return null;
    const path = [];
    for (let id = tid; id !== -1; id = prev[id]) path.push(id);
    return path.reverse();
  }

  const acts = [];
  for (const m of [-1, 0, 1]) for (const t of [-1, 0, 1]) acts.push([m, t]);
  const HZ = 70, P1 = 10, DR = (HITR + 2.5) * (HITR + 2.5);
  let stuckHist = [], unstuck = 0;

  return {
    tick(obs) {
      const me = obs.self, en = obs.enemy;
      // shell predictions
      const preds = [];
      for (const sh of obs.shells) {
        const s = { x: sh.x, y: sh.y, vx: sh.vx, vy: sh.vy };
        const arr = new Float64Array(HZ * 2 + 2);
        for (let t = 1; t <= HZ; t++) { stepShell(s); arr[2 * t] = s.x; arr[2 * t + 1] = s.y; }
        const startT = sh.mine ? Math.max(1, GR - sh.age + 1) : 1;
        const endT = Math.min(HZ, sh.ttl != null ? sh.ttl : HZ);
        preds.push({ arr, startT, endT });
      }
      function danger(x, y, t) {
        for (let i = 0; i < preds.length; i++) {
          const p = preds[i];
          if (t < p.startT || t > p.endT) continue;
          const dx = p.arr[2 * t] - x, dy = p.arr[2 * t + 1] - y;
          if (dx * dx + dy * dy < DR) return true;
        }
        return false;
      }
      function safety(mv, tn) {
        if (!preds.length) return HZ + 1;
        const s = { x: me.x, y: me.y, a: me.angle };
        for (let t = 1; t <= P1; t++) { tstep(s, mv, tn); if (danger(s.x, s.y, t)) return t; }
        let best = P1;
        for (const [m2, t2] of acts) {
          const q = { x: s.x, y: s.y, a: s.a };
          let t = P1 + 1, ok = true;
          for (; t <= HZ; t++) { tstep(q, m2, t2); if (danger(q.x, q.y, t)) { ok = false; break; } }
          const v = ok ? HZ + 1 : t;
          if (v > best) best = v;
          if (best > HZ) break;
        }
        return best;
      }

      // aim scan
      const N = 144, hits = new Array(N);
      for (let i = 0; i < N; i++) hits[i] = shot(me.x, me.y, -PI + i * 2 * PI / N, en.x, en.y, 150);
      let aimAng = null, bestCost = Infinity;
      for (let i = 0; i < N; i++) {
        if (hits[i] <= 0) continue;
        const ang = -PI + i * 2 * PI / N;
        const robust = hits[(i + 1) % N] > 0 && hits[(i + N - 1) % N] > 0;
        const cost = Math.abs(norm(ang - me.angle)) / TURN + hits[i] * 0.35 + (robust ? 0 : 12);
        if (cost < bestCost) { bestCost = cost; aimAng = ang; }
      }

      let dm = 0, dt = 0;
      if (aimAng !== null) {
        dt = clamp(norm(aimAng - me.angle) / TURN, -1, 1);
        dm = 0;
      } else {
        const [mr, mc] = cellOf(me.x, me.y), [er, ec] = cellOf(en.x, en.y);
        const path = bfs(mr, mc, er, ec);
        let wx = en.x, wy = en.y;
        if (path && path.length >= 2) {
          const nid = path[1], nr = Math.floor(nid / COLS), nc = nid % COLS;
          const ccx = (mc + 0.5) * CELL, ccy = (mr + 0.5) * CELL;
          if (nc === mc && Math.abs(me.x - ccx) > 12) { wx = ccx; wy = ccy; }
          else if (nr === mr && Math.abs(me.y - ccy) > 12) { wx = ccx; wy = ccy; }
          else { wx = (nc + 0.5) * CELL; wy = (nr + 0.5) * CELL; }
        }
        const d = norm(Math.atan2(wy - me.y, wx - me.x) - me.angle);
        dt = clamp(d / TURN, -1, 1);
        const ad = Math.abs(d);
        dm = ad < 0.5 ? 1 : ad < 1.2 ? 0.4 : 0;
      }

      // stuck handling
      stuckHist.push([me.x, me.y]);
      if (stuckHist.length > 25) stuckHist.shift();
      if (unstuck > 0) { unstuck--; dm = -1; dt = 0.6; }
      else if (dm > 0.5 && stuckHist.length >= 25) {
        const o = stuckHist[0];
        if (Math.hypot(o[0] - me.x, o[1] - me.y) < 3) { unstuck = 20; stuckHist = []; }
      }

      // choose action by safety then closeness to desire
      const cands = acts.concat([[dm, dt]]);
      let bestA = [dm, dt], bestS = -Infinity;
      for (const [m, t] of cands) {
        const s = Math.min(safety(m, t), HZ + 1);
        const sc = s * 100 - (Math.abs(m - dm) + Math.abs(t - dt)) * 10;
        if (sc > bestS) { bestS = sc; bestA = [m, t]; }
      }

      // fire decision with post-move pose
      let fire = false;
      if (me.cooldown <= 0 && me.shellsLive < C.MAX_SHELLS) {
        const s = { x: me.x, y: me.y, a: me.angle };
        tstep(s, bestA[0], bestA[1]);
        const h = shot(s.x, s.y, s.a, en.x, en.y, 150);
        if (h > 0) fire = true;
      }
      return { move: bestA[0], turn: bestA[1], fire };
    },
  };
}
