// Ricochet Sniper by claude-opus-5-5
// Plans bank-shot ricochets by simulating every shell path. It dodges incoming projectiles with a short-horizon motion search, grabs weapon boxes it can reach first, and only uses a special weapon when a simulated hit is confirmed. Aim scanning is spread across ticks and work is time-capped so each tick stays cheap.
function makeBot(info) {
  const K = info.constants, Z = info.maze, CS = Z.cell, CO = Z.cols, RO = Z.rows, N = CO * RO, WL = Z.walls;
  const TR = K.TANK_R, H = 44, PI = Math.PI;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const norm = a => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const now = () => Date.now();
  const bk = [];
  for (let r = 0; r < RO; r++) for (let c = 0; c < CO; c++) {
    const x0 = c * CS - 20, y0 = r * CS - 20, x1 = (c + 1) * CS + 20, y1 = (r + 1) * CS + 20;
    bk.push(WL.filter(w => w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0));
  }
  function wall(x, y, r) {
    const c = Math.floor(x / CS), rw = Math.floor(y / CS);
    if (c < 0 || rw < 0 || c >= CO || rw >= RO) return true;
    const b = bk[rw * CO + c];
    for (let i = 0; i < b.length; i++) {
      const w = b[i];
      const dx = x < w.x ? w.x - x : x > w.x + w.w ? x - w.x - w.w : 0;
      const dy = y < w.y ? w.y - y : y > w.y + w.h ? y - w.y - w.h : 0;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  const nb = [];
  for (let r = 0; r < RO; r++) for (let c = 0; c < CO; c++) {
    const o = Z.cells[r][c], i = r * CO + c, l = [];
    if (!o.n && r > 0) l.push(i - CO); if (!o.s && r < RO - 1) l.push(i + CO);
    if (!o.w && c > 0) l.push(i - 1); if (!o.e && c < CO - 1) l.push(i + 1);
    nb.push(l);
  }
  const D = new Int16Array(N * N).fill(999);
  for (let s = 0; s < N; s++) {
    const q = [s]; D[s * N + s] = 0;
    for (let h = 0; h < q.length; h++) { const u = q[h]; for (const v of nb[u]) if (D[s * N + v] === 999) { D[s * N + v] = D[s * N + u] + 1; q.push(v); } }
  }
  const cellOf = (x, y) => clamp(Math.floor(y / CS), 0, RO - 1) * CO + clamp(Math.floor(x / CS), 0, CO - 1);
  const ccx = i => (i % CO) * CS + CS / 2, ccy = i => Math.floor(i / CO) * CS + CS / 2;

  function simProj(x, y, vx, vy, r, T, cb) {
    for (let t = 1; t <= T; t++) {
      for (let h = 0; h < 2; h++) {
        x += vx / 2; if (wall(x, y, r)) { x -= vx / 2; vx = -vx; }
        y += vy / 2; if (wall(x, y, r)) { y -= vy / 2; vy = -vy; }
      }
      if (cb(t, x, y)) return t;
    }
    return 0;
  }
  let EN = [];
  function enemyHit(t, x, y, rad) {
    const tt = t < 20 ? t : 20;
    for (let i = 0; i < EN.length; i++) {
      const e = EN[i], dx = x - (e.x + e.vx * tt), dy = y - (e.y + e.vy * tt);
      if (dx * dx + dy * dy < rad * rad) return true;
    }
    return false;
  }
  function shellShot(x, y, a, T) {
    const c = Math.cos(a), s = Math.sin(a), m = TR + K.SHELL_R + 1, mx = x + c * m, my = y + s * m;
    if (wall(mx, my, K.SHELL_R)) return null;
    let res = null;
    simProj(mx, my, c * K.SHELL_SPEED, s * K.SHELL_SPEED, K.SHELL_R, T, (t, px, py) => {
      if (t >= 5) { const dx = px - x, dy = py - y; if (dx * dx + dy * dy < 576) { res = { self: true, t }; return true; } }
      if (enemyHit(t, px, py, 12)) { res = { self: false, t }; return true; }
      return false;
    });
    return res;
  }
  function laserShot(x, y, a) {
    let c = Math.cos(a), s = Math.sin(a), px = x + c * (TR + 1), py = y + s * (TR + 1), b = 0;
    if (wall(px, py, 0.5)) return null;
    for (let d = 0; d < 1200; d += 3) {
      px += c * 3; if (wall(px, py, 0.5)) { px -= c * 3; c = -c; b++; }
      py += s * 3; if (wall(px, py, 0.5)) { py -= s * 3; s = -s; b++; }
      if (b > 4) break;
      for (let i = 0; i < EN.length; i++) { const e = EN[i], dx = px - e.x, dy = py - e.y; if (dx * dx + dy * dy < (TR - 1.5) * (TR - 1.5)) return { self: false }; }
      if (b > 0) { const dx = px - x, dy = py - y; if (dx * dx + dy * dy < (TR + 5) * (TR + 5)) return { self: true }; }
    }
    return null;
  }
  function rocketShot(x, y, a) {
    const c = Math.cos(a), s = Math.sin(a), m = TR + 4, mx = x + c * m, my = y + s * m;
    for (let t = 1; t <= 100; t++) {
      const px = mx + c * 5 * t, py = my + s * 5 * t;
      if (px < 0 || py < 0 || px > Z.width || py > Z.height) break;
      if (enemyHit(t, px, py, 12)) return t;
    }
    return 0;
  }
  function shotgunShot(x, y, a) {
    let hits = 0, self = false;
    for (let i = 0; i < 7; i++) {
      const pa = a - 0.3 + 0.1 * i, c = Math.cos(pa), s = Math.sin(pa), m = TR + 3;
      const mx = x + c * m, my = y + s * m;
      if (wall(mx, my, 2)) continue;
      simProj(mx, my, c * 3.6, s * 3.6, 2, 70, (t, px, py) => {
        if (t >= 6) { const dx = px - x, dy = py - y; if (dx * dx + dy * dy < 400) { self = true; return true; } }
        if (enemyHit(t, px, py, 12)) { hits++; return true; }
        return false;
      });
    }
    return self ? 0 : hits;
  }

  const prev = {};
  const NA = 32, angS = new Float32Array(NA).fill(1e9), angL = new Uint8Array(NA);
  let stuckT = 0, unstick = 0, lx = 0, ly = 0, heldSince = 0, lastW = null;
  const acts = [[1, -1], [1, 0], [1, 1], [0, -1], [0, 0], [0, 1], [-1, -1], [-1, 0], [-1, 1]];

  function run(obs) {
    const t0 = now();
    const me = obs.self;
    if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
    const T = obs.tick, w = me.weapon;
    if (w !== lastW) { heldSince = T; lastW = w; angL.fill(0); }
    EN = obs.enemies.filter(e => e.alive).map(e => {
      const p = prev[e.id]; let vx = 0, vy = 0;
      if (p && !e.frozen) { vx = e.x - p.x; vy = e.y - p.y; if (vx * vx + vy * vy > 9) vx = vy = 0; }
      return { id: e.id, x: e.x, y: e.y, a: e.angle, vx, vy, c: cellOf(e.x, e.y) };
    });
    for (const e of obs.tanks) prev[e.id] = { x: e.x, y: e.y };
    const mc = cellOf(me.x, me.y);
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    // ---------- threats ----------
    let thr = [];
    const addThr = (rad, hard, fill) => {
      const p = new Float32Array(2 * (H + 1)).fill(NaN); fill(p);
      let md = 1e9;
      for (let t = 1; t <= H; t++) { const x = p[2 * t]; if (x === x) { const dx = x - me.x, dy = p[2 * t + 1] - me.y, d = dx * dx + dy * dy; if (d < md) md = d; } }
      if (md < 120 * 120) thr.push({ p, rad, hard, md: hard ? md : md + 1e5 });
    };
    for (const s of obs.shells) {
      if (Math.hypot(s.x - me.x, s.y - me.y) > 3.6 * H + 60) continue;
      const r = s.kind === 'pellet' ? K.PELLET_R : K.SHELL_R;
      const life = Math.min(H, s.ttl != null ? s.ttl : H);
      const own = s.owner === me.id;
      addThr(TR + r, true, p => simProj(s.x, s.y, s.vx, s.vy, r, life, (t, x, y) => {
        if (!(own && s.age + t < K.SELF_GRACE)) { p[2 * t] = x; p[2 * t + 1] = y; } return false;
      }));
    }
    for (const r of obs.rockets) {
      if (r.owner === me.id && r.age < 8) continue;
      addThr(TR + K.ROCKET_R, true, p => { for (let t = 1; t <= H; t++) { p[2 * t] = r.x + r.vx * t; p[2 * t + 1] = r.y + r.vy * t; } });
    }
    for (const m of obs.missiles) {
      if (m.owner === me.id) continue;
      addThr(TR + K.MISSILE_R, true, p => {
        let x = m.x, y = m.y, a = Math.atan2(m.vy, m.vx);
        for (let t = 1; t <= H; t++) {
          if (m.target === me.id) a += clamp(norm(Math.atan2(me.y - y, me.x - x) - a), -0.12, 0.12);
          x += Math.cos(a) * K.MISSILE_SPEED; y += Math.sin(a) * K.MISSILE_SPEED;
          if (wall(x, y, K.MISSILE_R)) break;
          p[2 * t] = x; p[2 * t + 1] = y;
        }
      });
    }
    for (const e of EN) {
      if (dist(e, me) > 240) continue;
      const c = Math.cos(e.a), s = Math.sin(e.a), mx = e.x + c * 14.5, my = e.y + s * 14.5;
      if (wall(mx, my, 2.5)) continue;
      addThr(TR + 2.5, false, p => simProj(mx, my, c * 3.2, s * 3.2, 2.5, H, (t, x, y) => { p[2 * t] = x; p[2 * t + 1] = y; return false; }));
    }
    if (thr.length > 10) { thr.sort((a, b) => a.md - b.md); thr = thr.slice(0, 10); }
    const mines = obs.mines.filter(m => Math.hypot(m.x - me.x, m.y - me.y) < 150);

    // ---------- aim search (spread across ticks) ----------
    for (let i = T % 4; i < NA; i += 4) {
      const a = -PI + i * 2 * PI / NA;
      angS[i] = 1e9; angL[i] = 0;
      if (w === 'laser') { const r = laserShot(me.x, me.y, a); if (r && !r.self) angL[i] = 1; }
      if (me.shellsLive < 5) { const r = shellShot(me.x, me.y, a, 120); if (r && !r.self) angS[i] = r.t; }
    }
    let aim = null, best = 1e9;
    for (let i = 0; i < NA; i++) {
      const a = -PI + i * 2 * PI / NA, tt = Math.abs(norm(a - me.angle)) / K.TURN_RATE * 1.3;
      if (angL[i] && w === 'laser' && tt - 40 < best) { best = tt - 40; aim = a; }
      if (me.shellsLive < 5 && angS[i] + tt < best) { best = angS[i] + tt; aim = a; }
    }
    const near = EN.slice().sort((a, b) => dist(a, me) - dist(b, me)).slice(0, 3);
    for (const e of near) {
      const d = dist(e, me);
      if (d > 500) continue;
      const a = Math.atan2(e.y - me.y, e.x - me.x), tt = Math.abs(norm(a - me.angle)) / K.TURN_RATE * 1.3;
      if (me.shellsLive < 5) { const r = shellShot(me.x, me.y, a, 120); if (r && !r.self && r.t + tt < best) { best = r.t + tt; aim = a; } }
      if (w === 'laser' && tt - 40 < best) { const r = laserShot(me.x, me.y, a); if (r && !r.self) { best = tt - 40; aim = a; } }
      if (w === 'rocket' && d < 400) {
        const lt = Math.min(d / 5, 20), ra = Math.atan2(e.y + e.vy * lt - me.y, e.x + e.vx * lt - me.x);
        const rt = Math.abs(norm(ra - me.angle)) / K.TURN_RATE * 1.3, r = rocketShot(me.x, me.y, ra);
        if (r && rt + r - 40 < best) { best = rt + r - 40; aim = ra; }
      }
      if (w === 'shotgun' && d < 120 && tt - 30 < best && shotgunShot(me.x, me.y, a) > 0) { best = tt - 30; aim = a; }
    }
    if (best > 130) aim = null;

    // ---------- preferred action ----------
    const steer = (gx, gy) => {
      const da = norm(Math.atan2(gy - me.y, gx - me.x) - me.angle), ad = Math.abs(da);
      return [ad < 0.4 ? 1 : ad < 1.0 ? 0.4 : 0, clamp(da / K.TURN_RATE, -1, 1)];
    };
    const toCell = g => {
      if (mc === g) return steer(ccx(g), ccy(g));
      let bn = -1;
      for (const n of nb[mc]) if (D[n * N + g] < D[mc * N + g]) { bn = n; break; }
      if (bn < 0) return [0, 0];
      return steer(ccx(bn), ccy(bn));
    };
    let pref = null, goalPk = null, gpd = 99;
    if (!w) for (const pk of obs.pickups) {
      const pc = cellOf(pk.x, pk.y), md = D[mc * N + pc];
      let ed = 999; for (const e of EN) ed = Math.min(ed, D[e.c * N + pc]);
      if ((md <= ed || md <= 1) && md < gpd && md < 20) { gpd = md; goalPk = pk; }
    }
    if (aim !== null && !(goalPk && gpd <= 2)) {
      pref = [0, clamp(norm(aim - me.angle) / K.TURN_RATE, -1, 1)];
    } else if (goalPk) {
      const pc = cellOf(goalPk.x, goalPk.y);
      pref = pc === mc ? steer(goalPk.x, goalPk.y) : toCell(pc);
    } else if (EN.length) {
      let ne = null, nd = 1e9;
      for (const e of EN) { const d = D[mc * N + e.c] * 64 + dist(e, me) * 0.1; if (d < nd) { nd = d; ne = e; } }
      if (D[mc * N + ne.c] > 2) pref = toCell(ne.c);
      else pref = [0, clamp(norm(Math.atan2(ne.y - me.y, ne.x - me.x) - me.angle) / K.TURN_RATE, -1, 1)];
    } else pref = [0, 0];
    if (unstick > 0) { unstick--; pref = [-1, 1]; }
    else if (pref[0] > 0.5) {
      if (Math.hypot(me.x - lx, me.y - ly) < 0.3) { if (++stuckT > 20) { unstick = 25; stuckT = 0; } } else stuckT = 0;
    } else stuckT = 0;
    lx = me.x; ly = me.y;

    // ---------- dodge evaluation ----------
    function evalSeq(a1, a2) {
      let x = me.x, y = me.y, a = me.angle, hard = 0, soft = 0, clr = 999;
      for (let t = 1; t <= H; t++) {
        const ac = t <= 10 ? a1 : a2;
        a += ac[1] * K.TURN_RATE;
        const sp = ac[0] > 0 ? ac[0] * K.TANK_SPEED : ac[0] * K.TANK_REVERSE;
        if (sp !== 0) {
          const nx = x + Math.cos(a) * sp; if (!wall(nx, y, TR - 0.5)) x = nx;
          const ny = y + Math.sin(a) * sp; if (!wall(x, ny, TR - 0.5)) y = ny;
        }
        for (let k = 0; k < thr.length; k++) {
          const th = thr[k], px = th.p[2 * t]; if (px !== px) continue;
          const dx = px - x, dy = th.p[2 * t + 1] - y, d2 = dx * dx + dy * dy, rr = th.rad + 2.5;
          if (d2 < rr * rr) { if (th.hard) { if (!hard) hard = t; } else if (!soft) soft = t; }
          else if (th.hard && d2 < 3600) clr = Math.min(clr, (Math.sqrt(d2) - th.rad) + t * 0.3);
        }
        for (const m of mines) {
          if (m.armed || m.armsIn <= t) { const dx = m.x - x, dy = m.y - y; if (dx * dx + dy * dy < 34 * 34 && !hard) hard = t; }
        }
        if (hard) break;
      }
      return { hard, soft, clr };
    }
    let act = pref;
    if (thr.length || mines.length) {
      const pr = evalSeq(pref, pref);
      if (pr.hard || pr.soft || pr.clr < 10) {
        const score = (r, a1) => (r.hard ? (H + 1 - r.hard) * 1000 : 0) + (r.soft ? (H + 1 - r.soft) * 30 : 0) - Math.min(r.clr, 40) * 0.5 + (Math.abs(a1[0] - pref[0]) + Math.abs(a1[1] - pref[1])) * 4;
        let bs = score(pr, pref);
        const firsts = acts.concat([pref]);
        outer: for (const a1 of firsts) {
          for (const a2 of [a1, pref, [1, 0], [-1, 0]]) {
            if (now() - t0 > 9) break outer;
            const r = evalSeq(a1, a2), s = score(r, a1);
            if (s < bs) { bs = s; act = a1; }
          }
        }
      }
    }

    // ---------- post pose, firing ----------
    const move = act[0], turn = act[1];
    const pa = norm(me.angle + turn * K.TURN_RATE), sp = move > 0 ? move * K.TANK_SPEED : move * K.TANK_REVERSE;
    let px = me.x, py = me.y;
    { const nx = px + Math.cos(pa) * sp; if (!wall(nx, py, TR - 0.5)) px = nx; const ny = py + Math.sin(pa) * sp; if (!wall(px, ny, TR - 0.5)) py = ny; }
    let fire = false, special = false;
    if (me.cooldown <= 0 && me.shellsLive < 5 && now() - t0 < 14) {
      const r = shellShot(px, py, pa, 120);
      if (r && !r.self && (r.t <= 60 || (r.t <= 120 && me.shellsLive < 3))) fire = true;
    }
    if (now() - t0 < 15) {
      if (w === 'laser') { const r = laserShot(px, py, pa); if (r && !r.self) special = true; }
      else if (w === 'rocket') { if (rocketShot(px, py, pa)) special = true; }
      else if (w === 'shotgun') { if (EN.some(e => dist(e, me) < 140)) { const h = shotgunShot(px, py, pa); if (h >= 2 || (h >= 1 && EN.some(e => dist(e, me) < 70))) special = true; } }
      else if (w === 'missile') {
        let nd = 999; for (const e of EN) nd = Math.min(nd, D[mc * N + e.c]);
        const quiet = !thr.some(t => t.hard) && !obs.shells.some(s => Math.hypot(s.x - me.x, s.y - me.y) < 220);
        if (nd <= 7 && quiet && !wall(px + Math.cos(pa) * 30, py + Math.sin(pa) * 30, 5)) special = true;
      } else if (w === 'mine') {
        let ce = 1e9; for (const e of EN) ce = Math.min(ce, dist(e, me));
        if ((ce < 150 && move > 0.3) || (T - heldSince > 1500 && nb[mc].length === 2 && ce > 100)) special = true;
      }
    }
    return { move, turn, fire, special };
  }
  return {
    tick(obs) {
      try { return run(obs); } catch (e) { return { move: 0, turn: 0, fire: false, special: false }; }
    },
  };
}
