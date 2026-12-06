// Bloodhound by claude-opus-5-5
// An aggressive hunter that tracks the nearest enemy by maze path, preferring frozen targets, and grabs boxes only when it gets there first. It scans many bank-shot angles, stops to aim and fires only on a simulated hit that won't come back at itself, and dodges every projectile, its own mines and enemy aim lines with a short lookahead that also picks how it moves.
function makeBot(info) {
  const K = info.constants, MZ = info.maze, C = MZ.cell, COLS = MZ.cols, ROWS = MZ.rows, W = MZ.width, H = MZ.height;
  const TR = K.TANK_R, PI = Math.PI, N = COLS * ROWS, TT = 40, TURN = K.TURN_RATE;
  const cellR = new Array(N);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * C - 20, x1 = (c + 1) * C + 20, y0 = r * C - 20, y1 = (r + 1) * C + 20, L = [];
    for (const w of MZ.walls) if (w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0) L.push([w.x, w.y, w.x + w.w, w.y + w.h]);
    cellR[r * COLS + c] = L;
  }
  function wallHit(x, y, rad) {
    if (x < rad || y < rad || x > W - rad || y > H - rad) return true;
    let c = (x / C) | 0, r = (y / C) | 0; if (c >= COLS) c = COLS - 1; if (r >= ROWS) r = ROWS - 1;
    const L = cellR[r * COLS + c], r2 = rad * rad;
    for (let i = 0; i < L.length; i++) {
      const q = L[i];
      const dx = x < q[0] ? q[0] - x : (x > q[2] ? x - q[2] : 0);
      const dy = y < q[1] ? q[1] - y : (y > q[3] ? y - q[3] : 0);
      if (dx * dx + dy * dy < r2) return true;
    }
    return false;
  }
  const nb = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const o = MZ.cells[r][c], i = r * COLS + c, L = [];
    if (!o.n && r > 0) L.push(i - COLS); if (!o.s && r < ROWS - 1) L.push(i + COLS);
    if (!o.w && c > 0) L.push(i - 1); if (!o.e && c < COLS - 1) L.push(i + 1);
    nb.push(L);
  }
  function bfs(src, blocked) {
    const d = new Int16Array(N).fill(-1); d[src] = 0; const q = [src];
    for (let h = 0; h < q.length; h++) { const u = q[h]; for (const v of nb[u]) if (d[v] < 0 && !(blocked && blocked[v])) { d[v] = d[u] + 1; q.push(v); } }
    return d;
  }
  const cellOf = (x, y) => { let c = Math.floor(x / C), r = Math.floor(y / C); c = Math.max(0, Math.min(COLS - 1, c)); r = Math.max(0, Math.min(ROWS - 1, r)); return r * COLS + c; };
  const cx = i => (i % COLS + 0.5) * C, cy = i => (Math.floor(i / COLS) + 0.5) * C;
  const norm = a => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const clamp = v => Math.max(-1, Math.min(1, v));
  function los(x1, y1, x2, y2, rad) {
    const dx = x2 - x1, dy = y2 - y1, n = Math.ceil(Math.hypot(dx, dy) / 4);
    for (let k = 1; k < n; k++) if (wallHit(x1 + dx * k / n, y1 + dy * k / n, rad)) return false;
    return true;
  }
  // projectile sim: first enemy hit tick and first self hit tick
  function sim(x, y, vx, vy, rad, maxT, o, ens) {
    let bounces = 0; const sp = Math.hypot(vx, vy);
    const res = { e: -1, eid: -1, s: -1, hx: 0, hy: 0 };
    for (let t = 1; t <= maxT; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx / 2; if (wallHit(nx, y, rad)) { vx = -vx; bounces++; } else x = nx;
        const ny = y + vy / 2; if (wallHit(x, ny, rad)) { vy = -vy; bounces++; } else y = ny;
      }
      if (o.laser && (bounces > 3 || t * sp > 720)) break;
      if (res.e < 0) for (const e of ens) {
        const k = Math.min(t, o.lead), px = e.x + e.vx * k, py = e.y + e.vy * k, R = TR + rad;
        if ((x - px) ** 2 + (y - py) ** 2 < R * R) { res.e = t; res.eid = e.id; res.hx = x; res.hy = y; break; }
      }
      const selfOk = o.laser ? bounces > 0 : t >= o.grace;
      if (selfOk && res.s < 0) { const R = TR + rad + 3; if ((x - o.sx) ** 2 + (y - o.sy) ** 2 < R * R) res.s = t; }
      if (res.s >= 0) break;
      if (res.e >= 0 && (o.stop || o.laser)) break;
    }
    return res;
  }
  const good = r => r.e >= 0 && (r.s < 0 || r.s > r.e);
  function bouncePath(x, y, vx, vy, rad, ttl, validFrom, laserB) {
    const xs = new Float64Array(TT + 1).fill(NaN), ys = new Float64Array(TT + 1).fill(NaN);
    let b = laserB === undefined ? -1 : laserB;
    for (let t = 1; t <= TT && t <= ttl; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx / 2; if (wallHit(nx, y, rad)) { vx = -vx; if (b >= 0) b++; } else x = nx;
        const ny = y + vy / 2; if (wallHit(x, ny, rad)) { vy = -vy; if (b >= 0) b++; } else y = ny;
      }
      if (b > 3) break;
      if (validFrom(t, b)) { xs[t] = x; ys[t] = y; }
    }
    return { xs, ys, x, y };
  }
  function buildThreats(obs, me, ens) {
    const th = [], bursts = [];
    for (const s of obs.shells) {
      const own = s.owner === me.id;
      const rad = s.kind === 'burst' ? K.BURST_R : (s.kind === 'pellet' ? K.PELLET_R : K.SHELL_R);
      const p = bouncePath(s.x, s.y, s.vx, s.vy, rad, s.ttl, t => !own || s.age + t >= K.SELF_GRACE);
      th.push({ xs: p.xs, ys: p.ys, r: rad, w: 100 });
      if (s.kind === 'burst' && s.ttl <= TT) bursts.push({ x: p.x, y: p.y, e: s.ttl });
    }
    for (const l of obs.lasers) {
      const own = l.owner === me.id;
      const p = bouncePath(l.x, l.y, l.vx, l.vy, K.LASER_R, l.ttl, (t, b) => !own || b > 0, l.bounces);
      th.push({ xs: p.xs, ys: p.ys, r: K.LASER_R, w: 100 });
    }
    const straight = (x, y, vx, vy, ttl, ok) => {
      const xs = new Float64Array(TT + 1).fill(NaN), ys = new Float64Array(TT + 1).fill(NaN);
      for (let t = 1; t <= TT && t <= ttl; t++) { x += vx; y += vy; if (ok(t)) { xs[t] = x; ys[t] = y; } }
      return { xs, ys };
    };
    for (const r of obs.rockets) { const p = straight(r.x, r.y, r.vx, r.vy, 999, t => r.owner !== me.id || r.age + t >= K.ROCKET_GRACE); th.push({ xs: p.xs, ys: p.ys, r: K.ROCKET_R, w: 100 }); }
    for (const f of obs.fragments) { const p = straight(f.x, f.y, f.vx, f.vy, f.ttl, () => true); th.push({ xs: p.xs, ys: p.ys, r: K.FRAG_R, w: 100 }); }
    for (const m of obs.missiles) {
      const xs = new Float64Array(TT + 1).fill(NaN), ys = new Float64Array(TT + 1).fill(NaN);
      let x = m.x, y = m.y, a = Math.atan2(m.vy, m.vx); const homing = m.target === me.id;
      for (let t = 1; t <= TT && t <= m.ttl; t++) {
        if (homing) { const d = norm(Math.atan2(me.y - y, me.x - x) - a); a += Math.max(-K.MISSILE_TURN, Math.min(K.MISSILE_TURN, d)); }
        x += Math.cos(a) * K.MISSILE_SPEED; y += Math.sin(a) * K.MISSILE_SPEED;
        if (wallHit(x, y, K.MISSILE_R)) break;
        if (m.owner !== me.id || m.age + t >= K.MISSILE_GRACE) { xs[t] = x; ys[t] = y; }
      }
      th.push({ xs, ys, r: K.MISSILE_R, w: homing ? 150 : 100 });
    }
    for (const e of ens) {
      if (e.frozen) continue;
      const d = Math.hypot(e.x - me.x, e.y - me.y); if (d > 320) continue;
      const mx = e.x + Math.cos(e.a) * (TR + 3.5), my = e.y + Math.sin(e.a) * (TR + 3.5);
      if (wallHit(mx, my, 2.5)) continue;
      const p = bouncePath(mx, my, Math.cos(e.a) * K.SHELL_SPEED, Math.sin(e.a) * K.SHELL_SPEED, K.SHELL_R, TT, () => true);
      th.push({ xs: p.xs, ys: p.ys, r: K.SHELL_R, w: 22 });
    }
    return { th, bursts };
  }
  function simSelf(me, mv, tn) {
    const px = new Float64Array(TT + 1), py = new Float64Array(TT + 1);
    let x = me.x, y = me.y, a = me.angle;
    for (let t = 1; t <= TT; t++) {
      a += tn * TURN; const sp = mv > 0 ? mv * K.TANK_SPEED : mv * K.TANK_REVERSE;
      const nx = x + Math.cos(a) * sp; if (!wallHit(nx, y, TR)) x = nx;
      const ny = y + Math.sin(a) * sp; if (!wallHit(x, ny, TR)) y = ny;
      px[t] = x; py[t] = y;
    }
    return { px, py };
  }
  function danger(me, mv, tn, T, mines) {
    const { px, py } = simSelf(me, mv, tn); let dng = 0;
    for (const h of T.th) {
      const R = TR + h.r + 1.5, R2 = R * R, N2 = (R + 6) * (R + 6);
      for (let t = 1; t <= TT; t++) {
        const dx = px[t] - h.xs[t], dy = py[t] - h.ys[t], d2 = dx * dx + dy * dy;
        if (d2 < R2) { dng += h.w * (1.6 - t / TT); break; }
        if (d2 < N2) dng += h.w * 0.02;
      }
    }
    for (const m of mines) for (let t = 1; t <= TT; t++) {
      if ((px[t] - m.x) ** 2 + (py[t] - m.y) ** 2 < 34 * 34) { dng += (m.armed || m.armsIn <= t) ? 100 : 8; break; }
    }
    for (const b of T.bursts) for (let t = b.e + 1; t <= TT && t <= b.e + 40; t++) {
      const k = t - b.e, d = Math.hypot(px[t] - b.x, py[t] - b.y);
      if (d > 2 * k - 13 && d < 6 * k + 13) { dng += 40; break; }
    }
    return dng;
  }
  function scan(me, ens, laser) {
    const sp = laser ? K.LASER_SPEED : K.SHELL_SPEED, rad = laser ? K.LASER_R : K.SHELL_R;
    const angs = [];
    for (let i = 0; i < 48; i++) angs.push(-PI + i * 2 * PI / 48);
    for (const e of ens) {
      const d = Math.hypot(e.x - me.x, e.y - me.y); if (d > 450) continue;
      const lt = Math.min(25, d / sp);
      angs.push(Math.atan2(e.y - me.y, e.x - me.x), Math.atan2(e.y + e.vy * lt - me.y, e.x + e.vx * lt - me.x));
    }
    let best = null;
    for (const a of angs) {
      const ca = Math.cos(a), sa = Math.sin(a), mx = me.x + ca * (TR + rad + 1), my = me.y + sa * (TR + rad + 1);
      if (wallHit(mx, my, rad)) continue;
      const r = sim(mx, my, ca * sp, sa * sp, rad, laser ? 90 : 120, { laser, grace: 6, sx: me.x, sy: me.y, lead: 25 }, ens);
      if (!good(r)) continue;
      const cost = Math.abs(norm(a - me.angle)) / TURN + r.e * 0.4;
      if (!best || cost < best.cost) best = { a, cost };
    }
    return best;
  }
  let prev = {}, aim = null, aimTick = -99, stuckPos = null, stuckT = 0, reverseT = 0;
  return {
    tick(obs) {
      const me = obs.self, idle = { move: 0, turn: 0, fire: false, special: false };
      if (me.frozen) return idle;
      const ens = obs.enemies.map(e => {
        const p = prev[e.id]; let vx = p ? e.x - p.x : 0, vy = p ? e.y - p.y : 0;
        const s = Math.hypot(vx, vy); if (s > 1.7) { vx *= 1.6 / s; vy *= 1.6 / s; }
        return { id: e.id, x: e.x, y: e.y, a: e.angle, vx, vy, weapon: e.weapon, frozen: e.frozen };
      });
      prev = {}; for (const e of obs.enemies) prev[e.id] = { x: e.x, y: e.y };
      const myC = cellOf(me.x, me.y), mines = obs.mines || [];
      const blocked = new Uint8Array(N); for (const m of mines) blocked[cellOf(m.x, m.y)] = 1; blocked[myC] = 0;
      const dMe = bfs(myC, blocked);
      for (const e of ens) { const d = dMe[cellOf(e.x, e.y)]; e.pd = d < 0 ? 99 : d; }
      // goal
      let goal = null, target = null;
      if (!me.weapon && obs.pickups.length) {
        let bc = 1e9;
        for (const p of obs.pickups) {
          const pc = cellOf(p.x, p.y), md = dMe[pc]; if (md < 0 || md > 10) continue;
          const dP = bfs(pc, null); let eMin = 99;
          for (const e of ens) if (!e.weapon) { const d = dP[cellOf(e.x, e.y)]; if (d >= 0) eMin = Math.min(eMin, d); }
          if (md <= eMin && md < bc) { bc = md; goal = { cell: pc, x: p.x, y: p.y }; }
        }
      }
      for (const e of ens) if (!target || e.pd - (e.frozen ? 3 : 0) < target.pd - (target.frozen ? 3 : 0)) target = e;
      if (!goal && target && target.pd < 99) goal = { cell: cellOf(target.x, target.y), x: target.x, y: target.y };
      // navigation
      let dm = 0, dt = 0, wpA = null;
      if (goal) {
        let wx = goal.x, wy = goal.y;
        if (goal.cell !== myC) {
          const dG = bfs(goal.cell, blocked); const path = []; let cur = myC;
          for (let k = 0; k < 3; k++) {
            let nxt = -1; for (const v of nb[cur]) if (dG[v] >= 0 && dG[v] < dG[cur]) { nxt = v; break; }
            if (nxt < 0) break; path.push(nxt); cur = nxt; if (cur === goal.cell) break;
          }
          if (path.length) {
            wx = cx(path[0]); wy = cy(path[0]);
            for (let k = path.length - 1; k >= 1; k--) {
              const p = path[k], tx = p === goal.cell ? goal.x : cx(p), ty = p === goal.cell ? goal.y : cy(p);
              if (los(me.x, me.y, tx, ty, TR + 1)) { wx = tx; wy = ty; break; }
            }
          }
        }
        wpA = Math.atan2(wy - me.y, wx - me.x); const df = norm(wpA - me.angle);
        dt = clamp(df / TURN); dm = Math.abs(df) < 0.4 ? 1 : Math.abs(df) < 1.0 ? 0.4 : 0;
      }
      // aiming
      const wpn = me.weapon;
      if (wpn === 'rocket') {
        let bd = 1e9; aim = null;
        for (const e of ens) {
          const d = Math.hypot(e.x - me.x, e.y - me.y); if (d > 480 || d > bd) continue;
          const t = d / K.ROCKET_SPEED; bd = d;
          aim = { a: Math.atan2(e.y + e.vy * t - me.y, e.x + e.vx * t - me.x), cost: 0 };
        }
      } else if (obs.tick - aimTick >= 3) { aim = scan(me, ens, wpn === 'laser'); aimTick = obs.tick; }
      if (aim && aim.cost < 70 && reverseT <= 0) { const df = norm(aim.a - me.angle); dt = clamp(df / TURN); dm = 0; }
      // stuck handling
      if (reverseT > 0) { reverseT--; dm = -1; dt = 0.6; }
      else if (dm > 0.5) {
        if (!stuckPos) { stuckPos = { x: me.x, y: me.y }; stuckT = 0; }
        if (++stuckT > 45) { if (Math.hypot(me.x - stuckPos.x, me.y - stuckPos.y) < 4) reverseT = 20; stuckPos = null; }
      } else stuckPos = null;
      // dodge selection
      const T = buildThreats(obs, me, ens);
      const cands = [[dm, dt]];
      for (const m of [1, 0, -1]) for (const t of [-1, 0, 1]) cands.push([m, t]);
      let best = null, curDanger = 0;
      for (let i = 0; i < cands.length; i++) {
        const [m, t] = cands[i]; const d = danger(me, m, t, T, mines);
        if (i === 0) curDanger = d;
        const sc = d + 2 * Math.abs(m - dm) + 1.5 * Math.abs(t - dt);
        if (!best || sc < best.sc) best = { m, t, sc };
      }
      const mv = best.m, tn = best.t;
      // next pose (fire happens after moving)
      const na = norm(me.angle + tn * TURN), sp = mv > 0 ? mv * K.TANK_SPEED : mv * K.TANK_REVERSE;
      let nx = me.x, ny = me.y; const tx = nx + Math.cos(na) * sp; if (!wallHit(tx, ny, TR)) nx = tx;
      const ty = ny + Math.sin(na) * sp; if (!wallHit(nx, ty, TR)) ny = ty;
      const ca = Math.cos(na), sa = Math.sin(na);
      const so = { grace: 6, sx: nx, sy: ny, lead: 25 };
      let fire = false, special = false;
      if (me.cooldown === 0 && me.shellsLive < K.MAX_SHELLS && ens.length) {
        const off = TR + K.SHELL_R + 1, mx = nx + ca * off, my = ny + sa * off;
        if (!wallHit(mx, my, K.SHELL_R) && good(sim(mx, my, ca * K.SHELL_SPEED, sa * K.SHELL_SPEED, K.SHELL_R, 140, so, ens))) fire = true;
      }
      if (wpn && ens.length) {
        if (wpn === 'laser') {
          const off = TR + 3, mx = nx + ca * off, my = ny + sa * off;
          if (!wallHit(mx, my, 1.5) && good(sim(mx, my, ca * K.LASER_SPEED, sa * K.LASER_SPEED, K.LASER_R, 90, { laser: true, sx: nx, sy: ny, lead: 10 }, ens))) special = true;
        } else if (wpn === 'rocket') {
          let x = nx + ca * (TR + 4), y = ny + sa * (TR + 4);
          for (let t = 1; t <= 130 && !special; t++) {
            x += ca * K.ROCKET_SPEED; y += sa * K.ROCKET_SPEED; if (x < 0 || y < 0 || x > W || y > H) break;
            for (const e of ens) { const k = Math.min(t, 60); if ((x - e.x - e.vx * k) ** 2 + (y - e.y - e.vy * k) ** 2 < (TR + 2) ** 2) { special = true; break; } }
          }
        } else if (wpn === 'shotgun') {
          let hits = 0, bad = false;
          for (let i = 0; i < K.PELLETS; i++) {
            const a = na + (i / (K.PELLETS - 1) - 0.5) * K.PELLET_SPREAD, c = Math.cos(a), s = Math.sin(a);
            const mx = nx + c * (TR + 3), my = ny + s * (TR + 3);
            if (wallHit(mx, my, 1.5)) continue;
            const r = sim(mx, my, c * K.PELLET_SPEED, s * K.PELLET_SPEED, K.PELLET_R, 110, so, ens);
            if (r.s >= 0 && (r.e < 0 || r.s < r.e) && r.s < 110) bad = true;
            if (r.e >= 0) hits++;
          }
          if (hits >= 1 && !bad) special = true;
        } else if (wpn === 'burst') {
          const off = TR + K.BURST_R + 1, mx = nx + ca * off, my = ny + sa * off;
          if (!wallHit(mx, my, K.BURST_R)) {
            const r = sim(mx, my, ca * K.BURST_SPEED, sa * K.BURST_SPEED, K.BURST_R, K.BURST_LIFE, { grace: 6, sx: nx, sy: ny, lead: 20, stop: true }, ens);
            if (good(r) && Math.hypot(r.hx - nx, r.hy - ny) > 170) special = true;
          }
        } else if (wpn === 'missile') {
          if (target && target.pd <= 4 && curDanger < 1 && wpA !== null && Math.abs(norm(wpA - na)) < 0.25 && !wallHit(nx + ca * 24, ny + sa * 24, K.MISSILE_R)) {
            let exposed = false;
            for (const e of ens) if (e !== target && Math.hypot(e.x - nx, e.y - ny) < 260 && los(e.x, e.y, nx, ny, 2)) exposed = true;
            if (!exposed) special = true;
          }
        } else if (wpn === 'mine') {
          if (nb[myC].length === 2 && !mines.length && ens.some(e => e.pd <= 6) && !ens.some(e => Math.hypot(e.x - me.x, e.y - me.y) < 60)) special = true;
        }
      }
      return { move: mv, turn: tn, fire, special };
    },
  };
}
