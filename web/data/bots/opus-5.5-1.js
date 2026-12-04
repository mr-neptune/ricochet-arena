// Ricochet Sentinel by claude-opus-5-5
// Simulates every nearby shell's bounces, then picks the move closest to its intent that a two-stage lookahead proves safe. It fires only at bank-shot angles that will hit an enemy without coming back to hit itself, and a per-tick time budget keeps every call well under the 20 ms limit.
function makeBot(info) {
  const C = info.constants, M = info.maze, W = M.width, H = M.height, CS = M.cell, COLS = M.cols, ROWS = M.rows;
  const TR = C.TANK_R, SR = C.SHELL_R, SS = C.SHELL_SPEED, TS = C.TANK_SPEED, TV = C.TANK_REVERSE, RATE = C.TURN_RATE;
  const HITR = TR + SR;
  const PI = Math.PI;
  const now = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();
  function grid(r) {
    const g = new Uint8Array(W * H);
    for (const w of M.walls) {
      const x0 = Math.max(0, Math.ceil(w.x - r - 0.5)), x1 = Math.min(W - 1, Math.floor(w.x + w.w + r - 0.5));
      const y0 = Math.max(0, Math.ceil(w.y - r - 0.5)), y1 = Math.min(H - 1, Math.floor(w.y + w.h + r - 0.5));
      for (let y = y0; y <= y1; y++) { const o = y * W; g.fill(1, o + x0, o + x1 + 1); }
    }
    return g;
  }
  const SG = grid(SR), TG = grid(TR);
  const bs = (x, y) => x < 0 || y < 0 || x >= W || y >= H || SG[(y | 0) * W + (x | 0)] === 1;
  const bt = (x, y) => x < 0 || y < 0 || x >= W || y >= H || TG[(y | 0) * W + (x | 0)] === 1;
  const nrm = (a) => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const clamp = (v) => v > 1 ? 1 : v < -1 ? -1 : v;

  const T = 48, K = 8;
  const ACTS = [[1, 0], [1, -1], [1, 1], [0, -1], [0, 1], [0, 0], [-1, 0], [-1, -1], [-1, 1]];

  function trace(s) {
    const P = new Float32Array(2 * T);
    let x = s.x, y = s.y, vx = s.vx, vy = s.vy;
    for (let t = 0; t < T; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx * 0.5; if (bs(nx, y)) vx = -vx; else x = nx;
        const ny = y + vy * 0.5; if (bs(x, ny)) vy = -vy; else y = ny;
      }
      P[2 * t] = x; P[2 * t + 1] = y;
    }
    return P;
  }

  function tstep(st, m, tu) {
    st.a = nrm(st.a + tu * RATE);
    const sp = m >= 0 ? m * TS : m * TV;
    const stuck = bt(st.x, st.y);
    const nx = st.x + Math.cos(st.a) * sp;
    if (stuck || !bt(nx, st.y)) st.x = nx;
    const ny = st.y + Math.sin(st.a) * sp;
    if (stuck || !bt(st.x, ny)) st.y = ny;
  }

  let rel = [];
  function danger(x, y, t) {
    let md = 1e12;
    const i = 2 * (t - 1);
    for (let k = 0; k < rel.length; k++) {
      const s = rel[k];
      if (s.from > t) continue;
      const dx = s.P[i] - x, dy = s.P[i + 1] - y;
      const d = dx * dx + dy * dy;
      if (d < md) md = d;
    }
    return Math.sqrt(md) - HITR;
  }

  function evalFirst(me, a1, full) {
    const st = { x: me.x, y: me.y, a: me.angle };
    let minc = 1e9;
    for (let t = 1; t <= K; t++) {
      tstep(st, a1[0], a1[1]);
      const c = danger(st.x, st.y, t);
      if (c < 1.5) return t;
      if (c < minc) minc = c;
    }
    let best = -1;
    const conts = full ? ACTS : [a1];
    for (const a2 of conts) {
      const s2 = { x: st.x, y: st.y, a: st.a };
      let mc = minc, hit = 0;
      for (let t = K + 1; t <= T; t++) {
        tstep(s2, a2[0], a2[1]);
        const c = danger(s2.x, s2.y, t);
        if (c < 1.5) { hit = t; break; }
        if (c < mc) mc = c;
      }
      const v = hit ? hit : 1000 + Math.min(mc, 40);
      if (v > best) best = v;
      if (best >= 1040) break;
    }
    return best;
  }

  function shotEval(sx, sy, a, maxT, ens) {
    const c = Math.cos(a), s = Math.sin(a);
    let x = sx + c * (TR + SR + 1), y = sy + s * (TR + SR + 1);
    if (bs(x, y)) { x = sx; y = sy; }
    let vx = c * SS, vy = s * SS;
    let hitT = -1, lim = maxT;
    const selfR2 = (HITR + 6) * (HITR + 6), hr2 = (HITR - 1) * (HITR - 1);
    for (let t = 1; t <= lim; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx * 0.5; if (bs(nx, y)) vx = -vx; else x = nx;
        const ny = y + vy * 0.5; if (bs(x, ny)) vy = -vy; else y = ny;
      }
      if (t >= 6) { const dx = x - sx, dy = y - sy; if (dx * dx + dy * dy < selfR2) return -1; }
      if (hitT < 0) {
        const k = t < 25 ? t : 25;
        for (let j = 0; j < ens.length; j++) {
          const e = ens[j];
          const dx = x - (e.x + e.vx * k), dy = y - (e.y + e.vy * k);
          if (dx * dx + dy * dy < hr2) { hitT = t; break; }
        }
        if (hitT > 0) lim = t + 30;
      }
    }
    return hitT;
  }

  const cells = M.cells;
  function bfs(sc) {
    const N = COLS * ROWS;
    const dist = new Int16Array(N).fill(-1), par = new Int16Array(N).fill(-1);
    const q = [sc]; dist[sc] = 0;
    for (let i = 0; i < q.length; i++) {
      const c = q[i], r = (c / COLS) | 0, cc = c % COLS, w = cells[r][cc];
      const nb = [];
      if (!w.n && r > 0) nb.push(c - COLS);
      if (!w.s && r < ROWS - 1) nb.push(c + COLS);
      if (!w.w && cc > 0) nb.push(c - 1);
      if (!w.e && cc < COLS - 1) nb.push(c + 1);
      for (const n of nb) if (dist[n] < 0) { dist[n] = dist[c] + 1; par[n] = c; q.push(n); }
    }
    return { dist, par };
  }
  const cellOf = (x, y) => Math.min(ROWS - 1, Math.max(0, (y / CS) | 0)) * COLS + Math.min(COLS - 1, Math.max(0, (x / CS) | 0));

  const prev = {};
  let aimAngle = null, aimTick = -99, aimPhase = 0;
  let lastPos = null, lastPosTick = 0, unstick = 0, unstickTurn = 1;

  function core(obs, t0) {
    const me = obs.self;
    const ens = obs.enemies.map((e) => {
      const p = prev[e.id];
      let vx = p ? e.x - p.x : 0, vy = p ? e.y - p.y : 0;
      if (vx * vx + vy * vy > 4) { vx = 0; vy = 0; }
      return { id: e.id, x: e.x, y: e.y, vx, vy };
    });
    for (const e of obs.enemies) prev[e.id] = { x: e.x, y: e.y };
    const warm = obs.tick <= 3;

    // relevant shells (closest 14)
    const R = T * (SS + TS) + 30;
    const cand = [];
    for (const s of obs.shells) {
      const dx = s.x - me.x, dy = s.y - me.y, d = dx * dx + dy * dy;
      if (d > R * R) continue;
      cand.push({ s, d });
    }
    cand.sort((a, b) => a.d - b.d);
    rel = [];
    for (let i = 0; i < cand.length && i < 14; i++) {
      const s = cand[i].s;
      rel.push({ P: trace(s), from: s.mine ? Math.max(1, 6 - s.age) : 1 });
    }

    // aim search (time-budgeted)
    const near = ens.filter((e) => { const dx = e.x - me.x, dy = e.y - me.y; return dx * dx + dy * dy < 380 * 380; });
    if (!warm && (obs.tick - aimTick >= 3 || aimAngle === null)) {
      aimTick = obs.tick; aimAngle = null;
      if (near.length) {
        let bestS = 1e9;
        const angs = [];
        for (const e of near) {
          const a0 = Math.atan2(e.y - me.y, e.x - me.x);
          angs.push(a0, a0 + 0.03, a0 - 0.03);
        }
        aimPhase = (aimPhase + 1) & 1;
        for (let k = 0; k < 36; k++) angs.push(-PI + (2 * k + aimPhase) * PI / 36);
        for (const a of angs) {
          if (now() - t0 > 5) break;
          const ht = shotEval(me.x, me.y, a, 100, near);
          if (ht < 0) continue;
          const sc = ht + Math.abs(nrm(a - me.angle)) / RATE * 1.2;
          if (sc < bestS) { bestS = sc; aimAngle = a; }
        }
      }
    }

    let dm = 0, dt = 0;
    if (lastPos === null || obs.tick - lastPosTick >= 40) {
      if (lastPos && unstick <= 0 && aimAngle === null) {
        const dx = me.x - lastPos.x, dy = me.y - lastPos.y;
        if (dx * dx + dy * dy < 16) { unstick = 25; unstickTurn = Math.random() < 0.5 ? -1 : 1; }
      }
      lastPos = { x: me.x, y: me.y }; lastPosTick = obs.tick;
    }
    if (aimAngle !== null) {
      const d = nrm(aimAngle - me.angle);
      dt = clamp(d / RATE); dm = 0;
    } else if (unstick > 0) {
      unstick--; dm = -1; dt = unstickTurn;
    } else if (ens.length) {
      const sc = cellOf(me.x, me.y);
      const { dist, par } = bfs(sc);
      let tgt = null, bd = 1e9;
      for (const e of ens) {
        const c = cellOf(e.x, e.y);
        const d = dist[c] < 0 ? 999 : dist[c];
        if (d < bd) { bd = d; tgt = e; }
      }
      const tc = cellOf(tgt.x, tgt.y);
      if (bd <= 1 || dist[tc] < 0) {
        const d = nrm(Math.atan2(tgt.y - me.y, tgt.x - me.x) - me.angle);
        dt = clamp(d / RATE); dm = 0;
      } else {
        let cur = tc, guard = 0;
        while (par[cur] !== sc && par[cur] >= 0 && guard++ < 200) cur = par[cur];
        const cr = (sc / COLS) | 0, ccol = sc % COLS;
        const nr = (cur / COLS) | 0, ncol = cur % COLS;
        const cx = (ccol + 0.5) * CS, cy = (cr + 0.5) * CS;
        const dc = ncol - ccol;
        const lat = dc !== 0 ? me.y - cy : me.x - cx;
        let wx = (ncol + 0.5) * CS, wy = (nr + 0.5) * CS;
        if (Math.abs(lat) > 12) { wx = cx; wy = cy; }
        const d = nrm(Math.atan2(wy - me.y, wx - me.x) - me.angle);
        dt = clamp(d / RATE);
        const ad = Math.abs(d);
        dm = ad < 0.5 ? 1 : ad < 1.2 ? 0.4 : 0;
      }
    }

    // dodge selection
    let act = [dm, dt];
    if (rel.length) {
      const cands = [act].concat(ACTS);
      const vals = [];
      for (let i = 0; i < cands.length; i++) {
        const full = now() - t0 < 10;
        vals.push(evalFirst(me, cands[i], full));
      }
      if (vals[0] < 1004) {
        let bi = -1, bc = 1e9;
        for (let i = 1; i < cands.length; i++) {
          if (vals[i] < 1004) continue;
          const c = Math.abs(cands[i][0] - dm) + Math.abs(cands[i][1] - dt) * 0.7;
          if (c < bc) { bc = c; bi = i; }
        }
        if (bi < 0) {
          for (let i = 1; i < cands.length; i++) {
            if (vals[i] < 1000) continue;
            const c = -vals[i] * 2 + Math.abs(cands[i][0] - dm) + Math.abs(cands[i][1] - dt) * 0.7;
            if (c < bc) { bc = c; bi = i; }
          }
        }
        if (bi < 0) {
          let bv = -1;
          for (let i = 0; i < cands.length; i++) if (vals[i] > bv) { bv = vals[i]; bi = i; }
        }
        act = cands[bi];
      }
    }

    let fire = false;
    if (!warm && me.shellsLive < C.MAX_SHELLS && me.cooldown <= 1 && near.length && now() - t0 < 14) {
      const st = { x: me.x, y: me.y, a: me.angle };
      tstep(st, act[0], act[1]);
      const ht = shotEval(st.x, st.y, st.a, 110, near);
      if (ht > 0) fire = true;
    }
    return { move: act[0], turn: act[1], fire };
  }

  return {
    tick(obs) {
      const t0 = now();
      try { return core(obs, t0); } catch (e) { return { move: 0, turn: 0, fire: false }; }
    },
  };
}
