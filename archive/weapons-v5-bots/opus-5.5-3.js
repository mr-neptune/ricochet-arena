// Box Raider by claude-opus-5-5
// An aggressive hunter. It races to any weapon box it can reach first, chases the nearest enemy along maze paths, and searches angles for direct and ricochet shots. Each weapon fires only when it is likely to hit: a simulated beam or shell for the laser, shotgun and burst, a lead-angle check for the rocket, a close-range check for the missile, and corridor placement for mines. Every tick it simulates all incoming projectiles against several movement plans and dodges.
function makeBot(info) {
  const C = info.constants, MZ = info.maze;
  const W = MZ.width, H = MZ.height, CS = MZ.cell, COLS = MZ.cols, ROWS = MZ.rows;
  const TR = C.TANK_R, TURN = C.TURN_RATE, PI = Math.PI, N = COLS * ROWS;
  const HZ = 50;
  function mask(r) {
    const m = new Uint8Array(W * H);
    for (const w of MZ.walls) {
      const x0 = Math.max(0, Math.floor(w.x - r)), x1 = Math.min(W - 1, Math.ceil(w.x + w.w + r) - 1);
      const y0 = Math.max(0, Math.floor(w.y - r)), y1 = Math.min(H - 1, Math.ceil(w.y + w.h + r) - 1);
      for (let y = y0; y <= y1; y++) { const o = y * W; for (let x = x0; x <= x1; x++) m[o + x] = 1; }
    }
    return { m, r };
  }
  const mT = mask(TR), mS = mask(C.SHELL_R), mP = mask(C.PELLET_R), mB = mask(C.BURST_R), mM = mask(C.MISSILE_R), m0 = mask(0);
  function sol(M, x, y) {
    if (!(x >= M.r && y >= M.r && x <= W - M.r && y <= H - M.r)) return true;
    return M.m[(y | 0) * W + (x | 0)] === 1;
  }
  function bstep(p, M) {
    for (let h = 0; h < 2; h++) {
      const nx = p.x + p.vx / 2;
      if (sol(M, nx, p.y)) p.vx = -p.vx; else p.x = nx;
      const ny = p.y + p.vy / 2;
      if (sol(M, p.x, ny)) p.vy = -p.vy; else p.y = ny;
    }
  }
  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const cl = MZ.cells[r][c], i = r * COLS + c, l = [];
    if (!cl.n && r > 0) l.push(i - COLS);
    if (!cl.s && r < ROWS - 1) l.push(i + COLS);
    if (!cl.w && c > 0) l.push(i - 1);
    if (!cl.e && c < COLS - 1) l.push(i + 1);
    adj.push(l);
  }
  function cellIdx(x, y) {
    let c = Math.floor(x / CS), r = Math.floor(y / CS);
    c = Math.max(0, Math.min(COLS - 1, c)); r = Math.max(0, Math.min(ROWS - 1, r));
    return r * COLS + c;
  }
  const cx = i => (i % COLS) * CS + CS / 2, cy = i => Math.floor(i / COLS) * CS + CS / 2;
  function bfs(src, blocked) {
    const d = new Int16Array(N).fill(-1), q = [src]; d[src] = 0;
    for (let k = 0; k < q.length; k++) {
      const u = q[k];
      for (const v of adj[u]) if (d[v] < 0 && (!blocked[v] || v === src)) { d[v] = d[u] + 1; q.push(v); }
    }
    return d;
  }
  const norm = a => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const clamp = v => Math.max(-1, Math.min(1, v));
  const idle = { move: 0, turn: 0, fire: false, special: false };
  const prev = {}, vel = {};
  let T = 0, aimCache = null, stuckCnt = 0, unstuck = 0, unstuckTurn = 1, lastX = 0, lastY = 0, mineHeld = 0;
  let hitX = 0, hitY = 0;

  // returns >0 tick of enemy hit, -1 self hit, 0 none
  function shellHit(x, y, a, M, r, spd, maxT, tg, sx, sy) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const p = { x: x + ca * (TR + r + 1), y: y + sa * (TR + r + 1), vx: ca * spd, vy: sa * spd };
    if (sol(M, p.x, p.y)) { p.x = x; p.y = y; }
    const sr = (TR + r + 1) * (TR + r + 1);
    for (let t = 1; t <= maxT; t++) {
      bstep(p, M);
      if (t > C.SELF_GRACE) { const dx = p.x - sx, dy = p.y - sy; if (dx * dx + dy * dy < sr) return -1; }
      const tt = Math.min(t, 20);
      for (const e of tg) {
        const dx = p.x - (e.x + e.vx * tt), dy = p.y - (e.y + e.vy * tt), rr = TR + r - 1;
        if (dx * dx + dy * dy < rr * rr) { hitX = p.x; hitY = p.y; return t; }
      }
    }
    return 0;
  }
  function laserHit(x, y, a, tg) {
    const ca = Math.cos(a), sa = Math.sin(a);
    let px = x + ca * (TR + 3.5), py = y + sa * (TR + 3.5), dx = ca * 2, dy = sa * 2, b = 0;
    if (sol(m0, px, py)) { px = x; py = y; }
    for (let len = 0; len < C.LASER_RANGE; len += 2) {
      const nx = px + dx; if (sol(m0, nx, py)) { dx = -dx; b++; } else px = nx;
      const ny = py + dy; if (sol(m0, px, ny)) { dy = -dy; b++; } else py = ny;
      if (b > C.LASER_BOUNCES) break;
      for (const e of tg) { const ex = px - e.x, ey = py - e.y; if (ex * ex + ey * ey < (TR - 1) * (TR - 1)) return 1; }
      if (b > 0) { const ex = px - x, ey = py - y; if (ex * ex + ey * ey < (TR + 2) * (TR + 2)) return -1; }
    }
    return 0;
  }
  function buildThreats(obs, me) {
    const L = [];
    const add = (a, r) => L.push({ a, r });
    const far = (d, sp) => d > HZ * (sp + 1.6) + 40;
    for (const s of obs.shells) {
      const sp = Math.hypot(s.vx, s.vy), d = Math.hypot(s.x - me.x, s.y - me.y);
      const isB = s.kind === 'burst';
      if (far(d, sp) && !(isB && d < 400)) continue;
      const r = s.kind === 'pellet' ? C.PELLET_R : isB ? C.BURST_R : C.SHELL_R;
      const M = s.kind === 'pellet' ? mP : isB ? mB : mS;
      const grace = s.owner === me.id ? Math.max(0, C.SELF_GRACE - s.age) : 0;
      const p = { x: s.x, y: s.y, vx: s.vx, vy: s.vy }, a = new Float32Array(HZ * 2);
      let ex = -1, ey = -1;
      for (let t = 0; t < HZ; t++) {
        if (t < s.ttl) { bstep(p, M); a[2 * t] = t < grace ? 1e6 : p.x; a[2 * t + 1] = p.y; ex = p.x; ey = p.y; }
        else { a[2 * t] = 1e6; a[2 * t + 1] = 1e6; }
      }
      add(a, r);
      if (isB && s.ttl < HZ) {
        const b = new Float32Array(HZ * 2).fill(1e6);
        for (let t = s.ttl; t < Math.min(HZ, s.ttl + 40); t++) { b[2 * t] = ex; b[2 * t + 1] = ey; }
        add(b, 45);
      }
    }
    const straight = (o, r, grace, life, M) => {
      const sp = Math.hypot(o.vx, o.vy);
      if (far(Math.hypot(o.x - me.x, o.y - me.y), sp)) return;
      const a = new Float32Array(HZ * 2); let x = o.x, y = o.y, dead = false;
      for (let t = 0; t < HZ; t++) {
        x += o.vx; y += o.vy;
        if (M && sol(M, x, y)) dead = true;
        if (dead || t >= life || t < grace) { a[2 * t] = 1e6; a[2 * t + 1] = 1e6; } else { a[2 * t] = x; a[2 * t + 1] = y; }
      }
      add(a, r);
    };
    for (const k of obs.rockets) straight(k, C.ROCKET_R, k.owner === me.id ? Math.max(0, C.ROCKET_GRACE - k.age) : 0, 1e9, null);
    for (const f of obs.fragments) straight(f, C.FRAG_R, 0, f.ttl, null);
    for (const m of obs.missiles) {
      if (m.owner === me.id) continue;
      const d0 = Math.hypot(m.x - me.x, m.y - me.y);
      if (far(d0, m.speed)) continue;
      const a = new Float32Array(HZ * 2); let x = m.x, y = m.y, ang = m.angle, dead = false;
      for (let t = 0; t < HZ; t++) {
        if (m.target === me.id) { const df = norm(Math.atan2(me.y - y, me.x - x) - ang); ang += Math.max(-C.MISSILE_TURN, Math.min(C.MISSILE_TURN, df)); }
        x += Math.cos(ang) * m.speed; y += Math.sin(ang) * m.speed;
        if (sol(mM, x, y) || t >= m.ttl) dead = true;
        a[2 * t] = dead ? 1e6 : x; a[2 * t + 1] = dead ? 1e6 : y;
      }
      add(a, C.MISSILE_R + 2);
    }
    for (const m of obs.mines) {
      if (Math.hypot(m.x - me.x, m.y - me.y) > 140) continue;
      const a = new Float32Array(HZ * 2);
      for (let t = 0; t < HZ; t++) { const on = t + 1 >= m.armsIn; a[2 * t] = on ? m.x : 1e6; a[2 * t + 1] = on ? m.y : 1e6; }
      add(a, C.MINE_TRIGGER + 3 - TR);
    }
    return L;
  }
  function evalPlan(me, mv, tn, L) {
    let x = me.x, y = me.y, a = me.angle, clear = 1e9;
    for (let t = 0; t < HZ; t++) {
      a += tn * TURN;
      const sp = mv >= 0 ? mv * C.TANK_SPEED : mv * C.TANK_REVERSE;
      const nx = x + Math.cos(a) * sp, ny = y + Math.sin(a) * sp;
      if (!sol(mT, nx, ny)) { x = nx; y = ny; } else if (!sol(mT, nx, y)) x = nx; else if (!sol(mT, x, ny)) y = ny;
      for (const th of L) {
        const dx = th.a[2 * t] - x; if (dx > 120 || dx < -120) continue;
        const dy = th.a[2 * t + 1] - y; if (dy > 120 || dy < -120) continue;
        const d = Math.sqrt(dx * dx + dy * dy) - TR - th.r;
        if (d < 2.5) return { hit: t, clear: d };
        const w = d + t * 0.3;
        if (w < clear) clear = w;
      }
    }
    return { hit: HZ, clear };
  }

  return {
    tick(obs) {
      T++;
      const me = obs.self;
      const enemies = obs.enemies.filter(e => e.alive);
      for (const e of enemies) {
        const p = prev[e.id];
        let vx = 0, vy = 0;
        if (p) { vx = e.x - p.x; vy = e.y - p.y; const s = Math.hypot(vx, vy); if (s > 1.7) { vx = 0; vy = 0; } }
        vel[e.id] = { vx, vy }; prev[e.id] = { x: e.x, y: e.y };
      }
      if (me.frozen) return idle;
      if (me.weapon === 'mine') mineHeld++; else mineHeld = 0;
      const myCell = cellIdx(me.x, me.y);
      const blocked = new Uint8Array(N);
      for (const m of obs.mines) { const c = cellIdx(m.x, m.y); if (c !== myCell) blocked[c] = 1; }
      const dMe = bfs(myCell, blocked);
      const tgAll = enemies.map(e => ({ x: e.x, y: e.y, vx: vel[e.id].vx, vy: vel[e.id].vy, id: e.id, d: Math.hypot(e.x - me.x, e.y - me.y), cell: cellIdx(e.x, e.y) }));
      tgAll.sort((a, b) => a.d - b.d);
      const near = tgAll.filter(e => e.d < 520).slice(0, 4);
      let hunt = null, huntD = 1e9;
      for (const e of tgAll) { const d = dMe[e.cell]; if (d >= 0 && d < huntD) { huntD = d; hunt = e; } }
      // goal: boxes first
      let goal = null, best = 1e9;
      if (!me.weapon) {
        for (const p of obs.pickups) {
          const pc = cellIdx(p.x, p.y), md = dMe[pc];
          if (md < 0 || md > 12) continue;
          const dp = bfs(pc, blocked); let em = 1e9;
          for (const e of tgAll) { const dd = dp[e.cell]; if (dd >= 0 && dd < em) em = dd; }
          if (md <= em && md < best) { best = md; goal = { x: p.x, y: p.y }; }
        }
      }
      const boxGoal = !!goal;
      if (!goal && hunt) goal = { x: hunt.x, y: hunt.y };
      // aiming
      let aim = null;
      if (near.length) {
        if (me.weapon === 'rocket') {
          const t = near[0], lt = t.d / C.ROCKET_SPEED;
          const ax = t.x + t.vx * lt, ay = t.y + t.vy * lt;
          if (t.d < 420) aim = { a: Math.atan2(ay - me.y, ax - me.x), cost: 0 };
        } else if (T % 3 === 0 || !aimCache) {
          aimCache = null;
          const laser = me.weapon === 'laser';
          const canShoot = me.shellsLive < 5 || me.weapon === 'burst' || me.weapon === 'shotgun';
          if (laser || canShoot) {
            let bc = 1e9, ba = 0;
            for (let k = 0; k < 72; k++) {
              const a = -PI + k * PI / 36;
              const turnT = Math.abs(norm(a - me.angle)) / TURN;
              if (turnT > bc) continue;
              let c;
              if (laser) { c = laserHit(me.x, me.y, a, near) > 0 ? turnT : 1e9; }
              else { const r = shellHit(me.x, me.y, a, mS, C.SHELL_R, C.SHELL_SPEED, 130, near, me.x, me.y); c = r > 0 ? turnT + r * 0.8 : 1e9; }
              if (c < bc) { bc = c; ba = a; }
            }
            if (bc < 150) aimCache = { a: ba, cost: bc };
          }
        }
        if (me.weapon !== 'rocket') aim = aimCache;
      } else aimCache = null;
      // base action
      let mv = 0, tn = 0;
      if (aim && !(boxGoal && best <= 2) && aim.cost < 150) {
        const df = norm(aim.a - me.angle); tn = clamp(df / TURN); mv = 0;
      } else if (goal) {
        const gc = cellIdx(goal.x, goal.y);
        let tx = goal.x, ty = goal.y;
        if (gc !== myCell) {
          const dG = bfs(gc, blocked);
          if (dG[myCell] > 0) for (const n of adj[myCell]) if (dG[n] === dG[myCell] - 1 && (!blocked[n] || n === gc)) { tx = cx(n); ty = cy(n); break; }
          const lx = cx(myCell), ly = cy(myCell);
          if (Math.abs(tx - lx) < 1 && Math.abs(me.x - lx) > 10) tx = lx;
          if (Math.abs(ty - ly) < 1 && Math.abs(me.y - ly) > 10) ty = ly;
        }
        const df = norm(Math.atan2(ty - me.y, tx - me.x) - me.angle);
        tn = clamp(df / TURN);
        mv = Math.abs(df) < 0.4 ? 1 : Math.abs(df) < 1.0 ? 0.4 : 0;
        if (!boxGoal && hunt && hunt.d < 70) mv = Math.min(mv, 0.3);
      } else { tn = 0.4; }
      // stuck handling
      if (unstuck > 0) { unstuck--; mv = -1; tn = unstuckTurn; }
      else if (mv > 0.5 && Math.hypot(me.x - lastX, me.y - lastY) < 0.3) {
        if (++stuckCnt > 30) { unstuck = 25; stuckCnt = 0; unstuckTurn = Math.random() < 0.5 ? -1 : 1; }
      } else stuckCnt = 0;
      lastX = me.x; lastY = me.y;
      // dodge
      const L = buildThreats(obs, me);
      let safeStill = true;
      if (L.length) {
        const base = evalPlan(me, mv, tn, L);
        const still = evalPlan(me, 0, 0, L);
        safeStill = still.hit >= HZ && still.clear > 10;
        if (base.hit < HZ || base.clear < 5) {
          let bp = base, bm = mv, bt = tn;
          for (const m of [1, 0, -1]) for (const t of [-1, 0, 1]) {
            const r = evalPlan(me, m, t, L);
            if (r.hit > bp.hit || (r.hit === bp.hit && r.clear > bp.clear + 0.5)) { bp = r; bm = m; bt = t; }
          }
          mv = bm; tn = bt;
        }
      }
      // fire decisions on next pose
      const na = me.angle + tn * TURN;
      const sp = mv >= 0 ? mv * C.TANK_SPEED : mv * C.TANK_REVERSE;
      let nx = me.x + Math.cos(na) * sp, ny = me.y + Math.sin(na) * sp;
      if (sol(mT, nx, ny)) { nx = me.x; ny = me.y; }
      let fire = false, special = false;
      if (near.length && me.shellsLive < C.MAX_SHELLS && me.cooldown <= 1) {
        if (shellHit(nx, ny, na, mS, C.SHELL_R, C.SHELL_SPEED, 140, near, nx, ny) > 0) fire = true;
      }
      const w = me.weapon;
      if (w && near.length) {
        if (w === 'laser') special = laserHit(nx, ny, na, near) > 0;
        else if (w === 'rocket') {
          const t = near[0];
          if (t.d < 420 && t.d > 25) {
            const lt = t.d / C.ROCKET_SPEED, ax = t.x + t.vx * lt, ay = t.y + t.vy * lt;
            const df = Math.abs(norm(Math.atan2(ay - ny, ax - nx) - na));
            if (df < Math.atan2(TR - 3, t.d)) special = true;
          }
        } else if (w === 'shotgun') {
          let hits = 0, self = 0;
          for (let i = 0; i < C.PELLETS; i++) {
            const a = na + (i / (C.PELLETS - 1) - 0.5) * C.PELLET_SPREAD;
            const r = shellHit(nx, ny, a, mP, C.PELLET_R, C.PELLET_SPEED, 100, near, nx, ny);
            if (r > 0) hits++; else if (r < 0) self++;
          }
          if (self === 0 && (hits >= 2 || (hits >= 1 && near[0].d < 130))) special = true;
        } else if (w === 'burst') {
          const r = shellHit(nx, ny, na, mB, C.BURST_R, C.BURST_SPEED, 200, near, nx, ny);
          if (r > 0 && Math.hypot(hitX - nx, hitY - ny) > 150) special = true;
        }
      }
      if (w === 'missile' && hunt && huntD <= 3 && safeStill) {
        let clearAhead = true;
        for (let d = TR + 4; d < 40; d += 4) if (sol(mM, me.x + Math.cos(me.angle) * d, me.y + Math.sin(me.angle) * d)) { clearAhead = false; break; }
        if (clearAhead) { special = true; mv = 0; tn = 0; fire = false; }
      }
      if (w === 'mine' && adj[myCell].length === 2) {
        if ((hunt && huntD >= 2 && huntD <= 5) || mineHeld > 1500) special = true;
      }
      return { move: mv, turn: tn, fire, special };
    },
  };
}
