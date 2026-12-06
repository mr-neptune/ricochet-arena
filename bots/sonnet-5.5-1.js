// Slippery Sniper by claude-sonnet-5-5
// A survival-first dodger that forecasts bouncing shells, takes safe bank shots, grabs nearby weapons and hunts once the field thins. It now uses a wall bitmap, cached globals, reused buffers and a time budget to stay within the tick limit.
function makeBot(info) {
  // cache globals: global lookups are very slow inside sandboxed contexts
  const floor = Math.floor, ceil = Math.ceil, sqrt = Math.sqrt, cos = Math.cos, sin = Math.sin,
    atan2 = Math.atan2, abs = Math.abs, min = Math.min, max = Math.max;
  const D = typeof Date !== 'undefined' ? Date : null;
  const clock = () => D ? D.now() : 0;
  const C = info.constants, M = info.maze;
  const COLS = M.cols, ROWS = M.rows, CS = M.cell, N = COLS * ROWS, W = M.width, HT = M.height;
  const R = C.TANK_R || 11, TR = C.TURN_RATE || 0.065, FS = C.TANK_SPEED || 1.6, RS = C.TANK_REVERSE || 1;
  const SS = C.SHELL_SPEED || 3.2, SR = C.SHELL_R || 2.5;
  const H = 48, SW = 11;

  // wall bitmap at half-pixel resolution, one bit per projectile radius
  const BW = W * 2, BH = HT * 2, bm = new Uint8Array(BW * BH);
  const RAD = [0, 1, 1.5, 2.5, 4, 5];
  for (const w of M.walls) for (let k = 0; k < 6; k++) {
    const r = RAD[k], bit = 1 << k;
    const x0 = max(0, floor((w.x - r) * 2)), x1 = min(BW, ceil((w.x + w.w + r) * 2));
    const y0 = max(0, floor((w.y - r) * 2)), y1 = min(BH, ceil((w.y + w.h + r) * 2));
    for (let y = y0; y < y1; y++) for (let x = x0, o = y * BW; x < x1; x++) bm[o + x] |= bit;
  }
  const B0 = 1, B1 = 2, BP = 4, BS = 8, B4 = 16, B5 = 32;
  function inWall(x, y, bit) {
    if (!(x >= 0 && y >= 0 && x < W && y < HT)) return true;
    return (bm[((y * 2) | 0) * BW + ((x * 2) | 0)] & bit) !== 0;
  }

  const colOf = x => x <= 0 ? 0 : x >= W ? COLS - 1 : (x / CS) | 0;
  const rowOf = y => y <= 0 ? 0 : y >= HT ? ROWS - 1 : (y / CS) | 0;
  const cellOf = (x, y) => rowOf(y) * COLS + colOf(x);
  const cx = i => (i % COLS + 0.5) * CS;
  const cy = i => (floor(i / COLS) + 0.5) * CS;
  const grid = [], nb = [];
  for (let i = 0; i < N; i++) {
    const c = i % COLS, r = floor(i / COLS), w = M.cells[r][c], l = [];
    grid.push(M.walls.filter(q => q.x < (c + 1) * CS + 14 && q.x + q.w > c * CS - 14 &&
      q.y < (r + 1) * CS + 14 && q.y + q.h > r * CS - 14));
    if (!w.n && r > 0) l.push(i - COLS);
    if (!w.s && r < ROWS - 1) l.push(i + COLS);
    if (!w.w && c > 0) l.push(i - 1);
    if (!w.e && c < COLS - 1) l.push(i + 1);
    nb.push(l);
  }
  function bfs(src, blocked) {
    const d = new Int16Array(N).fill(999), par = new Int16Array(N).fill(-1), q = [src];
    d[src] = 0;
    for (let h = 0; h < q.length; h++) {
      const u = q[h], l = nb[u];
      for (let i = 0; i < l.length; i++) {
        const v = l[i];
        if (d[v] !== 999 || (blocked && blocked[v])) continue;
        d[v] = d[u] + 1; par[v] = u; q.push(v);
      }
    }
    return { d, par };
  }
  const all = [];
  for (let i = 0; i < N; i++) all.push(bfs(i, null));

  let PX = 0, PY = 0, PA = 0;
  function stepTank(x, y, a, move, turn) {
    a += turn * TR;
    if (move !== 0) {
      const sp = move > 0 ? move * FS : move * RS;
      x += cos(a) * sp; y += sin(a) * sp;
      const lx = x % CS, ly = y % CS;
      if (lx < 13 || lx > CS - 13 || ly < 13 || ly > CS - 13) {
        const l = grid[cellOf(x, y)];
        for (let i = 0; i < l.length; i++) {
          const w = l[i];
          const qx = x < w.x ? w.x : x > w.x + w.w ? w.x + w.w : x;
          const qy = y < w.y ? w.y : y > w.y + w.h ? w.y + w.h : y;
          const dx = x - qx, dy = y - qy, d2 = dx * dx + dy * dy;
          if (d2 < R * R && d2 > 1e-9) {
            const d = sqrt(d2);
            x = qx + dx / d * R; y = qy + dy / d * R;
          }
        }
      }
    }
    PX = x; PY = y; PA = a;
  }

  const wrap = a => a > 3.141592653589793 ? a - 6.283185307179586 : a < -3.141592653589793 ? a + 6.283185307179586 : a;
  const dist = (ax, ay, bx, by) => sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

  function stepMissile(m, tx, ty) {
    const a = cellOf(m.x, m.y), b = cellOf(tx, ty);
    let gx = tx, gy = ty;
    if (a !== b) {
      const n = all[b].par[a];
      if (n >= 0) { gx = cx(n); gy = cy(n); }
    }
    let d = wrap(atan2(gy - m.y, gx - m.x) - m.a);
    d = d > 0.12 ? 0.12 : d < -0.12 ? -0.12 : d;
    m.a = wrap(m.a + d);
    m.x += cos(m.a) * m.speed; m.y += sin(m.a) * m.speed;
    return !inWall(m.x, m.y, B1);
  }
  const copyM = m => ({ x: m.x, y: m.y, a: m.a, speed: m.speed, ttl: m.ttl, grace: m.grace, gone: m.gone });

  const vx_ = new Float64Array(16), vy_ = new Float64Array(16), lx_ = new Float64Array(16), ly_ = new Float64Array(16);
  const seen = [], prevW = [];
  let suspects = [], goalCell = -1, goalAt = 0, mineSince = -1, lastBest = 0, aimAng = null;

  let QX = 0, QY = 0;
  function predict(e, t) {
    const k = t < 16 ? t : 16;
    QX = e.x + vx_[e.id] * k; QY = e.y + vy_[e.id] * k;
    if (inWall(QX, QY, B5)) { QX = e.x; QY = e.y; }
  }

  // bouncing shot simulation, stops at first enemy or self hit
  const sbuf = new Float64Array(400);
  let sHit = 0, sSelf = 0, sX = 0, sY = 0, sLen = 0;
  function shot(ox, oy, ang, speed, r, bit, n, enemies, slack) {
    let x = ox + cos(ang) * (R + r + 1), y = oy + sin(ang) * (R + r + 1);
    if (inWall(x, y, bit)) { x = ox; y = oy; }
    let hx = cos(ang) * speed / 2, hy = sin(ang) * speed / 2;
    sHit = 0; sSelf = 0; sLen = 0;
    const lim = (R + r - slack) * (R + r - slack), own = (R + r + 3) * (R + r + 3);
    for (let t = 1; t <= n; t++) {
      for (let h = 0; h < 2; h++) {
        if (inWall(x + hx, y, bit)) hx = -hx; else x += hx;
        if (inWall(x, y + hy, bit)) hy = -hy; else y += hy;
      }
      sbuf[2 * t - 2] = x; sbuf[2 * t - 1] = y; sLen = t;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (abs(e.x - x) > 45 || abs(e.y - y) > 45) continue;
        predict(e, t);
        if ((x - QX) * (x - QX) + (y - QY) * (y - QY) < lim) { sHit = t; sX = x; sY = y; return; }
      }
      if (t > 6 && (x - ox) * (x - ox) + (y - oy) * (y - oy) < own) { sSelf = t; return; }
    }
  }

  function laserHits(ox, oy, ang, enemies, range) {
    let x = ox + cos(ang) * (R + 1), y = oy + sin(ang) * (R + 1);
    let dx = cos(ang) * 3, dy = sin(ang) * 3, b = 0;
    if (inWall(x, y, B0)) { x = ox; y = oy; }
    for (let l = 0; l < range && b <= 3; l += 3) {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if ((x - e.x) * (x - e.x) + (y - e.y) * (y - e.y) < 81) return true;
      }
      if (b > 0 && (x - ox) * (x - ox) + (y - oy) * (y - oy) < 144) return false;
      if (inWall(x + dx, y, B0)) { dx = -dx; b++; } else x += dx;
      if (inWall(x, y + dy, B0)) { dy = -dy; b++; } else y += dy;
    }
    return false;
  }

  const ACTS = [[1, 0], [1, -1], [1, 1], [0, 0], [0, -1], [0, 1], [-1, 0], [-1, -1], [-1, 1]];
  const hard = [], soft = [];
  for (let t = 0; t <= H; t++) { hard.push([]); soft.push([]); }
  let mines = [], mx = 0, my = 0;

  // add a bouncing projectile's future to a hazard table
  function trace(table, x, y, vx, vy, r, bit, from, to, val) {
    let hx = vx / 2, hy = vy / 2;
    for (let t = 1; t <= to; t++) {
      for (let h = 0; h < 2; h++) {
        if (inWall(x + hx, y, bit)) hx = -hx; else x += hx;
        if (inWall(x, y + hy, bit)) hy = -hy; else y += hy;
      }
      const reach = t * FS + r + 30;
      if (t >= from && abs(x - mx) < reach && abs(y - my) < reach) table[t].push(x, y, r + R, val);
    }
  }

  let pen = 0;
  function evalStep(x, y, t, ms) {
    const hs = hard[t];
    for (let i = 0; i < hs.length; i += 4) {
      const dx = hs[i] - x, dy = hs[i + 1] - y, r = hs[i + 2], d2 = dx * dx + dy * dy;
      if (d2 < (r + 4) * (r + 4)) {
        if (d2 < (r + 1) * (r + 1)) return false;
        pen += 5;
      }
    }
    const ss = soft[t];
    for (let i = 0; i < ss.length; i += 4) {
      const dx = ss[i] - x, dy = ss[i + 1] - y;
      if (dx * dx + dy * dy < (R + 5) * (R + 5)) pen += ss[i + 3] * (1 - t / 90);
    }
    for (let i = 0; i < mines.length; i++) {
      const m = mines[i], dx = m.x - x, dy = m.y - y, d2 = dx * dx + dy * dy;
      if (d2 < 400 && t > m.arm) return false;
      if (d2 < 1156 && t % 4 === 0) pen += m.arm > 40 ? 1 : 8;
    }
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i];
      if (m.gone || t > m.ttl) continue;
      if (!stepMissile(m, x, y)) { m.gone = true; continue; }
      if (t > m.grace && (m.x - x) * (m.x - x) + (m.y - y) * (m.y - y) < (R + 6) * (R + 6)) return false;
    }
    return true;
  }

  const firstBuf = new Float64Array(H * 2), curBuf = new Float64Array(H * 2),
    topBuf = new Float64Array(H * 2), bestBuf = new Float64Array(H * 2);

  return {
    tick(obs) {
      const t0 = clock();
      const me = obs.self, enemies = obs.enemies, now = obs.tick, tanks = obs.tanks;
      for (let i = 0; i < tanks.length; i++) {
        const t = tanks[i], id = t.id;
        if (seen[id]) { vx_[id] = t.x - lx_[id]; vy_[id] = t.y - ly_[id]; }
        seen[id] = true; lx_[id] = t.x; ly_[id] = t.y;
        if (id !== me.id && prevW[id] === 'mine' && !t.weapon && t.alive) {
          suspects.push({ x: t.x, y: t.y, arm: now + 90, end: now + 1500 });
        }
        prevW[id] = t.weapon;
      }
      if (suspects.length) suspects = suspects.filter(s => s.end > now &&
        !(now > s.arm && tanks.some(t => t.alive && t.id !== me.id && dist(t.x, t.y, s.x, s.y) < 15)));
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
      mx = me.x; my = me.y;

      // ---- threat forecast ----
      for (let t = 0; t <= H; t++) { hard[t].length = 0; soft[t].length = 0; }
      const zones = [], beams = [];
      for (const s of obs.shells) {
        const burst = s.kind === 'burst', pellet = s.kind === 'pellet';
        const reach = H * ((pellet ? 4.5 : SS) + FS) + 30;
        if (abs(s.x - mx) > reach || abs(s.y - my) > reach) continue;
        const r = pellet ? 1.5 : burst ? 5 : SR;
        const n = s.ttl < H ? s.ttl : H;
        trace(hard, s.x, s.y, s.vx, s.vy, r, pellet ? BP : burst ? B5 : BS, s.mine && s.age < 6 ? 7 - s.age : 1, n, 1);
        if (burst) zones.push({ x: s.x, y: s.y, r: 130, w: 50 });
      }
      const linear = (p, rad, life, from) => {
        for (let t = from; t <= life && t <= H; t++) {
          const x = p.x + p.vx * t, y = p.y + p.vy * t, reach = t * FS + 30;
          if (abs(x - mx) < reach && abs(y - my) < reach) hard[t].push(x, y, rad + R, 1);
        }
      };
      for (const p of obs.rockets) linear(p, 3, H, p.owner === me.id && p.age < 8 ? 9 - p.age : 1);
      for (const p of obs.fragments) linear(p, 1.5, p.ttl, 1);
      const homing = [];
      for (const m of obs.missiles) {
        const sp = m.speed || sqrt(m.vx * m.vx + m.vy * m.vy);
        const st = { x: m.x, y: m.y, a: m.angle, speed: sp, ttl: m.ttl, grace: m.owner === me.id ? 45 - m.age : 0, gone: false };
        const tg = tanks[m.target];
        if (m.target === me.id || !tg) homing.push(st);
        else {
          for (let t = 1; t <= H && t <= m.ttl; t++) {
            if (!stepMissile(st, tg.x, tg.y)) break;
            if (t > st.grace) hard[t].push(st.x, st.y, R + 6, 1);
            if (dist(st.x, st.y, tg.x, tg.y) < R + 4) break;
          }
        }
      }
      for (const e of enemies) {
        const d = dist(e.x, e.y, mx, my);
        if (d < 230 && !e.frozen) {
          for (let k = -1; k <= 1; k++) {
            const a = e.angle + k * 0.2;
            let x = e.x + cos(a) * 15, y = e.y + sin(a) * 15;
            if (inWall(x, y, BS)) { x = e.x; y = e.y; }
            trace(soft, x, y, cos(a) * SS, sin(a) * SS, SR, BS, 1, H, k === 0 ? 3 : 1.5);
          }
        }
        if (d < 80) zones.push({ x: e.x, y: e.y, r: 80, w: 25 });
        const w = e.weapon;
        if ((w === 'laser' && d < 500) || w === 'rocket' || (w === 'shotgun' && d < 220)) {
          let x = e.x, y = e.y, dx = cos(e.angle) * 8, dy = sin(e.angle) * 8, b = 0;
          const len = w === 'rocket' ? 600 : w === 'laser' ? 480 : 220;
          for (let l = 8; l < len && b <= 3; l += 8) {
            if (w !== 'rocket') {
              if (inWall(x + dx, y, B0)) { dx = -dx; b++; }
              if (inWall(x, y + dy, B0)) { dy = -dy; b++; }
            }
            x += dx; y += dy;
            if (l > 14 && abs(x - mx) < 100 && abs(y - my) < 100) beams.push(x, y);
          }
        }
      }
      mines = [];
      for (const m of obs.mines) if (dist(m.x, m.y, mx, my) < 130) mines.push({ x: m.x, y: m.y, arm: m.armed ? 0 : m.armsIn });
      for (const m of suspects) if (dist(m.x, m.y, mx, my) < 130) mines.push({ x: m.x, y: m.y, arm: max(0, m.arm - now) });

      // ---- goal ----
      const here = cellOf(mx, my);
      const blocked = new Uint8Array(N);
      for (const m of obs.mines) blocked[cellOf(m.x, m.y)] = 1;
      for (const s of suspects) blocked[cellOf(s.x, s.y)] = 1;
      blocked[here] = 0;
      const fromMe = bfs(here, blocked).d;
      const eCells = enemies.map(e => cellOf(e.x, e.y));
      let goal = null;
      if (!me.weapon) {
        let best = 14;
        for (const p of obs.pickups) {
          const c = cellOf(p.x, p.y), d = fromMe[c];
          if (d >= 999) continue;
          let rival = 999;
          for (let i = 0; i < enemies.length; i++) if (!enemies[i].weapon) rival = min(rival, all[c].d[eCells[i]]);
          const sc = d + (rival < d ? 5 : 0);
          if (sc < best) { best = sc; goal = { c, x: p.x, y: p.y }; }
        }
      }
      if (!goal) {
        let prey = null, pd = 999;
        const armed = me.weapon && me.weapon !== 'mine';
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i], d = fromMe[eCells[i]];
          if ((e.frozen || enemies.length <= 2 || (armed && enemies.length <= 5)) && d < pd) { pd = d; prey = e; }
        }
        if (prey && (prey.frozen || armed || (!prey.weapon && now > 1500)) && pd > (prey.frozen ? 0 : 2)) {
          goal = { c: cellOf(prey.x, prey.y), x: prey.x, y: prey.y };
        }
      }
      if (!goal) {
        if (now >= goalAt || goalCell < 0 || goalCell === here) {
          let best = -1e9;
          for (let c = 0; c < N; c++) {
            if (fromMe[c] > 6) continue;
            let near = 5, crowd = 0;
            const d_ = all[c].d;
            for (let i = 0; i < eCells.length; i++) {
              const d = d_[eCells[i]];
              if (d < near) near = d;
              if (d < 5) crowd += 5 - d;
            }
            const sc = near * 3 - crowd * 0.8 + nb[c].length * 2 - fromMe[c] * 0.8 + (c === goalCell ? 2 : 0);
            if (sc > best) { best = sc; goalCell = c; }
          }
          goalAt = now + 30;
        }
        goal = { c: goalCell, x: cx(goalCell), y: cy(goalCell) };
      }
      let gf = bfs(goal.c, blocked);
      if (gf.d[here] >= 999) gf = all[goal.c];
      const potential = (x, y) => {
        const c = cellOf(x, y);
        if (c === goal.c) return dist(x, y, goal.x, goal.y);
        const n = gf.par[c];
        if (n < 0) return 900;
        return gf.d[n] * CS + dist(x, y, cx(n), cy(n));
      };

      // ---- aim assistance (refreshed every third tick) ----
      if (now % 3 === 0 && clock() - t0 < 4) {
        aimAng = null;
        if (me.weapon !== 'missile' && me.shellsLive < 5) {
          const near = enemies.filter(e => abs(e.x - mx) < 260 && abs(e.y - my) < 260);
          if (near.length) {
            for (let k = 0; k <= 12 && aimAng === null; k++) {
              const a = me.angle + (k % 2 ? 1 : -1) * ceil(k / 2) * TR * 1.5;
              let ok;
              if (me.weapon === 'laser') ok = laserHits(mx, my, a, near, 480);
              else { shot(mx, my, a, SS, SR, BS, 70, near, 2); ok = sHit > 0; }
              if (ok) aimAng = a;
              if (clock() - t0 > 6) break;
            }
          }
        }
      }
      let aimTurn = null;
      if (aimAng !== null) {
        const d = wrap(atan2(sin(aimAng - me.angle), cos(aimAng - me.angle)));
        aimTurn = abs(d) < TR * 0.6 ? 0 : d > 0 ? 1 : -1;
      }

      // ---- anytime plan search, last best action first ----
      let bestScore = -1e18, bestI = lastBest, bestLen = 0;
      for (let n = -1; n < ACTS.length; n++) {
        if (n === lastBest) continue;
        const i = n < 0 ? lastBest : n, a = ACTS[i];
        let x = mx, y = my, ang = me.angle, died = 0, len = 0;
        const ms = homing.map(copyM);
        pen = 0;
        for (let t = 1; t <= SW; t++) {
          stepTank(x, y, ang, a[0], a[1]);
          x = PX; y = PY; ang = PA;
          firstBuf[2 * t - 2] = x; firstBuf[2 * t - 1] = y; len = t;
          if (!evalStep(x, y, t, ms)) { died = t; break; }
        }
        let top = -1e18, topLen = len, safe = 0;
        const pen1 = pen;
        if (died) {
          top = -1e7 + died * 1e4 - pen;
          topBuf.set(firstBuf);
        } else for (let j = 0; j < ACTS.length; j++) {
          const b = ACTS[j];
          let qx = x, qy = y, qa = ang, dt = 0, midx = x, midy = y, last = SW;
          const m2 = ms.map(copyM);
          pen = pen1;
          curBuf.set(firstBuf);
          for (let t = SW + 1; t <= H; t++) {
            stepTank(qx, qy, qa, b[0], b[1]);
            qx = PX; qy = PY; qa = PA;
            curBuf[2 * t - 2] = qx; curBuf[2 * t - 1] = qy; last = t;
            if (t === 28) { midx = qx; midy = qy; }
            if (!evalStep(qx, qy, t, m2)) { dt = t; break; }
          }
          let sc;
          if (dt) sc = -1e6 + dt * 1e4 - pen;
          else {
            safe++;
            sc = -pen * 6 - potential(midx, midy) * 0.7 - potential(qx, qy) * 0.25;
            for (let k = 0; k < zones.length; k++) {
              const z = zones[k], d = dist(z.x, z.y, midx, midy);
              if (d < z.r) sc -= z.w * (1 - d / z.r);
            }
            for (let k = 0; k < beams.length; k += 2) {
              if (abs(beams[k] - midx) < 17 && abs(beams[k + 1] - midy) < 17) { sc -= 45; break; }
            }
            for (let k = 0; k < m2.length; k++) if (!m2[k].gone) sc += min(150, dist(m2[k].x, m2[k].y, qx, qy));
          }
          if (sc > top) { top = sc; topLen = last; topBuf.set(curBuf); }
          if (clock() - t0 > 8 && safe > 0) break;
        }
        let total = top + safe * 1.5;
        if (aimTurn !== null && a[1] === aimTurn) total += 22;
        if (a[0] === 1) total += 1;
        if (total > bestScore) { bestScore = total; bestI = i; bestLen = topLen; bestBuf.set(topBuf); }
        if (clock() - t0 > 8 && bestScore > -1e5) break;
      }
      lastBest = bestI;

      // ---- firing ----
      const move = ACTS[bestI][0], turn = ACTS[bestI][1];
      stepTank(mx, my, me.angle, move, turn);
      const ox = PX, oy = PY, oa = wrap(PA);
      let fire = false, special = false;
      const pathSafe = (rad, upto) => {
        const n = min(bestLen, upto);
        for (let t = 7; t <= n; t++) {
          const dx = sbuf[2 * t - 2] - bestBuf[2 * t - 2], dy = sbuf[2 * t - 1] - bestBuf[2 * t - 1];
          if (dx * dx + dy * dy < (rad + 4) * (rad + 4)) return false;
        }
        return true;
      };
      const w = me.weapon, spare = clock() - t0 < 12;
      if (w === 'laser') {
        special = laserHits(ox, oy, oa, enemies, 480);
      } else if (w === 'rocket') {
        const dx = cos(oa), dy = sin(oa);
        for (let t = 1; t <= 70 && !special; t++) {
          const x = ox + dx * (15 + 5 * t), y = oy + dy * (15 + 5 * t);
          for (const e of enemies) {
            predict(e, t);
            if (dist(x, y, QX, QY) < (t < 30 ? 10 : 7)) special = true;
          }
        }
      } else if (w === 'shotgun' && spare) {
        let hits = 0, ok = true;
        for (let k = 0; k < 7 && ok; k++) {
          shot(ox, oy, oa - 0.3 + k * 0.1, 4.5, 1.5, BP, 45, enemies, 0);
          if (sHit) hits++;
          if (!pathSafe(R + 1.5, sLen)) ok = false;
        }
        special = ok && hits >= 2;
      } else if (w === 'burst' && spare) {
        shot(ox, oy, oa, 2.8, 5, B5, 130, enemies, 1);
        special = sHit > 0 && dist(sX, sY, ox, oy) > 140;
      } else if (w === 'mine') {
        if (mineSince < 0) mineSince = now;
        let near = 999;
        for (const c of eCells) near = min(near, all[here].d[c]);
        special = near <= 3 || (now - mineSince > 240 && nb[here].length <= 2);
      } else if (w === 'missile' && spare && homing.length === 0) {
        const m = { x: ox + cos(oa) * 16, y: oy + sin(oa) * 16, a: oa, speed: 2.2 };
        let tg = null, td = 7;
        const mc = cellOf(m.x, m.y);
        for (const e of enemies) {
          const d = all[mc].d[cellOf(e.x, e.y)];
          if (d < td) { td = d; tg = e; }
        }
        if (tg && !inWall(m.x, m.y, B4)) {
          for (let t = 1; t <= 150; t++) {
            if (!stepMissile(m, tg.x, tg.y)) break;
            if (dist(m.x, m.y, tg.x, tg.y) < R + 2) {
              // only launch if standing frozen looks safe
              let ok = true;
              const n = min(t + 10, 100);
              for (const e of enemies) if (e !== tg && dist(e.x, e.y, ox, oy) < 130) ok = false;
              for (const s of obs.shells) {
                if (!ok) break;
                if (dist(s.x, s.y, ox, oy) > n * 4.5 + 30) continue;
                let x = s.x, y = s.y, hx = s.vx / 2, hy = s.vy / 2;
                for (let k = 0; k < n && k < s.ttl && ok; k++) {
                  for (let h = 0; h < 2; h++) {
                    if (inWall(x + hx, y, BS)) hx = -hx; else x += hx;
                    if (inWall(x, y + hy, BS)) hy = -hy; else y += hy;
                  }
                  if ((x - ox) * (x - ox) + (y - oy) * (y - oy) < 324) ok = false;
                }
              }
              special = ok;
              break;
            }
          }
        }
      }
      if (w !== 'mine') mineSince = -1;

      if (me.cooldown === 0 && me.shellsLive < 5 && clock() - t0 < 14 && !(special && (w === 'missile' || w === 'laser'))) {
        shot(ox, oy, oa, SS, SR, BS, 110, enemies, 2);
        const limit = me.shellsLive < 2 ? 110 : me.shellsLive < 4 ? 70 : 35;
        if (sHit && sHit <= limit && pathSafe(R + SR, sHit)) fire = true;
        else if (!sHit && !sSelf && me.shellsLive < 3) {
          for (const e of enemies) {
            if (dist(e.x, e.y, ox, oy) < 70 && abs(wrap(atan2(e.y - oy, e.x - ox) - oa)) < 0.15 &&
              all[here].d[cellOf(e.x, e.y)] <= 1 && pathSafe(R + SR, sLen)) fire = true;
          }
        }
      }
      return { move, turn, fire, special };
    },
  };
}
