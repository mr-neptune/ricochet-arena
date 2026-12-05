// Bunker Hunter by claude-opus-5-5
// A positional opportunist that keeps to cells far from enemies and out of their sight lines. It grabs weapon boxes it can reach first, dodges threats with a short simulated lookahead, and fires shells or specials only when a simulated path hits an enemy without coming back at itself.
function makeBot(info) {
  const K = info.constants, M = info.maze, CS = M.cell, COLS = M.cols, ROWS = M.rows, N = COLS * ROWS;
  const TR = K.TANK_R, TURN = K.TURN_RATE, PI = Math.PI;
  const bk = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * CS - 16, y0 = r * CS - 16, x1 = x0 + CS + 32, y1 = y0 + CS + 32, l = [];
    for (const w of M.walls) if (w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0) l.push(w);
    bk.push(l);
  }
  function solid(x, y, rad) {
    if (x < 0 || y < 0 || x >= M.width || y >= M.height) return true;
    const l = bk[Math.floor(y / CS) * COLS + Math.floor(x / CS)];
    for (let i = 0; i < l.length; i++) {
      const w = l[i];
      const dx = Math.max(w.x - x, 0, x - w.x - w.w), dy = Math.max(w.y - y, 0, y - w.y - w.h);
      if (dx * dx + dy * dy < rad * rad) return true;
    }
    return false;
  }
  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const o = M.cells[r][c], i = r * COLS + c, a = [];
    if (!o.n && r > 0) a.push(i - COLS);
    if (!o.s && r < ROWS - 1) a.push(i + COLS);
    if (!o.w && c > 0) a.push(i - 1);
    if (!o.e && c < COLS - 1) a.push(i + 1);
    adj.push(a);
  }
  const cellOf = (x, y) => Math.min(ROWS - 1, Math.max(0, Math.floor(y / CS))) * COLS + Math.min(COLS - 1, Math.max(0, Math.floor(x / CS)));
  const cx = c => (c % COLS) * CS + CS / 2, cy = c => Math.floor(c / COLS) * CS + CS / 2;
  const norm = a => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  function bfs(srcs, blocked) {
    const d = new Array(N).fill(99), q = [];
    for (const s of srcs) if (d[s] > 0) { d[s] = 0; q.push(s); }
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of adj[u]) if (d[v] === 99 && !(blocked && blocked[v])) { d[v] = d[u] + 1; q.push(v); }
    }
    return d;
  }
  function los(x0, y0, x1, y1) {
    const d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / 6);
    for (let i = 1; i < n; i++) { const t = i / n; if (solid(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 1.5)) return false; }
    return true;
  }
  const cl = new Uint8Array(N * N);
  function cellLos(a, b) {
    if (a === b) return true;
    const k = a * N + b;
    if (!cl[k]) { const v = los(cx(a), cy(a), cx(b), cy(b)) ? 1 : 2; cl[k] = v; cl[b * N + a] = v; }
    return cl[k] === 1;
  }
  function path(x, y, vx, vy, rad, mode, n, b0, range) {
    const p = []; let b = b0, fb = b0 > 0 ? 0 : 1e9, dist = 0;
    const sp = Math.hypot(vx, vy);
    for (let t = 0; t < n; t++) {
      if (mode === 's') { x += vx; y += vy; }
      else {
        let stop = false;
        for (let h = 0; h < 2; h++) {
          let bo = false;
          x += vx / 2; if (solid(x, y, rad)) { x -= vx / 2; vx = -vx; bo = true; }
          y += vy / 2; if (solid(x, y, rad)) { y -= vy / 2; vy = -vy; bo = true; }
          if (bo && mode === 'l') { if (b >= 3) { stop = true; break; } b++; if (fb > 1e8) fb = t; }
        }
        if (stop) break;
        if (mode === 'l') { dist += sp; if (dist > range) break; }
      }
      p.push(x, y);
    }
    return { p, fb };
  }
  let prev = {}, prevW = {}, eMines = [], target = -1, tPoint = null, lastTgt = -99, bankAim = null, bankT = 0;
  const IDLE = { move: 0, turn: 0, fire: false, special: false };

  function run(o) {
    const t0 = Date.now();
    const me = o.self;
    if (me.frozen) return IDLE;
    const T = o.tick, ens = o.enemies.filter(e => e.alive);
    const vel = {};
    for (const e of ens) {
      const p = prev[e.id]; let vx = 0, vy = 0;
      if (p) { vx = e.x - p.x; vy = e.y - p.y; if (Math.hypot(vx, vy) > 1.7) { vx = 0; vy = 0; } }
      vel[e.id] = [vx, vy];
      if (prevW[e.id] === 'mine' && e.weapon === null) eMines.push({ x: e.x, y: e.y, t: T });
      prevW[e.id] = e.weapon; prev[e.id] = { x: e.x, y: e.y };
    }
    eMines = eMines.filter(m => T - m.t < 1500);
    const hazards = [];
    for (const m of o.mines) hazards.push({ x: m.x, y: m.y, arm: m.armed ? 0 : m.armsIn });
    for (const m of eMines) hazards.push({ x: m.x, y: m.y, arm: Math.max(0, 90 - (T - m.t)) });
    const myC = cellOf(me.x, me.y);
    const blocked = new Uint8Array(N), hasHaz = new Uint8Array(N);
    for (const h of hazards) { const c = cellOf(h.x, h.y); hasHaz[c] = 1; if (h.arm < 60 && c !== myC) blocked[c] = 1; }
    const eCells = ens.map(e => cellOf(e.x, e.y));
    const mD = bfs([myC], blocked);

    if (tPoint && !o.pickups.some(p => p.x === tPoint.x && p.y === tPoint.y)) { tPoint = null; lastTgt = -99; }
    if (me.weapon && tPoint) { tPoint = null; lastTgt = -99; }
    if (T - lastTgt >= 30 || target < 0) {
      lastTgt = T;
      const eD = bfs(eCells, null);
      const rD = bfs(ens.filter(e => !e.weapon).map(e => cellOf(e.x, e.y)), null);
      let best = -1e9, bc = myC, bp = null;
      for (let c = 0; c < N; c++) {
        if (mD[c] > 10 || blocked[c] || (hasHaz[c] && c !== myC)) continue;
        let s = Math.min(eD[c], 8) * 6 - mD[c] * 1.2 + (c === target ? 4 : 0);
        const x = cx(c), y = cy(c);
        let ex = 0;
        for (let i = 0; i < ens.length; i++) {
          const e = ens[i];
          if (Math.abs(e.x - x) < 450 && Math.abs(e.y - y) < 450 && cellLos(eCells[i], c)) ex++;
        }
        s -= ex * 5;
        let pp = null;
        if (!me.weapon) for (const p of o.pickups) if (cellOf(p.x, p.y) === c && mD[c] < rD[c] && mD[c] < 9) {
          s += 25 + (p.type === 'mine' || p.type === 'missile' ? 0 : 6); pp = p;
        }
        if (s > best) { best = s; bc = c; bp = pp; }
      }
      target = bc; tPoint = bp ? { x: bp.x, y: bp.y } : null;
    }
    const dT = bfs([target], blocked);
    let wp;
    if (myC === target) wp = tPoint || { x: cx(target), y: cy(target) };
    else {
      let nb = -1;
      for (const v of adj[myC]) if (dT[v] < dT[myC] && (nb < 0 || dT[v] < dT[nb])) nb = v;
      if (nb < 0) wp = { x: cx(myC), y: cy(myC) };
      else {
        const dx = Math.sign(cx(nb) - cx(myC)), dy = Math.sign(cy(nb) - cy(myC));
        const off = dx !== 0 ? me.y - cy(myC) : me.x - cx(myC);
        if (Math.abs(off) > 10) wp = dx !== 0 ? { x: cx(myC) + dx * 18, y: cy(myC) } : { x: cx(myC), y: cy(myC) + dy * 18 };
        else wp = { x: cx(nb), y: cy(nb) };
      }
    }

    const H = 30, thr = [], bursts = [];
    const near = (x, y, sp) => { const R = sp * H + 110; return Math.abs(x - me.x) < R && Math.abs(y - me.y) < R; };
    const add = (P, r, st) => {
      for (let i = 0; i < P.length; i += 2) {
        const dx = P[i] - me.x, dy = P[i + 1] - me.y;
        if (dx * dx + dy * dy < (80 + r) * (80 + r)) { thr.push({ p: P, r, s: st }); return; }
      }
    };
    for (const s of o.shells) {
      const r = s.kind === 'pellet' ? 1.5 : s.kind === 'burst' ? 5 : 2.5;
      const isB = s.kind === 'burst';
      if (!near(s.x, s.y, isB ? 8 : Math.hypot(s.vx, s.vy))) continue;
      const n = Math.min(H, s.ttl);
      const R = path(s.x, s.y, s.vx, s.vy, r, 'b', n, 0, 0);
      add(R.p, r, s.owner === me.id && s.age < 6 ? 6 - s.age : 0);
      if (isB && s.ttl <= H && R.p.length >= 2) {
        const i = R.p.length - 2;
        if (Math.hypot(R.p[i] - me.x, R.p[i + 1] - me.y) < 300) bursts.push({ x: R.p[i], y: R.p[i + 1], t: s.ttl });
      }
    }
    for (const l of o.lasers) {
      const R = path(l.x, l.y, l.vx, l.vy, 1.5, 'l', Math.min(H, l.ttl), l.bounces, 720 - l.age * 8);
      add(R.p, 1.5, l.owner === me.id && l.bounces === 0 ? R.fb : 0);
    }
    for (const r of o.rockets) if (near(r.x, r.y, 5)) add(path(r.x, r.y, r.vx, r.vy, 3, 's', H, 0, 0).p, 3, r.owner === me.id && r.age < 8 ? 8 - r.age : 0);
    for (const f of o.fragments) if (near(f.x, f.y, 6)) add(path(f.x, f.y, f.vx, f.vy, 1.5, 's', Math.min(H, f.ttl), 0, 0).p, 1.5, 0);
    for (const m of o.missiles) if (near(m.x, m.y, 2.4)) add(path(m.x, m.y, m.vx, m.vy, 4, 's', H, 0, 0).p, 4, m.owner === me.id && m.age < 45 ? 45 - m.age : 0);

    let aim = null, bestD = 330;
    for (const e of ens) {
      const d = Math.hypot(e.x - me.x, e.y - me.y);
      if (d < bestD && los(me.x, me.y, e.x, e.y)) {
        bestD = d; const v = vel[e.id], tt = Math.min(d / 3.2, 40);
        aim = Math.atan2(e.y + v[1] * tt - me.y, e.x + v[0] * tt - me.x);
      }
    }
    if (aim === null && bankAim !== null && T < bankT) aim = bankAim;
    if (aim === null && me.shellsLive < 4 && T % 3 === 0 && Date.now() - t0 < 5) {
      const ang = Math.random() * 2 * PI - PI, r = shotTest(me.x, me.y, ang, 'shell', ens, vel, 110);
      if (r && r.t > 0) { bankAim = ang; bankT = T + 35; aim = ang; }
    }

    const eNear = ens.filter(e => Math.abs(e.x - me.x) < 480 && Math.abs(e.y - me.y) < 480);
    const eNC = eNear.map(e => cellOf(e.x, e.y));
    function evalCand(pol, mv0, tn0, k) {
      let x = me.x, y = me.y, a = me.angle, a10 = a, f = null;
      const P = [];
      for (let t = 0; t < H; t++) {
        let mv = mv0, tn = t < k ? tn0 : 0;
        if (pol === 1) {
          const dx = wp.x - x, dy = wp.y - y, dd = Math.hypot(dx, dy);
          const df = norm(Math.atan2(dy, dx) - a);
          tn = clamp(df / TURN, -1, 1);
          const ad = Math.abs(df);
          mv = dd < 3 ? 0 : ad < 0.4 ? Math.min(1, dd / 8) : ad < 1.2 ? 0.4 : 0;
        } else if (pol === 2) { tn = clamp(norm(aim - a) / TURN, -1, 1); mv = 0; }
        if (t === 0) f = { move: mv, turn: tn };
        a = norm(a + tn * TURN);
        if (mv !== 0) {
          const sp = mv > 0 ? mv * K.TANK_SPEED : mv * K.TANK_REVERSE;
          const nx = x + Math.cos(a) * sp; if (!solid(nx, y, TR)) x = nx;
          const ny = y + Math.sin(a) * sp; if (!solid(x, ny, TR)) y = ny;
        }
        P.push(x, y);
        if (t === 9) a10 = a;
      }
      let dg = 0;
      for (const th of thr) {
        const lim = TR + th.r + 2, lim2 = lim * lim, soft = (lim + 6) * (lim + 6);
        const n = Math.min(th.p.length, P.length);
        let sf = false;
        for (let i = th.s * 2; i < n; i += 2) {
          const dx = th.p[i] - P[i], dy = th.p[i + 1] - P[i + 1], d2 = dx * dx + dy * dy;
          if (d2 < lim2) { dg += 100 * (1 - i / 2 / (H * 1.5)); break; }
          if (d2 < soft) sf = true;
        }
        if (sf) dg += 3;
      }
      for (const h of hazards) {
        if (Math.abs(h.x - me.x) > 100 || Math.abs(h.y - me.y) > 100) continue;
        for (let i = 0; i < P.length; i += 2) {
          const t = i / 2; if (t + 3 < h.arm) continue;
          const d = Math.hypot(P[i] - h.x, P[i + 1] - h.y);
          if (d < 34) { dg += 80; break; } if (d < 44) { dg += 2; break; }
        }
      }
      for (const b of bursts) {
        for (let i = 0; i < P.length; i += 2) {
          const t = i / 2; if (t < b.t) continue;
          const d = Math.hypot(P[i] - b.x, P[i + 1] - b.y);
          if (d < 6 * (t - b.t) + 13 && d < 255) { dg += 60 * Math.min(1, 14 * 25 / (6.283 * Math.max(d, 1))); break; }
        }
      }
      const ex = P[P.length - 2], ey = P[P.length - 1], ec = cellOf(ex, ey);
      for (let i = 0; i < eNear.length; i++) {
        const e = eNear[i];
        const d = Math.hypot(ex - e.x, ey - e.y); if (d > 420) continue;
        const df = Math.abs(norm(Math.atan2(ey - e.y, ex - e.x) - e.angle));
        if (df < Math.atan2(14, d) + 0.05 && cellLos(eNC[i], ec)) dg += 6;
        if (d < 60) dg += 3;
      }
      let sc = dg + (Math.hypot(ex - wp.x, ey - wp.y) - Math.hypot(me.x - wp.x, me.y - wp.y)) * (aim !== null ? 0.03 : 0.1);
      if (aim !== null) sc += Math.abs(norm(aim - a10)) * 3;
      if (pol === 1) sc -= 0.5;
      return { sc, f };
    }
    let best = evalCand(1, 0, 0, 0);
    if (aim !== null) { const c = evalCand(2, 0, 0, 0); if (c.sc < best.sc) best = c; }
    if (best.sc > 1.5 || T % 4 === 0) {
      outer: for (const mv of [1, 0, -1]) for (const tn of [-1, 0, 1]) for (const k of [8, 30]) {
        if (tn === 0 && k === 8) continue;
        if (Date.now() - t0 > 8) break outer;
        const c = evalCand(0, mv, tn, k); if (c.sc < best.sc) best = c;
      }
    }
    const act = { move: best.f.move, turn: best.f.turn, fire: false, special: false };
    const na = norm(me.angle + act.turn * TURN);
    const sp = act.move > 0 ? act.move * K.TANK_SPEED : act.move * K.TANK_REVERSE;
    let nx = me.x + Math.cos(na) * sp, ny = me.y;
    if (solid(nx, ny, TR)) nx = me.x;
    ny = me.y + Math.sin(na) * sp; if (solid(nx, ny, TR)) ny = me.y;

    if (Date.now() - t0 > 12) return act;
    if (me.cooldown <= 1 && me.shellsLive < K.MAX_SHELLS) {
      const r = shotTest(nx, ny, na, 'shell', ens, vel, 150);
      if (r && r.t > 0) act.fire = true;
    }
    const w = me.weapon;
    if (w && T % 2 === 0) {
      if (w === 'laser' || w === 'rocket') {
        const r = shotTest(nx, ny, na, w, ens, vel); if (r && r.t > 0) act.special = true;
      } else if (w === 'burst') {
        const r = shotTest(nx, ny, na, 'burst', ens, vel, 200);
        if (r && r.t > 0 && Math.hypot(r.x - nx, r.y - ny) > 110) act.special = true;
      } else if (w === 'shotgun') {
        if (aim !== null || T % 6 === 0) {
          let hits = 0, bad = false, close = false;
          for (let i = -3; i <= 3; i++) {
            const r = shotTest(nx, ny, na + i * 0.1, 'pellet', ens, vel, 110);
            if (r && r.t < 0) { bad = true; break; }
            if (r && r.t > 0) { hits++; if (r.t < 40) close = true; }
          }
          if (!bad && (hits >= 2 || (hits >= 1 && close))) act.special = true;
        }
      } else if (w === 'mine') {
        let nd = 99; for (const c of eCells) nd = Math.min(nd, mD[c]);
        if (!hasHaz[myC] && (nd <= 2 || (nd <= 3 && adj[myC].length === 2))) act.special = true;
      } else if (w === 'missile') {
        let nd = 99; for (const c of eCells) nd = Math.min(nd, mD[c]);
        let safe = thr.length === 0 && bursts.length === 0;
        for (const s of o.shells) if (Math.abs(s.x - me.x) < 220 && Math.abs(s.y - me.y) < 220) safe = false;
        if (safe && nd >= 1 && nd <= 4 && !solid(nx + Math.cos(na) * 30, ny + Math.sin(na) * 30, 4)) act.special = true;
      }
    }
    return act;
  }

  function shotTest(x, y, ang, kind, ens, vel, nmax) {
    const S = { shell: [2.5, 3.2, 'b', 160, 6], pellet: [1.5, 4.5, 'b', 150, 6], burst: [5, 2.8, 'b', 300, 6],
      laser: [1.5, 8, 'l', 90, 0], rocket: [3, 5, 's', 200, 999] }[kind];
    const r = S[0], sp = S[1], mode = S[2], n = Math.min(S[3], nmax || 999), grace = S[4];
    const c = Math.cos(ang), s = Math.sin(ang);
    let mx = x + c * (TR + r + 1), my = y + s * (TR + r + 1);
    if (solid(mx, my, r)) { mx = x; my = y; }
    const R = path(mx, my, c * sp, s * sp, r, mode, n, 0, 720), P = R.p;
    const hr = TR + r;
    for (let i = 0; i < P.length / 2; i++) {
      const px = P[2 * i], py = P[2 * i + 1], t = i + 1;
      for (const e of ens) {
        const v = vel[e.id], tt = Math.min(t, 40);
        const dx = px - (e.x + v[0] * tt), dy = py - (e.y + v[1] * tt);
        if (dx * dx + dy * dy < hr * hr) return { t, x: px, y: py };
      }
      const selfOk = mode === 's' ? false : mode === 'l' ? i >= R.fb : t >= grace;
      if (selfOk) {
        const lim = hr + (t < 90 ? 12 : 6);
        if ((px - x) * (px - x) + (py - y) * (py - y) < lim * lim) return { t: -1 };
      }
    }
    return null;
  }

  return {
    tick(o) {
      try { return run(o); } catch (e) { return IDLE; }
    },
  };
}
