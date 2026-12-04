// Bloodhound by claude-opus-5-5
// An aggressive hunter that follows maze paths (avoiding mined cells) to the nearest enemy, with priority on frozen enemies. It grabs boxes it can reach before any unarmed rival. It stops to fire bank shots it has simulated to hit, and dodges with a short motion search when a projectile threatens. It uses specials offensively: wall-piercing rockets aimed straight at enemies, confirmed laser bounces, close-range shotgun blasts checked against self-hits, mines dropped in corridors near prey, and GPS missiles only when its surroundings are quiet.
function makeBot(info) {
  const K = info.constants, MZ = info.maze, CS = MZ.cell, NC = MZ.cols, NR = MZ.rows, AW = MZ.width, AH = MZ.height;
  const TR = K.TANK_R, TS = K.TANK_SPEED, TRV = K.TANK_REVERSE, TURN = K.TURN_RATE, SR = K.SHELL_R, SS = K.SHELL_SPEED;
  const PI = Math.PI, cells = MZ.cells, N = NC * NR, H = 40;
  const IDLE = { move: 0, turn: 0, fire: false, special: false };
  const grid = [];
  for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
    const x0 = c * CS - 16, y0 = r * CS - 16, x1 = (c + 1) * CS + 16, y1 = (r + 1) * CS + 16, l = [];
    for (const w of MZ.walls) if (w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0) l.push(w);
    grid.push(l);
  }
  function hitW(x, y, r) {
    if (x < 0 || y < 0 || x >= AW || y >= AH) return true;
    let c = (x / CS) | 0, rr = (y / CS) | 0; if (c >= NC) c = NC - 1; if (rr >= NR) rr = NR - 1;
    const l = grid[rr * NC + c];
    for (let i = 0; i < l.length; i++) {
      const w = l[i];
      let dx = w.x - x; if (dx < 0) { dx = x - w.x - w.w; if (dx < 0) dx = 0; }
      let dy = w.y - y; if (dy < 0) { dy = y - w.y - w.h; if (dy < 0) dy = 0; }
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  const nb = [];
  for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
    const o = cells[r][c], l = [];
    if (!o.n && r > 0) l.push((r - 1) * NC + c);
    if (!o.s && r < NR - 1) l.push((r + 1) * NC + c);
    if (!o.w && c > 0) l.push(r * NC + c - 1);
    if (!o.e && c < NC - 1) l.push(r * NC + c + 1);
    nb.push(l);
  }
  const wrap = a => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const clamp = v => v > 1 ? 1 : v < -1 ? -1 : v;
  function cellOf(x, y) {
    let c = Math.floor(x / CS), r = Math.floor(y / CS);
    if (c < 0) c = 0; if (c >= NC) c = NC - 1; if (r < 0) r = 0; if (r >= NR) r = NR - 1;
    return r * NC + c;
  }
  const cx = i => (i % NC + 0.5) * CS, cy = i => (Math.floor(i / NC) + 0.5) * CS;
  function clear(x0, y0, x1, y1, r) {
    const dx = x1 - x0, dy = y1 - y0, n = Math.ceil(Math.hypot(dx, dy) / 4);
    for (let i = 1; i <= n; i++) { const t = i / n; if (hitW(x0 + dx * t, y0 + dy * t, r)) return false; }
    return true;
  }
  function bfs(src, blocked) {
    const d = new Int16Array(N).fill(-1); const q = [src]; d[src] = 0;
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of nb[u]) if (d[v] < 0 && !(blocked && blocked[v])) { d[v] = d[u] + 1; q.push(v); }
    }
    return d;
  }
  // returns t>0 enemy hit, -1 self hit / blocked, 0 nothing
  function simProj(x0, y0, ang, spd, rad, maxT, sx, sy, ens) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    let x = x0 + ca * (TR + rad + 1), y = y0 + sa * (TR + rad + 1), vx = ca * spd, vy = sa * spd;
    if (hitW(x, y, rad)) return -1;
    const hr = (TR + rad - 1) * (TR + rad - 1), sr = (TR + rad + 3) * (TR + rad + 3);
    for (let t = 1; t <= maxT; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx / 2; if (hitW(nx, y, rad)) vx = -vx; else x = nx;
        const ny = y + vy / 2; if (hitW(x, ny, rad)) vy = -vy; else y = ny;
      }
      if (t >= 6) { const dx = x - sx, dy = y - sy; if (dx * dx + dy * dy < sr) return -1; }
      if (ens) for (let i = 0; i < ens.length; i++) {
        const e = ens[i], k = t < 30 ? t : 30;
        const dx = x - e.x - e.vx * k, dy = y - e.y - e.vy * k;
        if (dx * dx + dy * dy < hr) return t;
      }
    }
    return 0;
  }
  function simLaser(x0, y0, ang, sx, sy, ens) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    let x = x0 + ca * (TR + 1), y = y0 + sa * (TR + 1), vx = ca * 2, vy = sa * 2, b = 0;
    const hr = (TR - 1) * (TR - 1), sr = (TR + 2) * (TR + 2);
    for (let d = 0; d < 1200 && b <= 4; d += 2) {
      const nx = x + vx; if (hitW(nx, y, 0.5)) { vx = -vx; b++; } else x = nx;
      const ny = y + vy; if (hitW(x, ny, 0.5)) { vy = -vy; b++; } else y = ny;
      if (b > 4) break;
      for (const e of ens) { const dx = x - e.x, dy = y - e.y; if (dx * dx + dy * dy < hr) return 1; }
      if (b > 0) { const dx = x - sx, dy = y - sy; if (dx * dx + dy * dy < sr) return -1; }
    }
    return 0;
  }
  function buildThreats(obs, me) {
    const list = [];
    for (const s of obs.shells) {
      const d = Math.hypot(s.x - me.x, s.y - me.y), sp = Math.hypot(s.vx, s.vy);
      if (d > sp * H + 30) continue;
      list.push({ d, s, k: 0 });
    }
    for (const r of obs.rockets) {
      const d = Math.hypot(r.x - me.x, r.y - me.y);
      if (d > 5 * H + 30) continue;
      list.push({ d, s: r, k: 1 });
    }
    for (const m of obs.missiles) {
      if (m.owner === me.id) continue;
      const d = Math.hypot(m.x - me.x, m.y - me.y);
      if (d > 2.4 * H + 40) continue;
      list.push({ d, s: m, k: 2 });
    }
    list.sort((a, b) => a.d - b.d);
    const th = [];
    for (let i = 0; i < list.length && i < 22; i++) {
      const { s, k } = list[i];
      const xs = new Float32Array(H + 1), ys = new Float32Array(H + 1);
      let x = s.x, y = s.y, vx = s.vx, vy = s.vy, r, g = 0;
      if (k === 0) {
        r = s.kind === 'pellet' ? K.PELLET_R : SR;
        const life = s.ttl == null ? 9999 : s.ttl;
        if (s.owner === me.id) g = Math.max(0, K.SELF_GRACE - s.age);
        for (let t = 1; t <= H; t++) {
          if (t > life) { xs[t] = -1e4; ys[t] = -1e4; continue; }
          for (let h = 0; h < 2; h++) {
            const nx = x + vx / 2; if (hitW(nx, y, r)) vx = -vx; else x = nx;
            const ny = y + vy / 2; if (hitW(x, ny, r)) vy = -vy; else y = ny;
          }
          xs[t] = x; ys[t] = y;
        }
      } else {
        r = k === 1 ? K.ROCKET_R : K.MISSILE_R;
        if (k === 1 && s.owner === me.id) g = Math.max(0, K.ROCKET_GRACE - s.age);
        for (let t = 1; t <= H; t++) { xs[t] = x + vx * t; ys[t] = y + vy * t; }
      }
      th.push({ xs, ys, r, g, st: false });
    }
    for (const m of obs.mines) {
      if (Math.hypot(m.x - me.x, m.y - me.y) > 100) continue;
      th.push({ x: m.x, y: m.y, r: K.MINE_TRIGGER - TR + 4, g: m.armed ? 0 : m.armsIn, st: true });
    }
    return th;
  }
  function evalAct(me, mv, tn, th) {
    let x = me.x, y = me.y, a = me.angle, minC = 40;
    const sp = mv > 0 ? mv * TS : mv * TRV;
    for (let t = 1; t <= H; t++) {
      a += tn * TURN;
      const nx = x + Math.cos(a) * sp; if (!hitW(nx, y, TR)) x = nx;
      const ny = y + Math.sin(a) * sp; if (!hitW(x, ny, TR)) y = ny;
      for (let i = 0; i < th.length; i++) {
        const q = th[i]; if (t < q.g) continue;
        const px = q.st ? q.x : q.xs[t], py = q.st ? q.y : q.ys[t];
        const d = Math.hypot(px - x, py - y) - TR - q.r;
        if (d < 0) return -1000 + t;
        const w = d + t * 0.15;
        if (w < minC) minC = w;
      }
    }
    return 100 + minC;
  }

  const prev = {}, vel = {};
  let scan = 0, bestA = null, stuckT = 0, unstick = 0, unTurn = 1, lastX = -1, lastY = -1;

  function run(obs) {
    const me = obs.self;
    if (me.frozen) return IDLE;
    const ens = [];
    for (const e of obs.enemies) {
      if (!e.alive) continue;
      const p = prev[e.id]; let v = vel[e.id] || { x: 0, y: 0 };
      if (p) {
        const dx = e.x - p.x, dy = e.y - p.y;
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3) v = { x: v.x * 0.5 + dx * 0.5, y: v.y * 0.5 + dy * 0.5 };
      }
      vel[e.id] = v; prev[e.id] = { x: e.x, y: e.y };
      ens.push({ id: e.id, x: e.x, y: e.y, vx: v.x, vy: v.y, frozen: e.frozen, weapon: e.weapon });
    }
    if (!ens.length) return IDLE;
    const myC = cellOf(me.x, me.y);
    const blocked = new Uint8Array(N);
    let mineHere = false;
    for (const m of obs.mines) { const c = cellOf(m.x, m.y); if (c !== myC) blocked[c] = 1; else mineHere = true; }
    const dMe = bfs(myC, blocked);
    const dMe2 = bfs(myC, null);
    let tgt = null, ts = 1e9;
    for (const e of ens) {
      const c = cellOf(e.x, e.y);
      e.pd = dMe[c] >= 0 ? dMe[c] : (dMe2[c] >= 0 ? dMe2[c] + 4 : 99);
      e.d = Math.hypot(e.x - me.x, e.y - me.y);
      const s = e.pd - (e.frozen ? 3 : 0) + e.d / 1000;
      if (s < ts) { ts = s; tgt = e; }
    }
    const th = buildThreats(obs, me);
    let gx = tgt.x, gy = tgt.y, goPickup = false;
    if (!me.weapon && obs.pickups.length) {
      let bp = null, bd = 1e9;
      for (const p of obs.pickups) {
        const pc = cellOf(p.x, p.y), pd = dMe[pc];
        if (pd < 0 || pd > 7) continue;
        const dp = bfs(pc, null); let ok = true;
        for (const e of ens) if (!e.weapon) { const ed = dp[cellOf(e.x, e.y)]; if (ed >= 0 && ed < pd) { ok = false; break; } }
        if (ok && pd < bd) { bd = pd; bp = p; }
      }
      if (bp) { gx = bp.x; gy = bp.y; goPickup = true; }
    }
    // ---- aiming ----
    const w = me.weapon;
    let aimA = null, aimKind = null, aimScore = 1e9;
    if (w === 'rocket') {
      let be = null;
      for (const e of ens) if (e.d < 500 && (!be || e.d < be.d)) be = e;
      if (be) {
        const t = Math.min(be.d / K.ROCKET_SPEED, 40);
        aimA = Math.atan2(be.y + be.vy * t - me.y, be.x + be.vx * t - me.x); aimKind = 'rocket'; aimScore = 0;
      }
    } else if (w === 'shotgun') {
      for (const e of ens) if (e.d < 130 && clear(me.x, me.y, e.x, e.y, 2)) {
        aimA = Math.atan2(e.y - me.y, e.x - me.x); aimKind = 'shotgun'; aimScore = 0; break;
      }
    }
    if (aimA === null) {
      const cand = [me.angle];
      for (const e of ens) if (e.d < 450) {
        const t = Math.min(e.d / SS, 30);
        cand.push(Math.atan2(e.y + e.vy * t - me.y, e.x + e.vx * t - me.x));
      }
      for (let k = 0; k < 6; k++) { cand.push(-PI + 2 * PI * ((scan + k) % 60) / 60 + 0.01); }
      scan = (scan + 6) % 60;
      if (bestA !== null) cand.push(bestA);
      let laserBest = null, laserSc = 1e9;
      for (const a of cand) {
        const tt = Math.abs(wrap(a - me.angle)) / TURN;
        if (w === 'laser' && tt < laserSc && simLaser(me.x, me.y, a, me.x, me.y, ens) > 0) { laserSc = tt; laserBest = a; }
        if (me.shellsLive < 5) {
          const r = simProj(me.x, me.y, a, SS, SR, 130, me.x, me.y, ens);
          if (r > 0) { const sc = r + tt * 1.2; if (sc < aimScore) { aimScore = sc; aimA = a; aimKind = 'shell'; } }
        }
      }
      if (laserBest !== null) { aimA = laserBest; aimKind = 'laser'; aimScore = laserSc; }
      bestA = aimKind === 'shell' ? aimA : null;
    }
    // ---- intent ----
    let mv = 0, tn = 0;
    const steer = (tx, ty) => {
      const da = wrap(Math.atan2(ty - me.y, tx - me.x) - me.angle);
      tn = clamp(da / TURN); mv = Math.abs(da) < 0.35 ? 1 : Math.abs(da) < 0.9 ? 0.4 : 0;
    };
    if (unstick > 0) { unstick--; mv = -1; tn = unTurn; }
    else if (aimA !== null && (aimKind !== 'shell' || aimScore < 110)) {
      tn = clamp(wrap(aimA - me.angle) / TURN); mv = 0;
    } else if (!goPickup && tgt.d < 170 && clear(me.x, me.y, tgt.x, tgt.y, 2)) {
      tn = clamp(wrap(Math.atan2(tgt.y - me.y, tgt.x - me.x) - me.angle) / TURN); mv = 0;
    } else {
      const gC = cellOf(gx, gy);
      if (gC === myC || clear(me.x, me.y, gx, gy, TR + 1)) steer(gx, gy);
      else {
        const bl2 = blocked.slice(); bl2[gC] = 0;
        let dG = bfs(gC, bl2);
        if (dG[myC] < 0) dG = bfs(gC, null);
        let nxt = -1;
        for (const v of nb[myC]) if (dG[v] >= 0 && dG[v] === dG[myC] - 1) { nxt = v; break; }
        if (nxt < 0) steer(gx, gy);
        else {
          let tx = cx(nxt), ty = cy(nxt);
          for (const v2 of nb[nxt]) if (dG[v2] >= 0 && dG[v2] === dG[nxt] - 1 && clear(me.x, me.y, cx(v2), cy(v2), TR + 1)) { tx = cx(v2); ty = cy(v2); break; }
          steer(tx, ty);
        }
      }
      if (mv > 0.5) {
        if (lastX >= 0 && Math.hypot(me.x - lastX, me.y - lastY) < 0.2) stuckT++; else stuckT = 0;
        if (stuckT > 20) { unstick = 20; unTurn = Math.random() < 0.5 ? -1 : 1; stuckT = 0; }
      }
    }
    lastX = me.x; lastY = me.y;
    // ---- dodge ----
    if (th.length) {
      const base = evalAct(me, mv, tn, th);
      if (base < 106) {
        let best = base, bm = mv, bt = tn;
        for (const m of [1, 0, -1]) for (const t of [-1, 0, 1]) {
          const s = evalAct(me, m, t, th);
          if (s > best + 0.5) { best = s; bm = m; bt = t; }
        }
        mv = bm; tn = bt;
      }
    }
    // ---- predicted pose & fire ----
    const na = wrap(me.angle + tn * TURN), sp = mv > 0 ? mv * TS : mv * TRV;
    let px = me.x, py = me.y;
    const nx = px + Math.cos(na) * sp; if (!hitW(nx, py, TR)) px = nx;
    const ny = py + Math.sin(na) * sp; if (!hitW(px, ny, TR)) py = ny;
    let fire = false, special = false;
    if (me.cooldown <= 1 && me.shellsLive < 5) {
      const r = simProj(px, py, na, SS, SR, 110, px, py, ens);
      if (r > 0) fire = true;
    }
    if (w === 'laser') {
      if (simLaser(px, py, na, px, py, ens) > 0) special = true;
    } else if (w === 'rocket') {
      const ca = Math.cos(na), sa = Math.sin(na);
      for (const e of ens) {
        const t = Math.min(e.d / K.ROCKET_SPEED, 40);
        const ex = e.x + e.vx * t - px, ey = e.y + e.vy * t - py;
        const al = ex * ca + ey * sa, pp = Math.abs(-ex * sa + ey * ca);
        if (al > 15 && al < 520 && pp < 8) { special = true; break; }
      }
    } else if (w === 'shotgun') {
      for (const e of ens) {
        if (e.d > 140 || !clear(px, py, e.x, e.y, 2)) continue;
        if (Math.abs(wrap(Math.atan2(e.y - py, e.x - px) - na)) > 0.12) continue;
        let safe = true;
        for (let i = 0; i < K.PELLETS && safe; i++) {
          const a = na + (i / (K.PELLETS - 1) - 0.5) * K.PELLET_SPREAD;
          if (simProj(px, py, a, K.PELLET_SPEED, K.PELLET_R, K.PELLET_LIFE, px, py, null) < 0) safe = false;
        }
        if (safe) { special = true; break; }
      }
    } else if (w === 'mine') {
      if (!mineHere && nb[myC].length === 2) {
        for (const e of ens) if (e.pd >= 1 && e.pd <= 4) { special = true; break; }
      }
    } else if (w === 'missile') {
      let ok = tgt.pd >= 3;
      if (ok) for (const s of obs.shells) if (Math.hypot(s.x - me.x, s.y - me.y) < 220) { ok = false; break; }
      if (ok && (obs.rockets.length || obs.missiles.length)) ok = false;
      if (ok) for (const e of ens) if (e.d < 350 && clear(me.x, me.y, e.x, e.y, 2)) { ok = false; break; }
      if (ok && mv === 0 && tn === 0 &&
          clear(me.x, me.y, me.x + Math.cos(me.angle) * 45, me.y + Math.sin(me.angle) * 45, 6)) special = true;
      else if (ok && clear(px, py, px + Math.cos(na) * 45, py + Math.sin(na) * 45, 6)) special = true;
    }
    return { move: mv, turn: tn, fire, special };
  }

  return {
    tick(obs) {
      try { return run(obs); } catch (e) { return IDLE; }
    },
  };
}
