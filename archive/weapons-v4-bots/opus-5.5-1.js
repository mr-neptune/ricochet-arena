// Ricochet Sniper by claude-opus-5-5
// A careful mid-range duelist. It plans bank shots with cheap ricochet ray-casting and dodges every predicted projectile, mine and enemy aim line with a short lookahead. It picks up weapon boxes only when it can reach them first, and fires each special only when its simulated path hits an enemy without coming back at itself.
function makeBot(info) {
  const K = info.constants, MZ = info.maze, W = MZ.width, H = MZ.height, CS = MZ.cell, COLS = MZ.cols, ROWS = MZ.rows, cells = MZ.cells;
  const PI = Math.PI, TAU = 2 * PI;
  const norm = a => { while (a > PI) a -= TAU; while (a <= -PI) a += TAU; return a; };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const CL = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * CS - 16, y0 = r * CS - 16, x1 = (c + 1) * CS + 16, y1 = (r + 1) * CS + 16, l = [];
    for (const w of MZ.walls) if (w.x <= x1 && w.x + w.w >= x0 && w.y <= y1 && w.y + w.h >= y0) l.push([w.x, w.y, w.x + w.w, w.y + w.h]);
    CL.push(l);
  }
  const cellOf = (x, y) => clamp(Math.floor(y / CS), 0, ROWS - 1) * COLS + clamp(Math.floor(x / CS), 0, COLS - 1);
  function hit(r, x, y) {
    if (x < 0 || y < 0 || x >= W || y >= H) return 1;
    const l = CL[cellOf(x, y)], r2 = r * r;
    for (let i = 0; i < l.length; i++) {
      const w = l[i];
      const dx = x < w[0] ? w[0] - x : x > w[2] ? x - w[2] : 0, dy = y < w[1] ? w[1] - y : y > w[3] ? y - w[3] : 0;
      if (dx * dx + dy * dy < r2) return 1;
    }
    return 0;
  }
  const NB = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const w = cells[r][c], i = r * COLS + c, l = [];
    if (!w.n && r > 0) l.push(i - COLS); if (!w.s && r < ROWS - 1) l.push(i + COLS);
    if (!w.w && c > 0) l.push(i - 1); if (!w.e && c < COLS - 1) l.push(i + 1);
    NB.push(l);
  }
  function bfs(sc) {
    const d = new Int16Array(COLS * ROWS).fill(-1), par = new Int16Array(COLS * ROWS).fill(-1);
    const q = [sc]; d[sc] = 0;
    for (let i = 0; i < q.length; i++) { const c = q[i]; for (const n of NB[c]) if (d[n] < 0) { d[n] = d[c] + 1; par[n] = c; q.push(n); } }
    return { d, par };
  }
  const cCx = c => (c % COLS) * CS + CS / 2, cCy = c => Math.floor(c / COLS) * CS + CS / 2;

  // mode 0 bounce, 1 straight, 2 laser, 3 explode on wall
  function predict(x, y, vx, vy, r, mode, life, halfMax, b0) {
    const xs = [x], ys = [y]; let n = 0, b = b0 || 0, fb = (b0 > 0) ? 0 : 1e9;
    const hl = life * 2;
    for (let h = 1; h <= halfMax && h <= hl; h++) {
      if (mode === 1) { x += vx / 2; y += vy / 2; if (x < -20 || x > W + 20 || y < -20 || y > H + 20) break; }
      else if (mode === 3) { x += vx / 2; y += vy / 2; if (hit(r, x, y)) break; }
      else {
        let bo = 0; const hx = vx / 2, hy = vy / 2;
        x += hx; if (hit(r, x, y)) { x -= hx; vx = -vx; bo = 1; }
        y += hy; if (hit(r, x, y)) { y -= hy; vy = -vy; bo = 1; }
        if (bo && mode === 2) { if (b >= 3) break; b++; if (fb > h) fb = h; }
      }
      xs.push(x); ys.push(y); n = h;
    }
    return { xs, ys, n, r, fb, st: 0 };
  }
  const SPEC = {
    shell: { r: K.SHELL_R, s: K.SHELL_SPEED, mode: 0, life: 75, grace: 12 },
    laser: { r: 1.5, s: 8, mode: 2, life: 90, grace: -1 },
    pellet: { r: 1.5, s: 4.5, mode: 0, life: 60, grace: 12 },
    burst: { r: K.BURST_R, s: K.BURST_SPEED, mode: 0, life: 110, grace: 12 },
  };
  function shotPath(kind, x, y, a) {
    const sp = SPEC[kind], m = K.TANK_R + sp.r + 1;
    let sx = x + Math.cos(a) * m, sy = y + Math.sin(a) * m;
    if (hit(sp.r, sx, sy)) { sx = x; sy = y; }
    const p = predict(sx, sy, Math.cos(a) * sp.s, Math.sin(a) * sp.s, sp.r, sp.mode, sp.life, sp.life * 2, 0);
    p.grace = sp.grace < 0 ? p.fb : sp.grace;
    return p;
  }
  let ens = [], cand = [], me = null;
  function evalShot(p, mx, my) {
    const sr = (K.TANK_R + p.r + 4) ** 2, er = (K.TANK_R + p.r - 0.5) ** 2;
    for (let h = 1; h <= p.n; h++) {
      const x = p.xs[h], y = p.ys[h], t = h / 2;
      if (h > p.grace) { const dx = x - mx, dy = y - my; if (dx * dx + dy * dy < sr) return null; }
      for (let i = 0; i < cand.length; i++) {
        const e = cand[i], tt = t < 20 ? t : 20, dx = x - (e.x + e.vx * tt), dy = y - (e.y + e.vy * tt);
        if (dx * dx + dy * dy < er) return { t, e, x, y };
      }
    }
    return null;
  }
  function aimSearch(kind) {
    let best = null; const N = kind === 'laser' ? 36 : 28;
    for (let i = 0; i < N; i++) {
      const a = norm(me.angle + i * TAU / N), res = evalShot(shotPath(kind, me.x, me.y, a), me.x, me.y);
      if (!res) continue;
      let sc = res.t + Math.abs(norm(a - me.angle)) / K.TURN_RATE;
      if (res.e.frozen) sc *= 0.6;
      if (!best || sc < best.sc) best = { a, sc };
    }
    return best;
  }

  const prev = {}, prevW = {}, eMines = [];
  let aimCache = null, aimTick = -99, holdTimer = 0, stuckT = 0, unstick = 0, unTurn = 1, lastX = 0, lastY = 0;
  const T = 30, SW = 8;

  return {
    tick(obs) {
      const t0 = Date.now();
      me = obs.self; const tick = obs.tick;
      ens = [];
      for (const t of obs.tanks) {
        if (t.id === me.id) continue;
        if (prevW[t.id] === 'mine' && t.weapon === null && t.alive) eMines.push({ x: t.x, y: t.y, t: tick });
        prevW[t.id] = t.weapon;
        if (!t.alive) continue;
        const p = prev[t.id]; let vx = 0, vy = 0;
        if (p && !t.frozen) { vx = t.x - p.x; vy = t.y - p.y; const m = Math.hypot(vx, vy); if (m > 1.6) { vx *= 1.6 / m; vy *= 1.6 / m; } }
        prev[t.id] = { x: t.x, y: t.y };
        ens.push({ id: t.id, x: t.x, y: t.y, vx, vy, frozen: t.frozen, angle: t.angle, weapon: t.weapon });
      }
      cand = ens.filter(e => Math.hypot(e.x - me.x, e.y - me.y) < 420);
      while (eMines.length && tick - eMines[0].t > 1500) eMines.shift();
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };

      // threats
      const real = [], virt = [], bursts = [], R2 = 70 * 70;
      const near = p => { for (let h = 0; h <= p.n; h += 2) { const dx = p.xs[h] - me.x, dy = p.ys[h] - me.y; if (dx * dx + dy * dy < R2) return true; } return false; };
      const add = (p, st) => { p.st = st; if (near(p)) real.push(p); };
      const dm = (x, y) => Math.hypot(x - me.x, y - me.y);
      for (const s of obs.shells) {
        const sp = s.kind === 'pellet' ? SPEC.pellet : s.kind === 'burst' ? SPEC.burst : SPEC.shell;
        const d = dm(s.x, s.y);
        if (s.kind === 'burst' && s.ttl <= T && d < 330) {
          const p = predict(s.x, s.y, s.vx, s.vy, sp.r, 0, s.ttl, 2 * T, 0);
          bursts.push({ t: s.ttl, x: p.xs[p.n], y: p.ys[p.n] }); add(p, 0); continue;
        }
        if (d > Math.hypot(s.vx, s.vy) * T + 40) continue;
        add(predict(s.x, s.y, s.vx, s.vy, sp.r, 0, s.ttl, 2 * T, 0), (s.owner === me.id && s.age < 6) ? 2 * (6 - s.age) : 0);
      }
      for (const l of obs.lasers) {
        if (dm(l.x, l.y) > 8 * T + 40) continue;
        const p = predict(l.x, l.y, l.vx, l.vy, 1.5, 2, l.ttl, 2 * T, l.bounces);
        add(p, (l.owner === me.id && l.bounces === 0) ? p.fb : 0);
      }
      for (const r of obs.rockets) if (dm(r.x, r.y) < 5 * T + 40) add(predict(r.x, r.y, r.vx, r.vy, 3, 1, 400, 2 * T, 0), (r.owner === me.id && r.age < 8) ? 2 * (8 - r.age) : 0);
      for (const f of obs.fragments) if (dm(f.x, f.y) < 6 * T + 30) add(predict(f.x, f.y, f.vx, f.vy, 1.5, 1, f.ttl, 2 * T, 0), 0);
      for (const m of obs.missiles) if (dm(m.x, m.y) < 2.4 * T + 40) add(predict(m.x, m.y, m.vx, m.vy, 4, 3, m.ttl, 2 * T, 0), (m.owner === me.id && m.age < 45) ? 2 * (45 - m.age) : 0);
      for (const e of cand) {
        if (e.frozen || dm(e.x, e.y) > 280) continue;
        const kind = e.weapon === 'laser' ? 'laser' : 'shell', sp = SPEC[kind], m = K.TANK_R + sp.r + 1, a = e.angle;
        const p = e.weapon === 'rocket'
          ? predict(e.x + Math.cos(a) * 15, e.y + Math.sin(a) * 15, Math.cos(a) * 5, Math.sin(a) * 5, 3, 1, T, 2 * T, 0)
          : predict(e.x + Math.cos(a) * m, e.y + Math.sin(a) * m, Math.cos(a) * sp.s, Math.sin(a) * sp.s, sp.r, sp.mode, T, 2 * T, 0);
        if (near(p)) virt.push(p);
      }
      const mines = [];
      for (const m of eMines) if (dm(m.x, m.y) < 100) mines.push(m);
      for (const m of obs.mines) if (dm(m.x, m.y) < 100) mines.push(m);

      const wallsOK = !hit(K.TANK_R, me.x, me.y);
      function simPlan(t1, m1, t2, m2) {
        let x = me.x, y = me.y, a = me.angle, death = T + 1, v = 0;
        const vh = virt.length ? new Uint8Array(virt.length) : null;
        for (let t = 1; t <= T; t++) {
          const tu = t <= SW ? t1 : t2, mv = t <= SW ? m1 : m2;
          a += tu * K.TURN_RATE;
          const sp = mv >= 0 ? mv * K.TANK_SPEED : mv * K.TANK_REVERSE;
          if (sp !== 0) {
            const nx = x + Math.cos(a) * sp; if (!wallsOK || !hit(K.TANK_R, nx, y)) x = nx;
            const ny = y + Math.sin(a) * sp; if (!wallsOK || !hit(K.TANK_R, x, ny)) y = ny;
          }
          for (const p of real) {
            const rr = (K.TANK_R + p.r + 2.5) ** 2;
            for (let h = 2 * t - 1; h <= 2 * t; h++) {
              if (h < p.st || h > p.n) continue;
              const dx = p.xs[h] - x, dy = p.ys[h] - y;
              if (dx * dx + dy * dy < rr) { death = t; break; }
            }
            if (death <= T) break;
          }
          if (death <= T) break;
          for (let i = 0; i < virt.length; i++) {
            if (vh[i]) continue; const p = virt[i], h = 2 * t;
            if (h > p.n) continue;
            const dx = p.xs[h] - x, dy = p.ys[h] - y;
            if (dx * dx + dy * dy < (K.TANK_R + p.r + 4) ** 2) { vh[i] = 1; v += 40 + (T - t); }
          }
          for (const b of bursts) if (b.t === t) {
            const d = Math.hypot(b.x - x, b.y - y);
            if (d < 45) { death = t; break; } else if (d < 220) v += (220 - d) * 1.5;
          }
          if (death <= T) break;
          for (const m of mines) { const d = Math.hypot(m.x - x, m.y - y); if (d < 36) v += (36 - d) * 8; }
        }
        return { death, v };
      }

      // navigation
      const mc = cellOf(me.x, me.y), B = bfs(mc);
      const nextCell = g => { let c = g; while (B.par[c] !== mc && B.par[c] >= 0) c = B.par[c]; return c; };
      function steer(tx, ty) {
        const a = Math.atan2(ty - me.y, tx - me.x), d = norm(a - me.angle), ad = Math.abs(d);
        return { turn: clamp(d / K.TURN_RATE, -1, 1), move: ad < 0.5 ? 1 : ad < 1.2 ? 0.35 : 0 };
      }
      function navTo(gc, gx, gy) {
        if (gc === mc || B.d[gc] < 0) return steer(gx, gy);
        const nc = nextCell(gc), cx = cCx(mc), cy = cCy(mc), nx = cCx(nc), ny = cCy(nc);
        if (Math.abs(ny - cy) < 1) { if (Math.abs(me.y - cy) > 8) return steer(me.x + Math.sign(nx - cx) * 18, cy); }
        else { if (Math.abs(me.x - cx) > 8) return steer(cx, me.y + Math.sign(ny - cy) * 18); }
        return steer(nx, ny);
      }
      let desired = null, goalCell = -1;
      let tgt = null, tgtD = 1e9;
      for (const e of ens) {
        let d = B.d[cellOf(e.x, e.y)]; if (d < 0) d = 50;
        const sd = d - (e.frozen ? 2 : 0);
        if (sd < tgtD) { tgtD = sd; tgt = e; tgt.pd = d; }
      }
      if (!me.weapon && obs.pickups.length) {
        let best = null, bd = 1e9;
        for (const pk of obs.pickups) {
          const pc = cellOf(pk.x, pk.y), md = B.d[pc];
          if (md < 0 || md > 14 || md >= bd) continue;
          if (eMines.some(m => Math.hypot(m.x - pk.x, m.y - pk.y) < 40)) continue;
          const PB = bfs(pc); let emin = 1e9;
          for (const e of ens) { const d = PB.d[cellOf(e.x, e.y)]; if (d >= 0 && d < emin) emin = d; }
          if (md <= emin + 1) { bd = md; best = pk; }
        }
        if (best) { goalCell = cellOf(best.x, best.y); desired = navTo(goalCell, best.x, best.y); }
      }
      const w = me.weapon;
      let aim = null;
      if (w === 'rocket' && tgt) {
        let be = null, bd = 1e9;
        for (const e of ens) { const d = dm(e.x, e.y); if (d < bd) { bd = d; be = e; } }
        if (be && bd < 600) { const tt = bd / 5; aim = { a: Math.atan2(be.y + be.vy * tt - me.y, be.x + be.vx * tt - me.x), sc: 0 }; }
      } else if (tick - aimTick >= 3) {
        aimTick = tick;
        aim = null;
        if (cand.length && Date.now() - t0 < 5) {
          aim = aimSearch(w === 'laser' ? 'laser' : 'shell');
          if (!aim && w === 'laser') aim = aimSearch('shell');
        }
        aimCache = aim;
      } else aim = aimCache;
      if (aim && aim.sc > 150) aim = null;
      const canShoot = (me.cooldown <= 2 && me.shellsLive < 5) || (w && w !== 'mine' && w !== 'missile');
      if (!desired) {
        if (aim && canShoot) {
          desired = { turn: clamp(norm(aim.a - me.angle) / K.TURN_RATE, -1, 1), move: 0 };
          holdTimer = Math.max(0, holdTimer - 2);
        } else if (tgt) {
          holdTimer++;
          const tc = cellOf(tgt.x, tgt.y);
          if (tgt.pd > 3 || holdTimer > 150 || tgt.frozen) {
            if (tc === mc || B.d[tc] === 1) { desired = steer(tgt.x, tgt.y); desired.move = 0; }
            else desired = navTo(tc, tgt.x, tgt.y);
            if (tgt.pd <= 2) holdTimer = 0;
          } else desired = { turn: steer(tgt.x, tgt.y).turn, move: 0 };
        } else desired = { turn: 0, move: 0 };
      }
      if (unstick > 0) { unstick--; desired = { turn: unTurn, move: -1 }; }
      else {
        if (desired.move > 0.5 && Math.hypot(me.x - lastX, me.y - lastY) < 0.3) stuckT++; else stuckT = 0;
        if (stuckT > 40) { stuckT = 0; unstick = 25; unTurn = Math.random() < 0.5 ? -1 : 1; }
      }
      lastX = me.x; lastY = me.y;

      let act = { turn: desired.turn, move: desired.move };
      const threat = real.length || virt.length || bursts.length || mines.length;
      let stay = { death: T + 1, v: 0 };
      if (threat) {
        let best = null, bs = -1e18;
        const tryP = (t1, m1, t2, m2) => {
          const r = simPlan(t1, m1, t2, m2);
          const dev = 4 * (Math.abs(t1 - desired.turn) + Math.abs(m1 - desired.move)) + 2 * (Math.abs(t2 - desired.turn) + Math.abs(m2 - desired.move));
          const s = r.death * 1000 - r.v - dev;
          if (s > bs) { bs = s; best = { turn: t1, move: m1 }; }
          return r;
        };
        tryP(desired.turn, desired.move, desired.turn, desired.move);
        stay = tryP(0, 0, 0, 0);
        const opts = [-1, 0, 1];
        outer: for (const m1 of opts) for (const t1 of opts) {
          if (Date.now() - t0 > 12) break outer;
          tryP(t1, m1, t1, m1); tryP(t1, m1, 0, m1); tryP(t1, m1, -t1, m1); tryP(t1, m1, 0, -m1);
        }
        act = best;
      }

      const na = norm(me.angle + act.turn * K.TURN_RATE);
      const spd = act.move >= 0 ? act.move * K.TANK_SPEED : act.move * K.TANK_REVERSE;
      const px = me.x + Math.cos(na) * spd, py = me.y + Math.sin(na) * spd;
      let fire = false, special = false;
      if (me.cooldown === 0 && me.shellsLive < 5 && cand.length) {
        const res = evalShot(shotPath('shell', px, py, na), px, py);
        if (res && res.t <= 75) fire = true;
      }
      if (w && ens.length) {
        if (w === 'laser') { if (cand.length && evalShot(shotPath('laser', px, py, na), px, py)) special = true; }
        else if (w === 'rocket') {
          const c = Math.cos(na), s = Math.sin(na);
          for (const e of ens) {
            const dx0 = e.x - px, dy0 = e.y - py, along0 = dx0 * c + dy0 * s;
            if (along0 < 20 || along0 > 650) continue;
            const tt = along0 / 5, dx = e.x + e.vx * tt - px, dy = e.y + e.vy * tt - py, along = dx * c + dy * s, perp = Math.abs(-dx * s + dy * c);
            if (along > 20 && perp < 9) { special = true; break; }
          }
        } else if (w === 'shotgun' && cand.length) {
          let hits = 0, bad = false;
          for (let i = 0; i < 7 && !bad; i++) {
            const p = shotPath('pellet', px, py, na - 0.3 + i * 0.1), res = evalShot(p, px, py);
            if (res === null) { for (let h = 13; h <= Math.min(p.n, 120); h++) if (Math.hypot(p.xs[h] - px, p.ys[h] - py) < 18) { bad = true; break; } }
            else if (res.t <= 60) hits++;
          }
          if (hits >= 1 && !bad) special = true;
        } else if (w === 'burst' && cand.length) {
          const res = evalShot(shotPath('burst', px, py, na), px, py);
          if (res && res.t <= 110 && Math.hypot(res.x - px, res.y - py) > 150) special = true;
        } else if (w === 'missile') {
          if (tgt && tgt.pd <= 4 && stay.death > T && stay.v < 1 && !virt.length) {
            const fx = me.x + Math.cos(me.angle) * 24, fy = me.y + Math.sin(me.angle) * 24;
            if (!hit(K.MISSILE_R, fx, fy)) { special = true; act = { turn: 0, move: 0 }; fire = false; }
          }
        } else if (w === 'mine') {
          if (tgt && tgt.pd >= 1 && tgt.pd <= 3 && goalCell < 0) special = true;
        }
      }
      return { move: act.move, turn: act.turn, fire, special };
    },
  };
}
