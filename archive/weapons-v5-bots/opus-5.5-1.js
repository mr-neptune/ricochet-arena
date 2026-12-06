// Ricochet Sniper by claude-opus-5-5
// Searches bank-shot angles that ricochet into enemies and fires only when the simulated shot hits an enemy and not itself. It dodges incoming projectiles by simulating its own movement plans, takes weapon boxes it can reach first, and uses each special weapon only when a simulation shows it will hit. This version replaces the per-call wall checks with a precomputed pixel mask, prunes the aim search and limits it to nearby enemies, and stops long searches when a time budget runs out.
function makeBot(info) {
  const K = info.constants, M = info.maze, CELL = M.cell, COLS = M.cols, ROWS = M.rows, WD = M.width, HT = M.height;
  const TR = K.TANK_R, TURN = K.TURN_RATE, PI = Math.PI, N = COLS * ROWS, H = 45;
  // precomputed collision raster, one bit per radius class
  const RADS = [0.5, 1.5, 2.5, 4, 5, 10.5];
  const grid = new Uint8Array(WD * HT);
  for (const w of M.walls) {
    for (let bi = 0; bi < RADS.length; bi++) {
      const r = RADS[bi], r2 = r * r, bit = 1 << bi;
      const x0 = Math.max(0, Math.floor(w.x - r - 1)), x1 = Math.min(WD - 1, Math.ceil(w.x + w.w + r + 1));
      const y0 = Math.max(0, Math.floor(w.y - r - 1)), y1 = Math.min(HT - 1, Math.ceil(w.y + w.h + r + 1));
      for (let py = y0; py <= y1; py++) {
        const sy = py + 0.5, cy0 = sy < w.y ? w.y : (sy > w.y + w.h ? w.y + w.h : sy), dy = sy - cy0;
        for (let px = x0; px <= x1; px++) {
          const sx = px + 0.5, cx0 = sx < w.x ? w.x : (sx > w.x + w.w ? w.x + w.w : sx), dx = sx - cx0;
          if (dx * dx + dy * dy < r2) grid[py * WD + px] |= bit;
        }
      }
    }
  }
  function hit(x, y, r) {
    if (!(x >= 0 && y >= 0 && x < WD && y < HT)) return true;
    const bit = r < 1 ? 1 : r < 2 ? 2 : r < 3 ? 4 : r < 4.5 ? 8 : r < 6 ? 16 : 32;
    return (grid[(y | 0) * WD + (x | 0)] & bit) !== 0;
  }
  const nb = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const cl = M.cells[r][c], l = [], i = r * COLS + c;
    if (!cl.n && r > 0) l.push(i - COLS);
    if (!cl.s && r < ROWS - 1) l.push(i + COLS);
    if (!cl.e && c < COLS - 1) l.push(i + 1);
    if (!cl.w && c > 0) l.push(i - 1);
    nb.push(l);
  }
  const D = new Int16Array(N * N).fill(999), NX = new Int16Array(N * N).fill(-1);
  for (let t = 0; t < N; t++) {
    const q = [t]; D[t * N + t] = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const v of nb[u]) if (D[t * N + v] >= 999) { D[t * N + v] = D[t * N + u] + 1; NX[v * N + t] = u; q.push(v); }
    }
  }
  const pd = (a, b) => D[b * N + a];
  function cellOf(x, y) {
    let c = Math.floor(x / CELL), r = Math.floor(y / CELL);
    c = Math.max(0, Math.min(COLS - 1, c)); r = Math.max(0, Math.min(ROWS - 1, r));
    return r * COLS + c;
  }
  const cx = i => (i % COLS) * CELL + CELL / 2, cy = i => Math.floor(i / COLS) * CELL + CELL / 2;
  function nrm(a) { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; }
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  function stepB(p, r) {
    for (let h = 0; h < 2; h++) {
      const hx = p.vx / 2; p.x += hx; if (hit(p.x, p.y, r)) { p.x -= hx; p.vx = -p.vx; }
      const hy = p.vy / 2; p.y += hy; if (hit(p.x, p.y, r)) { p.y -= hy; p.vy = -p.vy; }
    }
  }

  let me = null, enemies = [];
  function shellTrace(x, y, ang, r, spd, maxT) {
    const c = Math.cos(ang), s = Math.sin(ang);
    let mx = x + c * (TR + r + 1), my = y + s * (TR + r + 1);
    if (hit(mx, my, r)) { mx = x; my = y; }
    const p = { x: mx, y: my, vx: c * spd, vy: s * spd };
    const reach = maxT * spd + 40, cand = [];
    for (const e of enemies) if (Math.abs(e.x - x) < reach && Math.abs(e.y - y) < reach) cand.push(e);
    for (let t = 1; t <= maxT; t++) {
      stepB(p, r);
      const tol = t < 40 ? -1 : -4;
      for (let i = 0; i < cand.length; i++) {
        const e = cand[i], dx = p.x - e.x, dy = p.y - e.y, rr = TR + r + tol;
        if (dx * dx + dy * dy < rr * rr) return { t, e, x: p.x, y: p.y };
      }
      if (t >= 5) {
        const dx = p.x - x, dy = p.y - y, rr = TR + r + 4;
        if (dx * dx + dy * dy < rr * rr) return { t: -1 };
      }
    }
    return null;
  }
  function laserTrace(x, y, ang) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const p = { x: x + c * (TR + 1), y: y + s * (TR + 1), vx: c * 2, vy: s * 2 };
    let bounces = 0;
    for (let len = 0; len < 480; len += 2) {
      p.x += p.vx; if (hit(p.x, p.y, 0.5)) { p.x -= p.vx; p.vx = -p.vx; bounces++; }
      p.y += p.vy; if (hit(p.x, p.y, 0.5)) { p.y -= p.vy; p.vy = -p.vy; bounces++; }
      if (bounces > 3) return null;
      for (const e of enemies) {
        const dx = p.x - e.x, dy = p.y - e.y;
        if (dx * dx + dy * dy < (TR - 1.5) * (TR - 1.5)) return { t: 1, e };
      }
      if (bounces >= 1) {
        const dx = p.x - x, dy = p.y - y;
        if (dx * dx + dy * dy < (TR + 3) * (TR + 3)) return { t: -1 };
      }
    }
    return null;
  }

  function buildTracks(obs) {
    const tr = [];
    const near = (pos, end, start, r) => {
      for (let t = Math.max(1, start); t <= end; t++) {
        const dx = pos[2 * t] - me.x, dy = pos[2 * t + 1] - me.y, lim = TR + r + 6 + 1.6 * t;
        if (dx * dx + dy * dy < lim * lim) return true;
      }
      return false;
    };
    for (const s of obs.shells) {
      const r = s.kind === 'pellet' ? 1.5 : s.kind === 'burst' ? 5 : 2.5;
      const sp = Math.hypot(s.vx, s.vy);
      if (Math.hypot(s.x - me.x, s.y - me.y) > sp * H + 60 && !(s.kind === 'burst')) continue;
      const p = { x: s.x, y: s.y, vx: s.vx, vy: s.vy }, pos = new Float32Array(2 * H + 2);
      pos[0] = p.x; pos[1] = p.y; let end = H;
      for (let t = 1; t <= H; t++) {
        if (s.ttl != null && t > s.ttl) { end = t - 1; break; }
        stepB(p, r); pos[2 * t] = p.x; pos[2 * t + 1] = p.y;
      }
      const own = s.owner === me.id, start = own ? Math.max(0, 6 - (s.age || 0)) : 0;
      if (near(pos, end, start, r)) tr.push({ k: 0, pos, r, start, end });
      if (s.kind === 'burst' && s.ttl != null && s.ttl <= H) tr.push({ k: 2, x: pos[2 * end], y: pos[2 * end + 1], t0: end });
    }
    for (const f of obs.fragments || []) {
      const pos = new Float32Array(2 * H + 2); let end = Math.min(H, f.ttl != null ? f.ttl : 40);
      for (let t = 0; t <= end; t++) { pos[2 * t] = f.x + f.vx * t; pos[2 * t + 1] = f.y + f.vy * t; }
      if (near(pos, end, 0, 1.5)) tr.push({ k: 0, pos, r: 1.5, start: 0, end });
    }
    for (const rk of obs.rockets || []) {
      if (rk.owner === me.id) continue;
      const pos = new Float32Array(2 * H + 2);
      for (let t = 0; t <= H; t++) { pos[2 * t] = rk.x + rk.vx * t; pos[2 * t + 1] = rk.y + rk.vy * t; }
      if (near(pos, H, 0, 3)) tr.push({ k: 0, pos, r: 3, start: 0, end: H });
    }
    for (const m of obs.missiles || []) {
      const pos = new Float32Array(2 * H + 2);
      let x = m.x, y = m.y, a = m.angle != null ? m.angle : Math.atan2(m.vy, m.vx), sp = m.speed || 2.2, end = H;
      pos[0] = x; pos[1] = y;
      for (let t = 1; t <= H; t++) {
        if (m.target === me.id) a += clamp(nrm(Math.atan2(me.y - y, me.x - x) - a), -0.12, 0.12);
        x += Math.cos(a) * sp; y += Math.sin(a) * sp;
        if (hit(x, y, 4)) { end = t - 1; break; }
        pos[2 * t] = x; pos[2 * t + 1] = y;
      }
      const start = m.owner === me.id ? Math.max(0, 45 - (m.age || 0)) : 0;
      if (near(pos, end, start, 6)) tr.push({ k: 0, pos, r: 6, start, end });
    }
    for (const mn of obs.mines || []) {
      const dx = mn.x - me.x, dy = mn.y - me.y;
      if (dx * dx + dy * dy < 200 * 200) tr.push({ k: 1, x: mn.x, y: mn.y, start: Math.max(0, mn.armed ? 0 : (mn.armsIn || 0) - 2) });
    }
    return tr;
  }
  function collide(tracks, t, x, y) {
    for (let i = 0; i < tracks.length; i++) {
      const k = tracks[i];
      if (k.k === 0) {
        if (t < k.start || t > k.end) continue;
        const dx = k.pos[2 * t] - x, dy = k.pos[2 * t + 1] - y, rr = TR + k.r + 2;
        if (dx * dx + dy * dy < rr * rr) return true;
      } else if (k.k === 1) {
        if (t < k.start) continue;
        const dx = k.x - x, dy = k.y - y;
        if (dx * dx + dy * dy < 22 * 22) return true;
      } else {
        const dt = t - k.t0; if (dt < 0 || dt > 40) continue;
        const d = Math.hypot(k.x - x, k.y - y);
        if (d < 6 * dt + TR + 3 && d > 2 * dt - TR - 3) return true;
      }
    }
    return false;
  }
  function evalPlan(tracks, m1, t1, n1, m2, t2) {
    let x = me.x, y = me.y, a = me.angle;
    for (let t = 1; t <= H; t++) {
      const m = t <= n1 ? m1 : m2, tu = t <= n1 ? t1 : t2;
      a += tu * TURN;
      const sp = m >= 0 ? m * 1.6 : m * 1.0;
      const nx = x + Math.cos(a) * sp, ny = y + Math.sin(a) * sp;
      if (!hit(nx, ny, TR - 0.5)) { x = nx; y = ny; }
      else if (!hit(nx, y, TR - 0.5)) x = nx;
      else if (!hit(x, ny, TR - 0.5)) y = ny;
      if (collide(tracks, t, x, y)) return t;
    }
    return H + 1;
  }
  const MOVES = [1, 0, -1], TURNS = [-1, 0, 1];
  function bestCont(tracks, m1, t1) {
    let best = 0;
    for (const m2 of MOVES) for (const t2 of TURNS) {
      const h = evalPlan(tracks, m1, t1, 10, m2, t2);
      if (h > best) best = h;
      if (best > H) return best;
    }
    return best;
  }

  let aimCache = null, lastPos = null, unstick = 0, unstickTurn = 1, holdT = 0, lastWeapon = null;

  function steer(tx, ty) {
    const da = Math.atan2(ty - me.y, tx - me.x), d = nrm(da - me.angle);
    if (Math.abs(d) > 2.5 && Math.hypot(tx - me.x, ty - me.y) < 70) {
      const d2 = nrm(da + PI - me.angle);
      return { move: Math.abs(d2) < 0.4 ? -1 : 0, turn: clamp(d2 / TURN, -1, 1) };
    }
    return { move: Math.abs(d) < 0.35 ? 1 : Math.abs(d) < 0.9 ? 0.35 : 0, turn: clamp(d / TURN, -1, 1) };
  }
  function navTo(goal, gx, gy) {
    const my = cellOf(me.x, me.y);
    if (goal === my) return steer(gx, gy);
    const nx = NX[my * N + goal];
    if (nx < 0) return steer(gx, gy);
    const ccx = cx(my), ccy = cy(my), dxc = cx(nx) - ccx, dyc = cy(nx) - ccy;
    const perp = dxc !== 0 ? Math.abs(me.y - ccy) : Math.abs(me.x - ccx);
    const along = dxc !== 0 ? (me.x - ccx) * Math.sign(dxc) : (me.y - ccy) * Math.sign(dyc);
    if (perp > 9 && along < 18) return steer(ccx + dxc * 0.45, ccy + dyc * 0.45);
    return steer(cx(nx), cy(nx));
  }
  function searchAim(kind) {
    const angs = [];
    for (const e of enemies) {
      const a = Math.atan2(e.y - me.y, e.x - me.x);
      angs.push(a, a + 0.03, a - 0.03);
    }
    for (let i = 0; i < 60; i++) angs.push(-PI + i * 2 * PI / 60);
    let best = null;
    for (const a of angs) {
      const tc = Math.abs(nrm(a - me.angle)) / TURN * 1.5;
      if (kind === 'laser') {
        if (best && tc >= best.sc) continue;
        const r = laserTrace(me.x, me.y, a);
        if (!r || r.t < 0) continue;
        best = { a, sc: tc, t: 1 };
      } else {
        const maxT = best ? Math.min(110, Math.floor(best.sc - tc)) : 110;
        if (maxT <= 5) continue;
        const r = shellTrace(me.x, me.y, a, 2.5, 3.2, maxT);
        if (!r || r.t < 0) continue;
        const sc = r.t + tc;
        if (!best || sc < best.sc) best = { a, sc, t: r.t };
      }
    }
    return best;
  }

  return {
    tick(obs) {
      const t0 = Date.now();
      me = obs.self;
      const idle = { move: 0, turn: 0, fire: false, special: false };
      if (!me || me.frozen) return idle;
      enemies = (obs.enemies || []).filter(e => e.alive !== false);
      const myCell = cellOf(me.x, me.y);
      if (me.weapon !== lastWeapon) { holdT = 0; lastWeapon = me.weapon; aimCache = null; } else holdT++;
      const tracks = buildTracks(obs);

      let tgt = null, tgtD = 1e9;
      for (const e of enemies) {
        const d = pd(myCell, cellOf(e.x, e.y)) + Math.hypot(e.x - me.x, e.y - me.y) / 1000;
        if (d < tgtD) { tgtD = d; tgt = e; }
      }
      let nearE = false;
      for (const e of enemies) if (Math.hypot(e.x - me.x, e.y - me.y) < (me.weapon === 'laser' ? 500 : 380)) nearE = true;

      if (!nearE) aimCache = null;
      else if (obs.tick % 4 === 0 || !aimCache) {
        let best = null;
        if (me.weapon === 'laser') { best = searchAim('laser'); if (best) best.sc -= 100; }
        if (!best) best = searchAim('shell');
        aimCache = best;
      }

      let act = null;
      if (me.weapon === 'rocket' && enemies.length) {
        let e = null, bd = 1e9;
        for (const en of enemies) { const d = Math.hypot(en.x - me.x, en.y - me.y); if (d < bd) { bd = d; e = en; } }
        if (bd < 520) {
          const d = nrm(Math.atan2(e.y - me.y, e.x - me.x) - me.angle);
          act = { move: 0, turn: clamp(d / TURN, -1, 1) };
        }
      }
      if (!act && aimCache && aimCache.sc < 140) {
        const d = nrm(aimCache.a - me.angle);
        act = { move: 0, turn: clamp(d / TURN, -1, 1) };
      }
      if (!act) {
        let goal = -1, gx = 0, gy = 0;
        if (!me.weapon && obs.pickups && obs.pickups.length) {
          let bs = 1e9;
          for (const p of obs.pickups) {
            const pc = cellOf(p.x, p.y), md = pd(myCell, pc);
            let ed = 1e9; for (const e of enemies) if (!e.weapon) ed = Math.min(ed, pd(cellOf(e.x, e.y), pc));
            if (md <= ed + 1 && md < 12 && md < bs) { bs = md; goal = pc; gx = p.x; gy = p.y; }
          }
        }
        if (goal < 0 && tgt) {
          const tc = cellOf(tgt.x, tgt.y);
          if (pd(myCell, tc) > 1) { goal = tc; gx = tgt.x; gy = tgt.y; }
          else { const d = nrm(Math.atan2(tgt.y - me.y, tgt.x - me.x) - me.angle); act = { move: 0, turn: clamp(d / TURN, -1, 1) }; }
        }
        if (!act) act = goal >= 0 ? navTo(goal, gx, gy) : steer(cx(myCell), cy(myCell));
        if (obs.tick % 40 === 0) {
          if (lastPos && Math.hypot(me.x - lastPos.x, me.y - lastPos.y) < 4 && act.move > 0.3) { unstick = 25; unstickTurn = Math.random() < 0.5 ? -1 : 1; }
          lastPos = { x: me.x, y: me.y };
        }
        if (unstick > 0) { unstick--; act = { move: -1, turn: unstickTurn }; }
      }
      act.move = clamp(act.move, -1, 1); act.turn = clamp(act.turn, -1, 1);

      if (tracks.length) {
        const s = bestCont(tracks, act.move, act.turn);
        if (s <= H) {
          let best = null;
          outer: for (const m1 of [1, 0.5, 0, -1]) for (const t1 of TURNS) {
            if (Date.now() - t0 > 10) break outer;
            const h = bestCont(tracks, m1, t1);
            const sim = Math.abs(m1 - act.move) + Math.abs(t1 - act.turn);
            if (!best || h > best.h || (h === best.h && sim < best.sim)) best = { h, sim, m1, t1 };
          }
          if (best && best.h > s) act = { move: best.m1, turn: best.t1 };
        }
      }

      const na = me.angle + act.turn * TURN;
      const sp = act.move >= 0 ? act.move * 1.6 : act.move;
      let px = me.x + Math.cos(na) * sp, py = me.y + Math.sin(na) * sp;
      if (hit(px, py, TR - 0.5)) { px = me.x; py = me.y; }

      let fire = false, special = false;
      if (enemies.length) {
        if (me.cooldown === 0 && me.shellsLive < 5 && nearE) {
          const r = shellTrace(px, py, na, 2.5, 3.2, 110);
          if (r && r.t > 0 && (me.shellsLive < 3 || r.t < 60)) fire = true;
        }
        const w = me.weapon;
        if (w === 'laser') {
          if (nearE) { const r = laserTrace(px, py, na); if (r && r.t > 0) special = true; }
        } else if (w === 'rocket') {
          const c = Math.cos(na), s = Math.sin(na);
          for (const e of enemies) {
            const dx = e.x - px, dy = e.y - py, along = dx * c + dy * s, perp = Math.abs(-dx * s + dy * c);
            if (along > 15 && along < 700 && perp < 8 + Math.min(4, along / 100)) special = true;
          }
        } else if (w === 'shotgun') {
          if (nearE) {
            let hits = 0, self = false;
            for (let i = 0; i < 7; i++) {
              const r = shellTrace(px, py, na + 0.6 * (i / 6 - 0.5), 1.5, 4.5, 70);
              if (r) { if (r.t < 0) self = true; else if (r.t < 45) hits++; }
            }
            if (hits >= 1 && !self) special = true;
          }
        } else if (w === 'burst') {
          if (nearE) {
            const r = shellTrace(px, py, na, 5, 2.8, 150);
            if (r && r.t > 0 && Math.hypot(r.x - px, r.y - py) > 140) special = true;
          }
        } else if (w === 'missile') {
          let close = false;
          for (const e of enemies) if (pd(myCell, cellOf(e.x, e.y)) <= 4) close = true;
          let clear = true;
          for (let d = 14; d <= 44; d += 6) if (hit(px + Math.cos(na) * d, py + Math.sin(na) * d, 5)) clear = false;
          const threat = tracks.some(k => k.k === 0);
          if (close && clear && !threat) special = true;
          else if (close && !clear) {
            for (const n of nb[myCell]) {
              const da = nrm(Math.atan2(cy(n) - me.y, cx(n) - me.x) - me.angle);
              if (Math.abs(da) < 1.6 && tracks.length === 0) { act.turn = clamp(da / TURN, -1, 1); break; }
            }
          }
        } else if (w === 'mine') {
          const deg = nb[myCell].length;
          let mineNear = false;
          for (const mn of obs.mines || []) if (Math.hypot(mn.x - me.x, mn.y - me.y) < 90) mineNear = true;
          if (!mineNear && ((holdT > 60 && deg <= 2) || tgtD <= 1.5 || holdT > 900)) special = true;
        }
      }
      return { move: act.move, turn: act.turn, fire, special };
    },
  };
}
