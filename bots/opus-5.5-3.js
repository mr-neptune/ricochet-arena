// Bunker Turtle by claude-opus-5-5
// A cautious survivor that picks a safe den deep in the future safe zone, preferring dead ends far from enemies, and sits there facing the likeliest approach. It dodges real and potential shots with a short simulator, avoids suspected enemy mines and its own mines, fires only verified ricochet shots or rocket, laser and burst kills, and mines the entrance to its den.
function makeBot(info) {
  const K = info.constants, MZ = info.maze, W = MZ.width, H = MZ.height, CS = MZ.cell, NC = MZ.cols, NR = MZ.rows;
  const TR = K.TANK_R, TURN = K.TURN_RATE, HZ = 45, PI = Math.PI, NCELL = NC * NR;
  function mkGrid(e) {
    const g = new Uint8Array(W * H);
    for (const r of MZ.walls) {
      const x0 = Math.max(0, Math.floor(r.x - e)), x1 = Math.min(W - 1, Math.ceil(r.x + r.w + e));
      const y0 = Math.max(0, Math.floor(r.y - e)), y1 = Math.min(H - 1, Math.ceil(r.y + r.h + e));
      for (let y = y0; y <= y1; y++) {
        if (y + 0.5 < r.y - e || y + 0.5 > r.y + r.h + e) continue;
        for (let x = x0; x <= x1; x++) if (x + 0.5 >= r.x - e && x + 0.5 <= r.x + r.w + e) g[y * W + x] = 1;
      }
    }
    return g;
  }
  const gS = mkGrid(K.SHELL_R), gP = mkGrid(K.PELLET_R), gB = mkGrid(K.BURST_R), gT = mkGrid(TR + 0.5), gL = mkGrid(0.5), gM = mkGrid(K.MISSILE_R);
  function bl(g, x, y) { return (x < 0 || y < 0 || x >= W || y >= H) ? 1 : g[(y | 0) * W + (x | 0)]; }
  const nb = [];
  for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
    const cl = MZ.cells[r][c], l = [];
    if (!cl.n && r > 0) l.push((r - 1) * NC + c);
    if (!cl.e && c < NC - 1) l.push(r * NC + c + 1);
    if (!cl.s && r < NR - 1) l.push((r + 1) * NC + c);
    if (!cl.w && c > 0) l.push(r * NC + c - 1);
    nb.push(l);
  }
  function cellOf(x, y) { const c = Math.min(NC - 1, Math.max(0, Math.floor(x / CS))), r = Math.min(NR - 1, Math.max(0, Math.floor(y / CS))); return r * NC + c; }
  function ctr(i) { return [(i % NC) * CS + CS / 2, Math.floor(i / NC) * CS + CS / 2]; }
  function depth(i) { const r = Math.floor(i / NC), c = i % NC; return Math.min(r, c, NR - 1 - r, NC - 1 - c); }
  function ringsAt(t) { return t < K.ZONE_START ? 0 : Math.min(K.ZONE_MAX_RING, 1 + Math.floor((t - K.ZONE_START) / K.ZONE_STEP)); }
  function bfs(src, blk) {
    const d = new Int16Array(NCELL).fill(999); d[src] = 0; const q = [src];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const n of nb[u]) if (d[n] > d[u] + 1) { d[n] = d[u] + 1; if (!(blk && blk[n])) q.push(n); }
    }
    return d;
  }
  function norm(a) { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function simB(x, y, vx, vy, g, n, out) {
    for (let t = 0; t < n; t++) {
      for (let h = 0; h < 2; h++) {
        x += vx / 2; if (bl(g, x, y)) { x -= vx / 2; vx = -vx; }
        y += vy / 2; if (bl(g, x, y)) { y -= vy / 2; vy = -vy; }
      }
      out[2 * t] = x; out[2 * t + 1] = y;
    }
  }
  const PREF = { rocket: 3, laser: 3, burst: 2, shotgun: 2.2, mine: 1.2, missile: 0.8 };
  const prev = {}, prevW = {}, vel = {};
  let sus = [], den = -1, denT = -999, aim = null, lastScan = -99, stuckN = 0, escape = 0, escTurn = 1, lastPos = null, mineEnt = -1;

  function shotEval(px, py, a, spd, rad, g, n, tg) {
    const c = Math.cos(a), s = Math.sin(a);
    let x = px + c * (TR + rad + 1), y = py + s * (TR + rad + 1);
    if (bl(g, x, y)) return { self: 1 };
    let vx = c * spd, vy = s * spd; const hr = TR + rad, sr = (hr + 7) * (hr + 7), er = (hr - 1) * (hr - 1);
    for (let t = 1; t <= n; t++) {
      for (let h = 0; h < 2; h++) {
        x += vx / 2; if (bl(g, x, y)) { x -= vx / 2; vx = -vx; }
        y += vy / 2; if (bl(g, x, y)) { y -= vy / 2; vy = -vy; }
      }
      if (t >= 6) { const dx = x - px, dy = y - py; if (dx * dx + dy * dy < sr) return { self: 1 }; }
      const k = Math.min(t, 20);
      for (const e of tg) {
        const dx = x - (e.x + e.vx * k), dy = y - (e.y + e.vy * k);
        if (dx * dx + dy * dy < er) return { t, x, y, id: e.id };
      }
    }
    return null;
  }
  function laserEval(px, py, a, tg) {
    let c = Math.cos(a), s = Math.sin(a), x = px + c * (TR + 1), y = py + s * (TR + 1);
    if (bl(gL, x, y)) return null;
    let dx = c * 2, dy = s * 2, len = 0, b = 0;
    while (len < 480) {
      let bo = false;
      x += dx; if (bl(gL, x, y)) { x -= dx; dx = -dx; bo = true; }
      y += dy; if (bl(gL, x, y)) { y -= dy; dy = -dy; bo = true; }
      if (bo && ++b > 3) break;
      len += 2;
      for (const e of tg) if (Math.hypot(x - e.x - e.vx, y - e.y - e.vy) < TR - 1.5) return { id: e.id };
      if (b > 0 && Math.hypot(x - px, y - py) < TR + 3) return { self: 1 };
    }
    return null;
  }
  function rocketEval(px, py, a, tg) {
    const c = Math.cos(a), s = Math.sin(a);
    for (const e of tg) {
      let al = (e.x - px) * c + (e.y - py) * s; if (al < 20) continue;
      const t = al / K.ROCKET_SPEED, ex = e.x + e.vx * t, ey = e.y + e.vy * t;
      al = (ex - px) * c + (ey - py) * s; if (al < 20) continue;
      if (Math.abs((ex - px) * s - (ey - py) * c) < TR - 1) return { id: e.id };
    }
    return null;
  }
  function shotgunEval(px, py, a, tg) {
    let hits = 0;
    for (let i = 0; i < 7; i++) {
      const r = shotEval(px, py, a - 0.3 + 0.1 * i, K.PELLET_SPEED, K.PELLET_R, gP, 90, tg);
      if (r && r.self) return 0;
      if (r) hits++;
    }
    return hits;
  }

  return {
    tick(obs) {
      const me = obs.self, T = obs.tick, myId = me.id;
      for (const e of obs.tanks) {
        if (e.id === myId) continue;
        const p = prev[e.id];
        if (p && e.alive) { const v = vel[e.id] || { x: 0, y: 0 }; v.x = v.x * 0.5 + (e.x - p.x) * 0.5; v.y = v.y * 0.5 + (e.y - p.y) * 0.5; vel[e.id] = v; }
        if (prevW[e.id] === 'mine' && e.weapon === null && e.alive) sus.push({ x: e.x, y: e.y, until: T + 1500, arm: T + 80 });
        prev[e.id] = { x: e.x, y: e.y }; prevW[e.id] = e.weapon;
      }
      sus = sus.filter(s => s.until > T);
      const idle = { move: 0, turn: 0, fire: false, special: false };
      if (me.frozen) return idle;
      const enemies = obs.enemies.filter(e => e.alive).map(e => ({ id: e.id, x: e.x, y: e.y, angle: e.angle, weapon: e.weapon, frozen: e.frozen, vx: e.frozen ? 0 : (vel[e.id] || { x: 0 }).x, vy: e.frozen ? 0 : (vel[e.id] || { y: 0 }).y }));
      // hazards (mines)
      const hz = [], blocked = new Uint8Array(NCELL);
      for (const s of sus) hz.push({ x: s.x, y: s.y, r: 33, from: Math.max(0, s.arm - T) });
      for (const m of obs.mines || []) hz.push({ x: m.x, y: m.y, r: 33, from: m.armed ? 0 : m.armsIn });
      for (const h of hz) blocked[cellOf(h.x, h.y)] = 1;
      const myCell = cellOf(me.x, me.y), dMe = bfs(myCell, null), eD = {};
      let nE = null, nEd = 999;
      for (const e of enemies) { eD[e.id] = bfs(cellOf(e.x, e.y), null); const d = eD[e.id][myCell]; if (d < nEd) { nEd = d; nE = e; } }
      // den selection
      if (T - denT >= 60 || den < 0 || depth(den) < ringsAt(T + 400)) {
        const req = ringsAt(T + 700); let best = -1, bs = -1e9;
        for (let i = 0; i < NCELL; i++) {
          if (depth(i) < req || dMe[i] >= 999) continue;
          let md = 99; for (const e of enemies) md = Math.min(md, eD[e.id][i]);
          const deg = nb[i].length;
          const s = Math.min(md, 6) - dMe[i] * 0.35 + (deg === 1 ? 1.5 : deg === 2 ? 0.6 : 0) + (i === den ? 1.5 : 0) - (blocked[i] ? 5 : 0);
          if (s > bs) { bs = s; best = i; }
        }
        if (best >= 0) den = best; denT = T;
      }
      // goal selection
      let goal = den, gp = ctr(den), atDen = true;
      if (me.weapon !== 'mine') mineEnt = -1;
      if (me.weapon === 'mine' && mineEnt < 0 && myCell === den && nE && !blocked[den]) {
        const dn = eD[nE.id]; let ent = -1;
        for (const n of nb[den]) if (ent < 0 || dn[n] < dn[ent]) ent = n;
        if (ent >= 0 && depth(ent) >= ringsAt(T + 400) && (nb[den].length >= 2 || depth(den) >= ringsAt(T + 1700))) mineEnt = ent;
      }
      if (mineEnt >= 0) { goal = mineEnt; gp = ctr(mineEnt); atDen = false; }
      else if (!me.weapon) {
        let bs = 0, bp = null;
        for (const p of obs.pickups) {
          const pc = cellOf(p.x, p.y), md = dMe[pc];
          if (md > 6 || md >= 999 || blocked[pc] || depth(pc) < ringsAt(T + md * 45 + 200)) continue;
          let ed = 99; for (const e of enemies) if (!e.weapon) ed = Math.min(ed, eD[e.id][pc]);
          if (md >= ed) continue;
          const s = (PREF[p.type] || 1) * 2 - md;
          if (s > bs) { bs = s; bp = p; }
        }
        if (bp) { goal = cellOf(bp.x, bp.y); gp = [bp.x, bp.y]; atDen = false; }
      }
      let dGoal = bfs(goal, blocked);
      if (dGoal[myCell] >= 999) dGoal = bfs(goal, null);
      // nav waypoint
      let tx = gp[0], ty = gp[1];
      if (myCell !== goal) {
        let nx = -1;
        for (const n of nb[myCell]) if (dGoal[n] < dGoal[myCell] && (nx < 0 || dGoal[n] < dGoal[nx])) nx = n;
        if (nx >= 0) {
          const [cx, cy] = ctr(myCell), [ax, ay] = ctr(nx);
          if (ax !== cx) { if (Math.abs(me.y - cy) > 8) { tx = me.x + Math.sign(ax - cx) * 14; ty = cy; } else { tx = ax; ty = ay; } }
          else { if (Math.abs(me.x - cx) > 8) { tx = cx; ty = me.y + Math.sign(ay - cy) * 14; } else { tx = ax; ty = ay; } }
        }
      }
      function steer(x, y) {
        const dx = x - me.x, dy = y - me.y, d = Math.hypot(dx, dy), da = norm(Math.atan2(dy, dx) - me.angle);
        if (d < 40 && Math.abs(da) > 2.3) { const db = norm(da + PI); return { m: Math.abs(db) < 0.4 ? -1 : 0, t: clamp(db / TURN, -1, 1) }; }
        let m = Math.abs(da) < 0.3 ? 1 : Math.abs(da) < 0.9 ? 0.35 : 0;
        if (d < 8) m *= d / 8;
        return { m, t: clamp(da / TURN, -1, 1) };
      }
      let nav;
      const gd = Math.hypot(gp[0] - me.x, gp[1] - me.y);
      if (myCell === goal && gd < 5) {
        let fa = me.angle;
        if (nE) { const dn = eD[nE.id]; let bn = -1; for (const n of nb[myCell]) if (bn < 0 || dn[n] < dn[bn]) bn = n; if (bn >= 0) { const c = ctr(bn); fa = Math.atan2(c[1] - me.y, c[0] - me.x); } }
        nav = { m: 0, t: clamp(norm(fa - me.angle) / TURN, -1, 1) };
      } else nav = steer(tx, ty);
      // targets
      const tg = enemies.filter(e => Math.hypot(e.x - me.x, e.y - me.y) < 460);
      const tgFar = enemies.filter(e => Math.hypot(e.x - me.x, e.y - me.y) < 650);
      // aim scan
      if (T - lastScan >= 3) {
        lastScan = T; aim = null;
        const w = me.weapon;
        if (w === 'rocket' && tgFar.length) {
          let bs = 1e9;
          for (const e of tgFar) {
            let ex = e.x, ey = e.y;
            for (let i = 0; i < 2; i++) { const t = Math.hypot(ex - me.x, ey - me.y) / K.ROCKET_SPEED; ex = e.x + e.vx * t; ey = e.y + e.vy * t; }
            const a = Math.atan2(ey - me.y, ex - me.x), tt = Math.abs(norm(a - me.angle)) / TURN;
            if (tt < bs) { bs = tt; aim = { a }; }
          }
        } else if (w === 'laser' && tg.length) {
          let bs = 1e9;
          for (let i = 0; i < 90; i++) {
            const a = norm(me.angle + (i - 45) * 2 * PI / 90), r = laserEval(me.x, me.y, a, tg);
            if (r && !r.self) { const tt = Math.abs(norm(a - me.angle)) / TURN; if (tt < bs) { bs = tt; aim = { a }; } }
          }
        } else if (w === 'missile' && nE && nEd <= 4) {
          const dn = eD[nE.id]; let bn = -1;
          for (const n of nb[myCell]) if (dn[n] < dn[myCell] && (bn < 0 || dn[n] < dn[bn])) bn = n;
          if (bn >= 0) { const c = ctr(bn); aim = { a: Math.atan2(c[1] - me.y, c[0] - me.x), missile: 1 }; }
        }
        if (!aim && tg.length) {
          let bs = 1e9;
          const burst = w === 'burst';
          for (let i = 0; i < 48; i++) {
            const a = norm(me.angle + (i - 24) * 2 * PI / 48), tt = Math.abs(norm(a - me.angle)) / TURN;
            if (tt > 40) continue;
            if (me.shellsLive < 4) {
              const r = shotEval(me.x, me.y, a, K.SHELL_SPEED, K.SHELL_R, gS, 150, tg);
              if (r && !r.self) { const s = tt + r.t * 0.5; if (s < bs) { bs = s; aim = { a }; } }
            }
            if (burst) {
              const r = shotEval(me.x, me.y, a, K.BURST_SPEED, K.BURST_R, gB, 290, tg);
              if (r && !r.self && Math.hypot(r.x - me.x, r.y - me.y) > 180) { const s = tt + r.t * 0.3 - 5; if (s < bs) { bs = s; aim = { a }; } }
            }
          }
        }
      }
      // threats
      const thr = [];
      function addThr(p, r, s, e, w) {
        let near = false;
        for (let t = s; t < e; t++) { if (Math.abs(p[2 * t] - me.x) < 160 && Math.abs(p[2 * t + 1] - me.y) < 160) { near = true; break; } }
        if (near) thr.push({ p, r, s, e, w });
      }
      for (const s of obs.shells) {
        const r = s.kind === 'pellet' ? K.PELLET_R : s.kind === 'burst' ? K.BURST_R : K.SHELL_R;
        const g = s.kind === 'pellet' ? gP : s.kind === 'burst' ? gB : gS;
        const p = new Float32Array(2 * HZ); simB(s.x, s.y, s.vx, s.vy, g, HZ, p);
        const st = s.owner === myId ? Math.max(0, 6 - s.age) : 0, en = Math.min(HZ, s.ttl);
        addThr(p, r, st, en, 1);
        if (s.kind === 'burst' && s.ttl < HZ) {
          const q = new Float32Array(2 * HZ), ex = p[2 * Math.max(0, s.ttl - 1)], ey = p[2 * Math.max(0, s.ttl - 1) + 1];
          for (let t = 0; t < HZ; t++) { q[2 * t] = ex; q[2 * t + 1] = ey; }
          addThr(q, 75, s.ttl, Math.min(HZ, s.ttl + 30), 1);
        }
      }
      for (const r of obs.rockets) {
        const p = new Float32Array(2 * HZ);
        for (let t = 0; t < HZ; t++) { p[2 * t] = r.x + r.vx * (t + 1); p[2 * t + 1] = r.y + r.vy * (t + 1); }
        addThr(p, K.ROCKET_R, r.owner === myId ? Math.max(0, 8 - r.age) : 0, HZ, 1);
      }
      for (const f of obs.fragments) {
        const p = new Float32Array(2 * HZ);
        for (let t = 0; t < HZ; t++) { p[2 * t] = f.x + f.vx * (t + 1); p[2 * t + 1] = f.y + f.vy * (t + 1); }
        addThr(p, K.FRAG_R, 0, Math.min(HZ, f.ttl), 1);
      }
      for (const m of obs.missiles) {
        const p = new Float32Array(2 * HZ); let x = m.x, y = m.y, a = m.angle, end = HZ;
        const chase = m.target === myId;
        for (let t = 0; t < HZ; t++) {
          if (chase) { const da = norm(Math.atan2(me.y - y, me.x - x) - a); a += clamp(da, -K.MISSILE_TURN, K.MISSILE_TURN); }
          x += Math.cos(a) * m.speed; y += Math.sin(a) * m.speed;
          if (bl(gM, x, y)) { end = t; for (; t < HZ; t++) { p[2 * t] = -999; p[2 * t + 1] = -999; } break; }
          p[2 * t] = x; p[2 * t + 1] = y;
        }
        const st = m.owner === myId ? Math.max(0, K.MISSILE_GRACE - m.age) : 0;
        addThr(p, K.MISSILE_R + 2, st, Math.min(end, m.ttl), 1);
      }
      for (const e of enemies) {
        if (e.frozen || Math.hypot(e.x - me.x, e.y - me.y) > 320) continue;
        const c = Math.cos(e.angle), s = Math.sin(e.angle), sx = e.x + c * (TR + 4), sy = e.y + s * (TR + 4);
        if (bl(gS, sx, sy)) continue;
        const p = new Float32Array(2 * HZ); simB(sx, sy, c * K.SHELL_SPEED, s * K.SHELL_SPEED, gS, HZ, p);
        addThr(p, K.SHELL_R, 0, HZ, e.weapon === 'laser' || e.weapon === 'shotgun' ? 0.6 : 0.25);
      }
      function evalPlan(m, tu, k) {
        let x = me.x, y = me.y, a = me.angle, pen = 0;
        const hit = new Uint8Array(thr.length);
        for (let t = 0; t < HZ; t++) {
          a += (t < k ? tu : 0) * TURN;
          const sp = m >= 0 ? m * K.TANK_SPEED : m * K.TANK_REVERSE;
          const nx = x + Math.cos(a) * sp; if (!bl(gT, nx, y)) x = nx;
          const ny = y + Math.sin(a) * sp; if (!bl(gT, x, ny)) y = ny;
          for (let i = 0; i < thr.length; i++) {
            const th = thr[i]; if (hit[i] || t < th.s || t >= th.e) continue;
            const d = Math.hypot(th.p[2 * t] - x, th.p[2 * t + 1] - y) - TR - th.r;
            if (d < 1.5) { hit[i] = 1; pen += th.w * 1000 * (HZ + 10 - t) / HZ; }
            else if (d < 12) pen += th.w * (12 - d) * 0.3;
          }
          for (const h of hz) if (t >= h.from && Math.hypot(h.x - x, h.y - y) < h.r) pen += 40;
          if (t % 3 === 0 && ringsAt(T + t + 1) > depth(cellOf(x, y))) pen += 200;
        }
        const c = cellOf(x, y);
        pen += 0.03 * ((dGoal[c] < 999 ? dGoal[c] : 20) * 64 + Math.hypot(x - tx, y - ty));
        return { pen, m, t: tu };
      }
      // desired action
      let des = nav;
      if (aim) {
        const da = norm(aim.a - me.angle);
        if (Math.abs(da) / TURN < 30) des = { m: 0, t: clamp(da / TURN, -1, 1) };
      }
      if (escape > 0) { escape--; des = { m: -1, t: escTurn }; }
      const kd = Math.max(1, Math.min(HZ, Math.ceil(Math.abs(des.t) * 30)));
      const base = evalPlan(des.m, des.t, kd);
      let act = des;
      const baseNav = 0.03 * ((dGoal[myCell] < 999 ? dGoal[myCell] : 20) * 64 + Math.hypot(me.x - tx, me.y - ty));
      if (base.pen - baseNav > 3) {
        let best = base;
        for (const m of [1, 0, -1]) for (const tu of [-1, 0, 1]) for (const k of [8, 25, HZ]) {
          if (tu === 0 && k !== HZ) continue;
          const r = evalPlan(m, tu, k); if (r.pen < best.pen) best = r;
        }
        act = { m: best.m, t: best.t };
      }
      // stuck detection
      if (lastPos && Math.abs(act.m) > 0.3 && Math.hypot(me.x - lastPos.x, me.y - lastPos.y) < 0.15) { if (++stuckN > 40) { stuckN = 0; escape = 25; escTurn = Math.random() < 0.5 ? -1 : 1; } } else stuckN = 0;
      lastPos = { x: me.x, y: me.y };
      // post-move pose
      const na = me.angle + clamp(act.t, -1, 1) * TURN;
      const sp = act.m >= 0 ? act.m * K.TANK_SPEED : act.m * K.TANK_REVERSE;
      let px = me.x + Math.cos(na) * sp, py = me.y;
      if (bl(gT, px, py)) px = me.x;
      py = me.y + Math.sin(na) * sp; if (bl(gT, px, py)) py = me.y;
      let fire = false, special = false;
      if (tg.length && me.shellsLive < 4) {
        const r = shotEval(px, py, na, K.SHELL_SPEED, K.SHELL_R, gS, 150, tg);
        if (r && !r.self) fire = true;
      }
      const w = me.weapon;
      if (w === 'rocket' && tgFar.length) { if (rocketEval(px, py, na, tgFar)) special = true; }
      else if (w === 'laser' && tg.length) { const r = laserEval(px, py, na, tg); if (r && !r.self) special = true; }
      else if (w === 'shotgun' && tg.length) {
        const h = shotgunEval(px, py, na, tg);
        if (h >= 2 || (h >= 1 && nE && Math.hypot(nE.x - me.x, nE.y - me.y) < 200)) special = true;
      } else if (w === 'burst' && tg.length) {
        const r = shotEval(px, py, na, K.BURST_SPEED, K.BURST_R, gB, 290, tg);
        if (r && !r.self && Math.hypot(r.x - px, r.y - py) > 180) special = true;
      } else if (w === 'mine') {
        if (mineEnt >= 0 && myCell === mineEnt) { const c = ctr(mineEnt); if (Math.hypot(c[0] - me.x, c[1] - me.y) < 12) { special = true; mineEnt = -1; } }
      } else if (w === 'missile' && aim && aim.missile && nEd <= 4) {
        const c = ctr(myCell);
        if (Math.abs(norm(aim.a - na)) < 0.12 && Math.hypot(c[0] - px, c[1] - py) < 12 && thr.length === 0) special = true;
      }
      if (special && fire && (w === 'shotgun' || w === 'burst')) fire = false;
      return { move: act.m, turn: act.t, fire, special };
    },
  };
}
