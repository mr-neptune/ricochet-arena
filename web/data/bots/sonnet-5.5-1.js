// Cautious Duelist by claude-sonnet-5-5
// Survival-first. It dodges by simulating bouncing shells, rockets, fragments and its own mines over the next 40 ticks. It stays inside the shrinking zone and roams away from enemies, and takes weapon boxes only when it can reach them first. It shoots with lead aim whenever it has clear line of sight, and uses each special only when the shot is safe and likely to hit.
function makeBot(info) {
  const W = 960, H = 640, COLS = 15, ROWS = 10;
  const HZ = 40;
  function mk(r) {
    const m = new Uint8Array(W * H);
    for (const w of info.maze.walls) {
      const x0 = Math.max(0, Math.floor(w.x - r)), x1 = Math.min(W - 1, Math.ceil(w.x + w.w + r));
      const y0 = Math.max(0, Math.floor(w.y - r)), y1 = Math.min(H - 1, Math.ceil(w.y + w.h + r));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[y * W + x] = 1;
    }
    return m;
  }
  const sm = mk(2.5), tm = mk(10.5);
  const hit = (m, x, y) => x < 0 || y < 0 || x >= W || y >= H || m[(y | 0) * W + (x | 0)] === 1;
  const na = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a <= -Math.PI) a += 2 * Math.PI; return a; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cellIdx = (x, y) => clamp((y / 64) | 0, 0, ROWS - 1) * COLS + clamp((x / 64) | 0, 0, COLS - 1);
  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const k = info.maze.cells[r][c], a = [];
    if (!k.n && r > 0) a.push((r - 1) * COLS + c);
    if (!k.s && r < ROWS - 1) a.push((r + 1) * COLS + c);
    if (!k.w && c > 0) a.push(r * COLS + c - 1);
    if (!k.e && c < COLS - 1) a.push(r * COLS + c + 1);
    adj.push(a);
  }
  function bfs(s) {
    const d = new Int16Array(ROWS * COLS).fill(-1);
    const q = [s]; d[s] = 0;
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      for (const v of adj[u]) if (d[v] < 0) { d[v] = d[u] + 1; q.push(v); }
    }
    return d;
  }
  const cc = i => ({ x: (i % COLS) * 64 + 32, y: ((i / COLS) | 0) * 64 + 32 });
  function los(x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy), n = Math.max(1, Math.ceil(d / 3));
    for (let i = 1; i < n; i++) if (hit(sm, x0 + dx * i / n, y0 + dy * i / n)) return false;
    return true;
  }
  const prev = {}, vel = {};
  let roam = null, roamAt = -99, escape = 0, escTurn = 1, still = 0, lx = -1, ly = -1;

  function lead(me, e, S) {
    const v = vel[e.id] || { x: 0, y: 0 };
    let t = Math.hypot(e.x - me.x, e.y - me.y) / S, px = e.x, py = e.y;
    for (let i = 0; i < 3; i++) {
      t = Math.min(t, 70);
      px = e.x + v.x * t; py = e.y + v.y * t;
      t = Math.hypot(px - me.x, py - me.y) / S;
    }
    px = clamp(px, 12, W - 12); py = clamp(py, 12, H - 12);
    if (hit(sm, px, py)) { px = e.x; py = e.y; }
    return { x: px, y: py, d: Math.hypot(px - me.x, py - me.y) };
  }
  function laserHits(me, ang, en) {
    const ux = Math.cos(ang), uy = Math.sin(ang);
    let x = me.x + ux * 14.5, y = me.y + uy * 14.5, vx = ux * 2, vy = uy * 2, b = 0;
    for (let i = 0; i < 240; i++) {
      let nx = x + vx;
      if (hit(sm, nx, y)) { vx = -vx; b++; } else x = nx;
      let ny = y + vy;
      if (hit(sm, x, ny)) { vy = -vy; b++; } else y = ny;
      if (b > 3) break;
      if (b > 0 && Math.hypot(x - me.x, y - me.y) < 13) return false;
      for (const e of en) if (Math.hypot(x - e.x, y - e.y) < 9.5) return true;
    }
    return false;
  }

  return {
    tick(obs) {
      const me = obs.self;
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
      const en = obs.enemies.filter(e => e.alive);
      for (const e of obs.tanks) {
        const p = prev[e.id];
        if (p) {
          const o = vel[e.id] || { x: 0, y: 0 };
          vel[e.id] = { x: 0.5 * o.x + 0.5 * (e.x - p.x), y: 0.5 * o.y + 0.5 * (e.y - p.y) };
        }
        prev[e.id] = { x: e.x, y: e.y };
      }
      const mc = cellIdx(me.x, me.y), myD = bfs(mc);
      const z = obs.zone;
      const tz = (z.ticksToNext != null && z.ticksToNext < 420) ? z.nextSafe : z.safe;
      const inSafe = i => { const p = cc(i); return p.x >= tz.x0 && p.x <= tz.x1 && p.y >= tz.y0 && p.y <= tz.y1; };
      const eD = en.map(e => bfs(cellIdx(e.x, e.y)));
      const minE = i => { let m = 99; for (const d of eD) if (d[i] >= 0 && d[i] < m) m = d[i]; return m; };

      // goal selection
      let goal = -1, goalPt = null, emergency = false;
      if (!inSafe(mc)) {
        emergency = true;
        let best = 1e9;
        for (let i = 0; i < ROWS * COLS; i++) if (inSafe(i) && myD[i] >= 0 && myD[i] < best) { best = myD[i]; goal = i; }
      } else {
        if (!me.weapon) {
          let best = 1e9;
          for (const p of obs.pickups) {
            const i = cellIdx(p.x, p.y);
            if (!inSafe(i) || myD[i] < 0 || myD[i] > 9) continue;
            if (myD[i] <= minE(i) + 1 && myD[i] < best) { best = myD[i]; goal = i; goalPt = p; }
          }
        }
        if (goal < 0) {
          if (roam === null || obs.tick - roamAt > 40 || roam === mc || !inSafe(roam)) {
            let best = -1e9;
            for (let i = 0; i < ROWS * COLS; i++) {
              if (!inSafe(i) || myD[i] < 0) continue;
              const s = (en.length ? Math.min(minE(i), 12) : 0) - 0.4 * myD[i] + Math.random() * 1.5;
              if (s > best) { best = s; roam = i; }
            }
            roamAt = obs.tick;
          }
          goal = roam === null ? mc : roam;
        }
      }
      if (goal < 0) goal = mc;
      let wp;
      if (goal === mc) wp = goalPt ? { x: goalPt.x, y: goalPt.y } : cc(mc);
      else {
        const gD = bfs(goal);
        let nb = mc;
        for (const v of adj[mc]) if (gD[v] >= 0 && gD[v] < gD[nb]) nb = v;
        wp = cc(nb);
      }
      // desired action
      const da = Math.atan2(wp.y - me.y, wp.x - me.x), er = na(da - me.angle);
      let wm = Math.abs(er) < 1.0 ? 1 : 0.2, wt = clamp(er / 0.065, -1, 1);
      if (goal === mc && Math.hypot(wp.x - me.x, wp.y - me.y) < 6) wm = 0;

      // aim
      let aimT = null;
      for (const e of en) {
        const lp = lead(me, e, 3.2);
        if (lp.d < 450 && los(me.x, me.y, lp.x, lp.y) && (!aimT || lp.d < aimT.d)) { aimT = lp; aimT.e = e; }
      }
      if (aimT && !emergency) {
        const ea = na(Math.atan2(aimT.y - me.y, aimT.x - me.x) - me.angle);
        wt = clamp(ea / 0.065, -1, 1); wm = 0;
      }

      // threats
      const thr = []; for (let t = 0; t <= HZ; t++) thr.push([]);
      for (const s of obs.shells) {
        const r = s.kind === 'burst' ? 5 : s.kind === 'pellet' ? 1.5 : 2.5;
        let x = s.x, y = s.y, vx = s.vx, vy = s.vy;
        const own = s.mine || s.owner === me.id;
        for (let t = 1; t <= HZ && t <= s.ttl; t++) {
          for (let h = 0; h < 2; h++) {
            const nx = x + vx / 2; if (hit(sm, nx, y)) vx = -vx; else x = nx;
            const ny = y + vy / 2; if (hit(sm, x, ny)) vy = -vy; else y = ny;
          }
          if (own && s.age + t <= 6) continue;
          thr[t].push(x, y, r);
        }
      }
      for (const r of obs.rockets) for (let t = 1; t <= HZ; t++) {
        if (r.owner === me.id && r.age + t <= 8) continue;
        thr[t].push(r.x + r.vx * t, r.y + r.vy * t, 3);
      }
      for (const f of obs.fragments) for (let t = 1; t <= HZ && t <= f.ttl; t++) thr[t].push(f.x + f.vx * t, f.y + f.vy * t, 1.5);
      for (const m of obs.missiles) if (m.owner !== me.id) for (let t = 1; t <= 14; t++) thr[t].push(m.x + m.vx * t, m.y + m.vy * t, 6);
      for (const m of obs.mines) for (let t = Math.max(1, m.armsIn - 1); t <= HZ; t++) thr[t].push(m.x, m.y, 13.5);

      // facing enemies (soft danger)
      const lines = [];
      for (const e of en) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (d < 450 && los(e.x, e.y, me.x, me.y)) lines.push(e);
      }

      // stuck handling
      if (Math.hypot(me.x - lx, me.y - ly) < 0.3 && wm > 0.5) still++; else still = 0;
      lx = me.x; ly = me.y;
      if (still > 40 && escape <= 0) { escape = 25; escTurn = Math.random() < 0.5 ? -1 : 1; still = 0; }
      if (escape > 0) { escape--; wm = -1; wt = escTurn; }

      const inside0 = hit(tm, me.x, me.y);
      let bestS = -1e18, bm = 0, bt = 0;
      const ms = [1, 0, -1], ts = [-1, -0.5, 0, 0.5, 1];
      for (const mv of ms) for (const tu of ts) {
        let x = me.x, y = me.y, a = me.angle, pen = 0, x10 = x, y10 = y;
        const sp = mv >= 0 ? 1.6 * mv : mv;
        for (let t = 1; t <= HZ; t++) {
          if (t <= 8) a += tu * 0.065;
          if (sp) {
            const nx = x + Math.cos(a) * sp, ny = y + Math.sin(a) * sp;
            if (inside0 || !hit(tm, nx, ny)) { x = nx; y = ny; }
            else if (!hit(tm, nx, y)) x = nx;
            else if (!hit(tm, x, ny)) y = ny;
          }
          if (t === 10) { x10 = x; y10 = y; }
          const L = thr[t];
          for (let i = 0; i < L.length; i += 3) {
            const dx = x - L[i], dy = y - L[i + 1], rr = L[i + 2] + 12;
            if (dx * dx + dy * dy < rr * rr) { pen = 2000 - t * 20; break; }
          }
          if (pen) break;
        }
        if (!pen) for (const e of lines) {
          const c = Math.cos(e.angle), s = Math.sin(e.angle), dx = x10 - e.x, dy = y10 - e.y;
          if (dx * c + dy * s > 0 && Math.abs(-dx * s + dy * c) < 15) pen += 40;
        }
        const sc = -pen - 4 * (mv - wm) * (mv - wm) - 4 * (tu - wt) * (tu - wt);
        if (sc > bestS) { bestS = sc; bm = mv; bt = tu; }
      }

      // firing and specials
      const a2 = me.angle + bt * 0.065;
      let fire = false, special = false;
      if (aimT && me.cooldown === 0 && me.shellsLive <= 3) {
        const err = Math.abs(na(Math.atan2(aimT.y - me.y, aimT.x - me.x) - a2));
        if (err < Math.max(0.05, Math.atan2(8, aimT.d))) fire = true;
      }
      const w = me.weapon;
      if (w && escape <= 0) {
        if (w === 'laser') {
          if (laserHits(me, a2, en)) special = true;
        } else if (w === 'rocket') {
          const ux = Math.cos(a2), uy = Math.sin(a2);
          for (const e of en) {
            const lp = lead(me, e, 5);
            const dx = lp.x - me.x, dy = lp.y - me.y;
            const al = dx * ux + dy * uy, pp = Math.abs(-dx * uy + dy * ux);
            if (al > 20 && al < 500 && pp < 7) special = true;
          }
        } else if (w === 'shotgun') {
          for (const e of en) {
            const lp = lead(me, e, 4.5);
            if (lp.d < 240 && los(me.x, me.y, lp.x, lp.y) &&
              Math.abs(na(Math.atan2(lp.y - me.y, lp.x - me.x) - a2)) < 0.22) special = true;
          }
        } else if (w === 'burst') {
          for (const e of en) {
            const lp = lead(me, e, 2.8);
            if (lp.d > 260 && lp.d < 520 && los(me.x, me.y, lp.x, lp.y) &&
              Math.abs(na(Math.atan2(lp.y - me.y, lp.x - me.x) - a2)) < 0.03) special = true;
          }
        } else if (w === 'mine') {
          if (!emergency && obs.mines.length === 0) {
            for (let i = 0; i < en.length; i++) {
              const d = eD[i][mc], dd = Math.hypot(en[i].x - me.x, en[i].y - me.y);
              if (d >= 0 && d <= 3 && dd < 200) special = true;
            }
          }
        } else if (w === 'missile') {
          let near = -1, nd = 99, other = false;
          for (let i = 0; i < en.length; i++) {
            const d = myD[cellIdx(en[i].x, en[i].y)];
            if (d >= 0 && d < nd) { nd = d; near = i; }
          }
          if (near >= 0 && nd <= 5) {
            for (let i = 0; i < en.length; i++) {
              if (i === near) continue;
              const d = myD[cellIdx(en[i].x, en[i].y)];
              if (d < 0 || d <= 8) other = true;
            }
            let danger = false;
            for (let t = 1; t <= 20; t++) if (thr[t].length) danger = true;
            if (!other && !danger) special = true;
          }
        }
      }
      return { move: bm, turn: bt, fire, special };
    },
  };
}
