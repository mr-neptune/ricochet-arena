// Ricochet Hunter by claude-opus-5-5
// An aggressive hunter that moves through the maze toward the nearest reachable enemy, scans many ricochet angles to find bank shots, and fires its specials at once when they line up. It takes any box it can reach first, dodges threats with a short simulator, and keeps every tick within a hard time budget.
function makeBot(info) {
  const K = info.constants, M = info.maze, W = M.width, H = M.height, C = M.cell, NC = M.cols, NR = M.rows;
  const TR = K.TURN_RATE, TSP = K.TANK_SPEED, TREV = K.TANK_REVERSE, R = K.TANK_R, SR = K.SHELL_R;
  const PI = Math.PI, HZ = 36, MAXP = 70;
  const norm = a => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  let T0 = 0; const el = () => Date.now() - T0;
  function mkGrid(r) {
    const g = new Uint8Array(W * H);
    for (const w of M.walls) {
      const x0 = Math.max(0, Math.floor(w.x - r)), x1 = Math.min(W - 1, Math.ceil(w.x + w.w + r));
      const y0 = Math.max(0, Math.floor(w.y - r)), y1 = Math.min(H - 1, Math.ceil(w.y + w.h + r));
      for (let y = y0; y <= y1; y++) {
        const dy = Math.max(w.y - y, 0, y - (w.y + w.h));
        for (let x = x0; x <= x1; x++) {
          const dx = Math.max(w.x - x, 0, x - (w.x + w.w));
          if (dx * dx + dy * dy < r * r) g[y * W + x] = 1;
        }
      }
    }
    return g;
  }
  const gS = mkGrid(SR), gT = mkGrid(R), gL = mkGrid(R + 3);
  function blk(g, x, y) {
    const xi = Math.round(x), yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= W || yi >= H) return true;
    return g[yi * W + xi] === 1;
  }
  function los(g, x0, y0, x1, y1) {
    const d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / 5);
    for (let i = 1; i <= n; i++) { const f = i / n; if (blk(g, x0 + (x1 - x0) * f, y0 + (y1 - y0) * f)) return false; }
    return true;
  }
  const nbr = [];
  for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
    const k = M.cells[r][c], l = [];
    if (!k.n && r > 0) l.push((r - 1) * NC + c);
    if (!k.s && r < NR - 1) l.push((r + 1) * NC + c);
    if (!k.w && c > 0) l.push(r * NC + c - 1);
    if (!k.e && c < NC - 1) l.push(r * NC + c + 1);
    nbr.push(l);
  }
  const NN = NC * NR;
  const depth = i => { const r = (i / NC) | 0, c = i % NC; return Math.min(r, c, NR - 1 - r, NC - 1 - c); };
  const dc = [];
  function distFrom(s) {
    if (dc[s]) return dc[s];
    const d = new Int16Array(NN).fill(999); d[s] = 0; const q = [s];
    for (let h = 0; h < q.length; h++) { const u = q[h]; for (const v of nbr[u]) if (d[v] === 999) { d[v] = d[u] + 1; q.push(v); } }
    return (dc[s] = d);
  }
  const cellOf = (x, y) => clamp(Math.floor(y / C), 0, NR - 1) * NC + clamp(Math.floor(x / C), 0, NC - 1);
  const ccx = i => (i % NC + 0.5) * C, ccy = i => (((i / NC) | 0) + 0.5) * C;
  const ringAt = t => t < K.ZONE_START ? 0 : Math.min(K.ZONE_MAX_RING, 1 + Math.floor((t - K.ZONE_START) / K.ZONE_STEP));

  const TX = new Float32Array(400), TY = new Float32Array(400), TB = new Uint8Array(400);
  function trace(sx, sy, a, v, n) {
    let x = sx, y = sy, vx = Math.cos(a) * v / 2, vy = Math.sin(a) * v / 2, b = 0;
    TX[0] = x; TY[0] = y; TB[0] = 0;
    for (let t = 1; t <= n; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx; if (blk(gS, nx, y)) { vx = -vx; b++; } else x = nx;
        const ny = y + vy; if (blk(gS, x, ny)) { vy = -vy; b++; } else y = ny;
      }
      TX[t] = x; TY[t] = y; TB[t] = b > 255 ? 255 : b;
    }
  }
  function evalPath(n, rad, laser, mx, my, ens) {
    const sr = laser ? (R + 2) * (R + 2) : (R + rad + 4) * (R + rad + 4);
    const hr = laser ? (R - 1) * (R - 1) : (R + rad - 1.5) * (R + rad - 1.5);
    for (let t = 1; t <= n; t++) {
      const x = TX[t], y = TY[t];
      if (laser) {
        if (TB[t] > 3) return 0;
        if (TB[t] >= 1) { const dx = x - mx, dy = y - my; if (dx * dx + dy * dy < sr) return -1; }
      } else if (t >= 6) { const dx = x - mx, dy = y - my; if (dx * dx + dy * dy < sr) return -1; }
      const tt = laser ? 0 : Math.min(t, 30);
      for (let i = 0; i < ens.length; i++) {
        const e = ens[i], dx = x - (e.x + e.vx * tt), dy = y - (e.y + e.vy * tt);
        if (dx * dx + dy * dy < hr) return t;
      }
    }
    return 0;
  }
  const KP = {
    shell: { v: 3.2, n: 120, r: SR, laser: false, tw: 1, k: 32 },
    laser: { v: 3.2, n: 150, r: 0, laser: true, tw: 0, k: 60 },
    burst: { v: 2.8, n: 160, r: 5, laser: false, tw: 1, k: 32 },
  };
  let scanN = 0;
  function scan(kind, me, near, budget) {
    const P = KP[kind]; let best = null; const step = 2 * PI / P.k, off = ((scanN++) % 4) * step / 4;
    const angs = [];
    for (const e of near) { const a = Math.atan2(e.y - me.y, e.x - me.x); angs.push(a, a + 0.05, a - 0.05); }
    for (let k = 0; k < P.k; k++) angs.push(-PI + off + k * step);
    for (let i = 0; i < angs.length; i++) {
      if ((i & 7) === 7 && el() > budget) break;
      const a = angs[i];
      const mx = me.x + Math.cos(a) * (R + SR + 1), my = me.y + Math.sin(a) * (R + SR + 1);
      if (blk(gS, mx, my)) continue;
      trace(mx, my, a, P.v, P.n);
      const h = evalPath(P.n, P.r, P.laser, me.x, me.y, near);
      if (h > 0) { const sc = h * P.tw + Math.abs(norm(a - me.angle)) / TR; if (!best || sc < best.sc) best = { a, sc, h }; }
    }
    return best;
  }

  const TXs = new Float32Array(MAXP * (HZ + 1)), TYs = new Float32Array(MAXP * (HZ + 1));
  const thR = new Float32Array(MAXP), thFrom = new Int16Array(MAXP), thTo = new Int16Array(MAXP), thBurst = new Int16Array(MAXP);
  let NT = 0;

  let prev = {}, suspects = [], shellAim = null, wAim = null, stuckT = 0, stuckC = 0, lastX = -1, lastY = -1, heldSince = 0, lastW = null;

  function tickImpl(obs) {
    const me = obs.self, tk = obs.tick;
    if (me.weapon !== lastW) { if (me.weapon) heldSince = tk; lastW = me.weapon; }
    if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
    const ens = [];
    for (const e of obs.enemies) {
      if (!e.alive) continue;
      const p = prev[e.id]; let vx = 0, vy = 0;
      if (p) {
        vx = e.x - p.x; vy = e.y - p.y; const s = Math.hypot(vx, vy);
        if (s > 1.6) { vx *= 1.6 / s; vy *= 1.6 / s; }
        if (p.w === 'mine' && !e.weapon && suspects.length < 20) suspects.push({ x: e.x, y: e.y, until: tk + 1500 });
      }
      ens.push({ id: e.id, x: e.x, y: e.y, vx, vy, w: e.weapon, cell: cellOf(e.x, e.y), d: Math.hypot(e.x - me.x, e.y - me.y) });
    }
    prev = {}; for (const e of obs.enemies) prev[e.id] = { x: e.x, y: e.y, w: e.weapon };
    suspects = suspects.filter(s => s.until > tk);
    const near = ens.filter(e => e.d < 480).sort((a, b) => a.d - b.d).slice(0, 4);

    // navigation
    const myCell = cellOf(me.x, me.y), dMe = distFrom(myCell);
    const z = obs.zone; let ringT = z.ring;
    if (z.ticksToNext != null && z.ticksToNext < 700) ringT = z.nextRing;
    let goalCell = -1, gx = 0, gy = 0, bestD = 999;
    if (depth(myCell) < ringT) {
      for (let i = 0; i < NN; i++) if (depth(i) >= ringT && dMe[i] < bestD) { bestD = dMe[i]; goalCell = i; }
      if (goalCell >= 0) { gx = ccx(goalCell); gy = ccy(goalCell); }
    } else if (!me.weapon) {
      for (const p of obs.pickups) {
        const pc = cellOf(p.x, p.y); if (depth(pc) < ringT) continue;
        const dp = distFrom(pc), md = dp[myCell]; let emin = 999;
        for (const e of ens) emin = Math.min(emin, dp[e.cell]);
        if (md <= emin && md < 12 && md < bestD) { bestD = md; goalCell = pc; gx = p.x; gy = p.y; }
      }
    }
    let tgt = null;
    for (const e of ens) {
      if (depth(e.cell) < ringT) continue;
      if (!tgt || dMe[e.cell] < dMe[tgt.cell] || (dMe[e.cell] === dMe[tgt.cell] && e.d < tgt.d)) tgt = e;
    }
    if (goalCell < 0 && tgt) { goalCell = tgt.cell; gx = tgt.x; gy = tgt.y; }
    if (goalCell < 0) { goalCell = 4 * NC + 7; gx = ccx(goalCell); gy = ccy(goalCell); }
    let wx, wy;
    if (goalCell === myCell || (Math.hypot(gx - me.x, gy - me.y) < 300 && los(gL, me.x, me.y, gx, gy))) { wx = gx; wy = gy; }
    else {
      const dg = distFrom(goalCell); let nx = myCell;
      for (const n of nbr[myCell]) if (dg[n] < dg[nx]) nx = n;
      wx = ccx(nx); wy = ccy(nx);
      let n2 = nx; for (const n of nbr[nx]) if (dg[n] < dg[n2]) n2 = n;
      if (n2 !== nx && los(gL, me.x, me.y, ccx(n2), ccy(n2))) { wx = ccx(n2); wy = ccy(n2); }
    }
    const steer = (ta, go) => {
      const d = norm(ta - me.angle), ad = Math.abs(d);
      return { move: go ? (ad < 0.35 ? 1 : ad < 0.9 ? 0.4 : 0) : 0, turn: clamp(d / TR, -1, 1) };
    };
    let des = steer(Math.atan2(wy - me.y, wx - me.x), true);

    // aiming (staggered, time-budgeted)
    if (tk % 4 === 0) shellAim = (me.shellsLive < 5 && near.length) ? scan('shell', me, near, 5) : null;
    if (tk % 4 === 2) wAim = ((me.weapon === 'laser' || me.weapon === 'burst') && near.length) ? scan(me.weapon, me, near, 5) : null;
    if (me.weapon !== 'laser' && me.weapon !== 'burst') wAim = null;
    let aimA = null, missileA = null;
    if (me.weapon === 'rocket') {
      let be = null; for (const e of ens) if (e.d < 450 && (!be || e.d < be.d)) be = e;
      if (be) { const t = be.d / 5; aimA = Math.atan2(be.y + be.vy * t - me.y, be.x + be.vx * t - me.x); }
    }
    if (me.weapon === 'missile' && tgt && dMe[tgt.cell] <= 5) {
      if (tgt.cell === myCell) missileA = Math.atan2(tgt.y - me.y, tgt.x - me.x);
      else { const dg = distFrom(tgt.cell); let nx = myCell; for (const n of nbr[myCell]) if (dg[n] < dg[nx]) nx = n; missileA = Math.atan2(ccy(nx) - me.y, ccx(nx) - me.x); }
      if (aimA == null) aimA = missileA;
    }
    if (aimA == null && wAim) aimA = wAim.a;
    if (aimA == null && shellAim && !(me.shellsLive >= 3 && shellAim.h > 90)) aimA = shellAim.a;
    if (aimA != null) des = { move: 0, turn: clamp(norm(aimA - me.angle) / TR, -1, 1) };

    if (stuckT > 0) { stuckT--; des = { move: -1, turn: 1 }; }
    else if (des.move > 0.5 && Math.hypot(me.x - lastX, me.y - lastY) < 0.2) { if (++stuckC > 20) { stuckT = 25; stuckC = 0; } }
    else stuckC = 0;
    lastX = me.x; lastY = me.y;

    // threats
    NT = 0;
    for (const s of obs.shells) {
      if (NT >= MAXP) break;
      const sp = Math.hypot(s.vx, s.vy);
      if (Math.hypot(s.x - me.x, s.y - me.y) > sp * HZ + R + 40) continue;
      const burst = s.kind === 'burst', rad = burst ? 5 : s.kind === 'pellet' ? 1.5 : SR;
      let x = s.x, y = s.y, vx = s.vx / 2, vy = s.vy / 2; const base = NT * (HZ + 1);
      TXs[base] = x; TYs[base] = y;
      for (let t = 1; t <= HZ; t++) {
        if (!(burst && t > s.ttl)) for (let h = 0; h < 2; h++) {
          const nx = x + vx; if (blk(gS, nx, y)) vx = -vx; else x = nx;
          const ny = y + vy; if (blk(gS, x, ny)) vy = -vy; else y = ny;
        }
        TXs[base + t] = x; TYs[base + t] = y;
      }
      thR[NT] = rad; thFrom[NT] = (s.owner === me.id && s.age < 6) ? 6 - s.age : 1;
      thTo[NT] = burst ? s.ttl + 30 : s.ttl; thBurst[NT] = burst ? s.ttl : -1; NT++;
    }
    const addLin = (x, y, vx, vy, rad, from, to) => {
      if (NT >= MAXP) return;
      const sp = Math.hypot(vx, vy); if (Math.hypot(x - me.x, y - me.y) > sp * HZ + R + 30) return;
      const base = NT * (HZ + 1);
      for (let t = 0; t <= HZ; t++) { TXs[base + t] = x + vx * t; TYs[base + t] = y + vy * t; }
      thR[NT] = rad; thFrom[NT] = from; thTo[NT] = to; thBurst[NT] = -1; NT++;
    };
    for (const r of obs.rockets) addLin(r.x, r.y, r.vx, r.vy, 3, r.owner === me.id ? Math.max(1, 8 - r.age) : 1, 999);
    for (const f of obs.fragments) addLin(f.x, f.y, f.vx, f.vy, 1.5, 1, f.ttl);
    for (const m of obs.missiles) {
      if (m.target === me.id) {
        const d = Math.hypot(me.x - m.x, me.y - m.y) || 1;
        addLin(m.x, m.y, (me.x - m.x) / d * m.speed, (me.y - m.y) / d * m.speed, 6, m.owner === me.id ? Math.max(1, 45 - m.age) : 1, m.ttl);
      } else addLin(m.x, m.y, m.vx, m.vy, 4, 1, Math.min(m.ttl, 30));
    }
    const myMines = obs.mines || [];
    const sim = (mv, tn) => {
      let x = me.x, y = me.y, a = me.angle, first = HZ + 1, minc = 40;
      const sp = mv > 0 ? mv * TSP : mv * TREV;
      for (let t = 1; t <= HZ; t++) {
        a += tn * TR;
        const nx = x + Math.cos(a) * sp; if (!blk(gT, nx, y)) x = nx;
        const ny = y + Math.sin(a) * sp; if (!blk(gT, x, ny)) y = ny;
        for (let i = 0; i < NT; i++) {
          if (t < thFrom[i] || t > thTo[i]) continue;
          let rad = thR[i]; if (thBurst[i] >= 0 && t > thBurst[i]) rad = Math.min(70, 5 + (t - thBurst[i]) * 5);
          const b = i * (HZ + 1) + t, dx = TXs[b] - x, dy = TYs[b] - y;
          const c = Math.sqrt(dx * dx + dy * dy) - R - rad;
          if (c < minc) minc = c;
          if (c < 2) { first = t; break; }
        }
        if (first <= HZ) break;
        if ((t & 3) === 0) {
          if (depth(cellOf(x, y)) < ringAt(tk + t)) { first = t; break; }
          for (const m of myMines) if ((m.armed || m.armsIn <= t) && Math.hypot(m.x - x, m.y - y) < 23) { first = t; break; }
          if (first <= HZ) break;
          for (const s of suspects) if (Math.hypot(s.x - x, s.y - y) < 26) { first = t; break; }
          if (first <= HZ) break;
        }
      }
      return first * 100 + Math.min(minc, 20);
    };
    let act = des;
    const gs = sim(des.move, des.turn);
    let stayScore = null;
    if (gs < (HZ + 1) * 100 + 4) {
      let bs = gs;
      for (const mv of [1, 0, -1]) for (const tn of [-1, 0, 1]) {
        if (el() > 14) break;
        let s = sim(mv, tn); if (mv === 0 && tn === 0) stayScore = s;
        s -= (Math.abs(mv - des.move) + Math.abs(tn - des.turn)) * 0.3;
        if (s > bs) { bs = s; act = { move: mv, turn: tn }; }
      }
    }
    if (stayScore == null) stayScore = (des.move === 0 && Math.abs(des.turn) < 0.01) ? gs : (el() < 15 ? sim(0, 0) : 0);

    // firing at predicted pose
    const na = me.angle + act.turn * TR, sp = act.move > 0 ? act.move * TSP : act.move * TREV;
    let px = me.x, py = me.y;
    { const nx = px + Math.cos(na) * sp; if (!blk(gT, nx, py)) px = nx; const ny = py + Math.sin(na) * sp; if (!blk(gT, px, ny)) py = ny; }
    const ca = Math.cos(na), sa = Math.sin(na), mx = px + ca * (R + SR + 1), my = py + sa * (R + SR + 1);
    const muzzleOk = !blk(gS, mx, my);
    let fire = false, special = false;
    if (near.length && muzzleOk && me.cooldown === 0 && me.shellsLive < 5 && el() < 16) {
      trace(mx, my, na, 3.2, 120);
      const h = evalPath(120, SR, false, px, py, near);
      if (h > 0 && !(me.shellsLive >= 3 && h > 90)) fire = true;
    }
    const w = me.weapon;
    if (w && near.length && el() < 16) {
      if (w === 'laser' && muzzleOk) { trace(mx, my, na, 3.2, 150); if (evalPath(150, 0, true, px, py, near) > 0) special = true; }
      else if (w === 'burst' && muzzleOk) {
        trace(mx, my, na, 2.8, 200); const h = evalPath(200, 5, false, px, py, near);
        if (h > 0 && Math.hypot(TX[h] - px, TY[h] - py) > 100) special = true;
      } else if (w === 'shotgun' && muzzleOk) {
        let hits = 0, bad = false, close = false;
        for (let k = 0; k < 7; k++) {
          const a = na - 0.3 + k * 0.1;
          const qx = px + Math.cos(a) * (R + SR + 1), qy = py + Math.sin(a) * (R + SR + 1);
          if (blk(gS, qx, qy)) continue;
          trace(qx, qy, a, 4.5, 70); const h = evalPath(70, 1.5, false, px, py, near);
          if (h < 0) bad = true; else if (h > 0) { hits++; if (h < 25) close = true; }
        }
        if (!bad && (hits >= 2 || (hits >= 1 && close))) special = true;
      } else if (w === 'rocket') {
        for (const e of ens) {
          const t = e.d / 5, ex = e.x + e.vx * t - px, ey = e.y + e.vy * t - py;
          const along = ex * ca + ey * sa, perp = Math.abs(-ex * sa + ey * ca);
          if (along > 20 && along < 600 && perp < 9) { special = true; break; }
        }
      }
    }
    if (w === 'missile' && missileA != null && Math.abs(norm(missileA - na)) < 0.12 && stayScore >= (HZ + 1) * 100) {
      let clear = true;
      for (let d = 10; d <= 34; d += 6) if (blk(gS, px + ca * d, py + sa * d)) { clear = false; break; }
      if (clear) special = true;
    }
    if (w === 'mine') {
      const close = tgt && dMe[tgt.cell] <= 2;
      if ((close && tk - heldSince > 30) || tk - heldSince > 1200) special = true;
    }
    return { move: act.move, turn: act.turn, fire, special };
  }

  return {
    tick(obs) {
      T0 = Date.now();
      try { return tickImpl(obs); } catch (e) { return { move: 0, turn: 0, fire: false, special: false }; }
    },
  };
}
