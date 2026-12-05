// Haven Sentry by claude-sonnet-5-5
// A territorial survivor that holds well-connected cells far from the crowd and shoots opponents who come into its firing lines, collecting only the boxes it can win. It dodges by simulating two-step manoeuvres, now using constant-time wall lookups, cached maths and a per-tick time budget to avoid timeouts.
function makeBot(info) {
  const K = info.constants, M = info.maze;
  const { abs, cos, sin, sqrt, floor, ceil, atan2, min, max } = Math;
  const clock = typeof Date === 'function' ? Date.now : () => 0;
  const COLS = M.cols, ROWS = M.rows, CS = M.cell, N = COLS * ROWS, W = M.width, HT = M.height;
  const R = K.TANK_R || 11, PI = Math.PI, H = 48, SEG = 12;
  const SPEED = K.TANK_SPEED, REV = K.TANK_REVERSE, TURN = K.TURN_RATE;
  const SS = K.SHELL_SPEED, SR = K.SHELL_R, MT = K.MISSILE_TURN || 0.12, MS = K.MISSILE_SPEED || 2.4;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const wrap = a => { while (a > PI) a -= 2 * PI; while (a <= -PI) a += 2 * PI; return a; };
  const hyp = (x, y) => sqrt(x * x + y * y);

  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const w = M.cells[r][c], i = r * COLS + c, l = [];
    if (!w.n && r > 0) l.push(i - COLS);
    if (!w.s && r < ROWS - 1) l.push(i + COLS);
    if (!w.w && c > 0) l.push(i - 1);
    if (!w.e && c < COLS - 1) l.push(i + 1);
    adj.push(l);
  }
  const D = [];
  for (let s = 0; s < N; s++) {
    const d = new Int16Array(N).fill(999), q = [s];
    d[s] = 0;
    for (let h = 0; h < q.length; h++) for (const n of adj[q[h]]) if (d[n] > d[q[h]] + 1) { d[n] = d[q[h]] + 1; q.push(n); }
    D.push(d);
  }
  const cellOf = (x, y) => clamp(floor(y / CS), 0, ROWS - 1) * COLS + clamp(floor(x / CS), 0, COLS - 1);
  const cx = i => (i % COLS + 0.5) * CS, cy = i => (floor(i / COLS) + 0.5) * CS;

  // occupancy grids give constant-time wall tests
  function grid(r) {
    const g = new Uint8Array(W * HT);
    for (const w of M.walls) {
      const x0 = max(0, ceil(w.x - r - 0.5)), x1 = min(W - 1, floor(w.x + w.w + r - 0.5));
      const y1 = min(HT - 1, floor(w.y + w.h + r - 0.5));
      for (let y = max(0, ceil(w.y - r - 0.5)); y <= y1; y++) if (x1 >= x0) g.fill(1, y * W + x0, y * W + x1 + 1);
    }
    return g;
  }
  const g0 = grid(0), gP = grid(K.PELLET_R || 2), gS = grid(SR), gM = grid(K.MISSILE_R || 4), g6 = grid(6);
  const solid = (x, y, g) => !(x >= 0 && y >= 0 && x < W && y < HT) || g[(y | 0) * W + (x | 0)] === 1;

  const buckets = [];
  for (let i = 0; i < N; i++) {
    const x0 = (i % COLS) * CS - 16, y0 = floor(i / COLS) * CS - 16;
    buckets.push(M.walls.filter(w => w.x < x0 + CS + 32 && w.x + w.w > x0 && w.y < y0 + CS + 32 && w.y + w.h > y0));
  }
  function moveTank(p, move, turn) {
    p.a = wrap(p.a + turn * TURN);
    const sp = move >= 0 ? move * SPEED : move * REV;
    p.x += cos(p.a) * sp; p.y += sin(p.a) * sp;
    const fx = p.x % CS, fy = p.y % CS;
    if (fx > R + 2 && fx < CS - R - 2 && fy > R + 2 && fy < CS - R - 2) return;
    const b = buckets[cellOf(p.x, p.y)];
    for (let i = 0; i < b.length; i++) {
      const w = b[i];
      const dx = p.x - clamp(p.x, w.x, w.x + w.w), dy = p.y - clamp(p.y, w.y, w.y + w.h), d2 = dx * dx + dy * dy;
      if (d2 < R * R && d2 > 1e-9) { const d = sqrt(d2); p.x += dx * (R / d - 1); p.y += dy * (R / d - 1); }
    }
  }
  function half(s, g) {
    const nx = s.x + s.vx / 2;
    if (solid(nx, s.y, g)) s.vx = -s.vx; else s.x = nx;
    const ny = s.y + s.vy / 2;
    if (solid(s.x, ny, g)) s.vy = -s.vy; else s.y = ny;
  }
  function stepMissile(m, tx, ty) {
    const mc = cellOf(m.x, m.y), tc = cellOf(tx, ty);
    let gx = tx, gy = ty;
    if (mc !== tc) {
      const l = adj[mc];
      for (let i = 0; i < l.length; i++) if (D[tc][l[i]] < D[tc][mc]) { gx = cx(l[i]); gy = cy(l[i]); break; }
    }
    m.a += clamp(wrap(atan2(gy - m.y, gx - m.x) - m.a), -MT, MT);
    m.x += cos(m.a) * MS; m.y += sin(m.a) * MS;
    return !solid(m.x, m.y, gM);
  }

  let haven = -1, aimAbs = null;
  const prevEnemy = {}, pred = {};

  function testShot(me, a, speed, r, g, maxHit, enemies, path) {
    const m = R + r + 1;
    const s = { x: me.x + cos(a) * m, y: me.y + sin(a) * m, vx: cos(a) * speed, vy: sin(a) * speed };
    if (solid(s.x, s.y, g)) return false;
    const hr = (R + r - 3) * (R + r - 3);
    for (let t = 1; t <= maxHit; t++) {
      const k = min(t, 22) * 2, pt = min(t, H);
      for (let h = 0; h < 2; h++) {
        half(s, g);
        if (t > 6) {
          const dx = s.x - (path ? path.x[pt] : me.x), dy = s.y - (path ? path.y[pt] : me.y), sr = R + r + 6;
          if (dx * dx + dy * dy < sr * sr) return false;
        }
        for (let i = 0; i < enemies.length; i++) {
          const q = pred[enemies[i].id], dx = s.x - q[k], dy = s.y - q[k + 1];
          if (dx * dx + dy * dy < hr) return true;
        }
      }
    }
    return false;
  }
  function testLaser(me, a, enemies) {
    let x = me.x + cos(a) * 14, y = me.y + sin(a) * 14, vx = cos(a) * 4, vy = sin(a) * 4, b = 0;
    if (solid(x, y, g0)) return false;
    for (let d = 0; d < (K.LASER_RANGE || 1200) && b <= 4; d += 4) {
      if (solid(x + vx, y, g0)) { vx = -vx; b++; } else x += vx;
      if (solid(x, y + vy, g0)) { vy = -vy; b++; } else y += vy;
      for (let i = 0; i < enemies.length; i++) if (hyp(x - enemies[i].x, y - enemies[i].y) < R - 2) return true;
      if (b > 0 && hyp(x - me.x, y - me.y) < R + 3) return false;
    }
    return false;
  }

  return {
    tick(obs) {
      const start = clock();
      const me = obs.self, enemies = obs.enemies;
      for (const e of enemies) {
        const p = prevEnemy[e.id];
        const vx = p ? e.x - p.x : 0, vy = p ? e.y - p.y : 0;
        prevEnemy[e.id] = { x: e.x, y: e.y };
        const q = pred[e.id] || (pred[e.id] = new Float64Array(46));
        for (let k = 0; k <= 22; k++) {
          const x = e.x + vx * k, y = e.y + vy * k, bad = solid(x, y, g6);
          q[2 * k] = bad ? e.x : x; q[2 * k + 1] = bad ? e.y : y;
        }
      }
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
      const here = cellOf(me.x, me.y);
      const eCells = enemies.map(e => cellOf(e.x, e.y));

      const hard = [], soft = [];
      for (let t = 0; t <= H; t++) { hard.push([]); soft.push([]); }
      for (const p of obs.shells) {
        if (hyp(p.x - me.x, p.y - me.y) > H * 5.4 + 30) continue;
        const pellet = p.kind === 'pellet', r = pellet ? (K.PELLET_R || 2) : SR, g = pellet ? gP : gS;
        const s = { x: p.x, y: p.y, vx: p.vx, vy: p.vy };
        for (let t = 1; t <= H && t <= p.ttl; t++) for (let h = 0; h < 2; h++) {
          half(s, g);
          if (p.owner === me.id && p.age + t <= K.SELF_GRACE) continue;
          const reach = t * SPEED + 28;
          if (abs(s.x - me.x) < reach && abs(s.y - me.y) < reach) hard[t].push(s.x, s.y, R + r + 1.3);
        }
      }
      for (const p of obs.rockets) {
        for (let t = 1; t <= H; t++) for (let h = 0.5; h <= 1; h += 0.5) {
          if (p.owner === me.id && p.age + t <= 8) continue;
          hard[t].push(p.x + p.vx * (t - 1 + h), p.y + p.vy * (t - 1 + h), R + (K.ROCKET_R || 3) + 2);
        }
      }
      const chasing = [];
      for (const m of obs.missiles) {
        const st = { x: m.x, y: m.y, a: m.angle, age: m.age, own: m.owner === me.id, dead: false };
        const tg = obs.tanks[m.target];
        if (m.target === me.id || !tg || !tg.alive) { chasing.push(st); continue; }
        for (let t = 1; t <= H; t++) {
          if (!stepMissile(st, tg.x, tg.y)) break;
          if (!st.own || m.age + t > 45) hard[t].push(st.x, st.y, R + 7);
        }
      }
      const mines = obs.mines;
      // shots that enemies could fire now
      for (const e of enemies) {
        if (e.frozen || hyp(e.x - me.x, e.y - me.y) > 300) continue;
        const spreads = e.weapon === 'shotgun' ? [-0.3, -0.15, 0, 0.15, 0.3] : [0];
        for (const off of spreads) {
          const a = e.angle + off;
          const s = { x: e.x + cos(a) * 14, y: e.y + sin(a) * 14, vx: cos(a) * SS, vy: sin(a) * SS };
          if (solid(s.x, s.y, gS)) continue;
          for (let t = 1; t <= H; t++) {
            half(s, gS); half(s, gS);
            soft[t].push(s.x, s.y, 18);
          }
        }
        if (e.weapon === 'laser' || e.weapon === 'rocket') {
          let x = e.x, y = e.y, vx = cos(e.angle) * 8, vy = sin(e.angle) * 8;
          for (let d = 0; d < 480; d += 8) {
            if (e.weapon === 'laser') {
              if (solid(x + vx, y, g0)) vx = -vx; else x += vx;
              if (solid(x, y + vy, g0)) vy = -vy; else y += vy;
            } else { x += vx; y += vy; }
            if (d > 16 && hyp(x - me.x, y - me.y) < 70) for (let t = 2; t <= 40; t += 4) soft[t].push(x, y, 18);
          }
        }
      }

      // strategy: safe haven or winnable box
      const cost = new Float64Array(N).fill(1);
      for (let k = 0; k < eCells.length; k++) {
        const d = D[eCells[k]];
        for (let i = 0; i < N; i++) if (d[i] < 4) cost[i] += (4 - d[i]) * (4 - d[i]) * 0.6;
      }
      for (const m of mines) cost[cellOf(m.x, m.y)] += 25;
      const dist = new Float64Array(N).fill(1e9), prev = new Int16Array(N).fill(-1), done = new Uint8Array(N);
      dist[here] = 0;
      for (let it = 0; it < N; it++) {
        let u = -1, bd = 2e9;
        for (let i = 0; i < N; i++) if (!done[i] && dist[i] < bd) { u = i; bd = dist[i]; }
        if (u < 0) break;
        done[u] = 1;
        for (const v of adj[u]) if (bd + cost[v] < dist[v]) { dist[v] = bd + cost[v]; prev[v] = u; }
      }
      if (haven < 0 || obs.tick % 15 === 0) {
        let best = here, bv = -1e9;
        for (let i = 0; i < N; i++) {
          let near = 12, crowd = 0;
          for (let k = 0; k < eCells.length; k++) { const d = D[eCells[k]][i]; if (d < near) near = d; crowd += 1 / (1 + d); }
          let v = near * 2 - crowd * 5 + adj[i].length * 2.5 - (adj[i].length === 1 ? 6 : 0) - dist[i] * 0.45 + (i === haven ? 3 : 0);
          for (const m of mines) if (cellOf(m.x, m.y) === i) v -= 30;
          if (v > bv) { bv = v; best = i; }
        }
        haven = best;
      }
      let goal = haven, gx = null, gy = null;
      if (!me.weapon) {
        let bs = 1e9;
        for (const p of obs.pickups) {
          const c = cellOf(p.x, p.y), mine = D[here][c];
          let theirs = 99;
          for (let k = 0; k < enemies.length; k++) if (!enemies[k].weapon) theirs = min(theirs, D[eCells[k]][c]);
          if ((mine <= theirs || mine <= 2) && dist[c] < 24 && dist[c] < bs) { bs = dist[c]; goal = c; gx = p.x; gy = p.y; }
        }
      }
      // final duel: press when holding the advantage or time is short
      if (enemies.length === 1 && me.weapon && me.weapon !== 'mine' && !enemies[0].weapon && D[here][eCells[0]] > 2) { goal = eCells[0]; gx = null; }

      const path = [];
      for (let c = goal; c !== -1 && c !== here; c = prev[c]) path.push(c);
      path.reverse();
      let wx, wy;
      if (!path.length) { wx = gx !== null ? gx : cx(here); wy = gx !== null ? gy : cy(here); }
      else {
        wx = cx(path[0]); wy = cy(path[0]);
        if (path.length > 1) {
          const a = path[0], b = path[1];
          if (b - a === a - here && (abs(a - here) === 1 ? abs(me.y - cy(here)) < 12 : abs(me.x - cx(here)) < 12)) { wx = cx(b); wy = cy(b); }
        }
      }
      let dm = 0, dt = 0;
      const wd = hyp(wx - me.x, wy - me.y);
      if (wd > 7) {
        const diff = wrap(atan2(wy - me.y, wx - me.x) - me.angle);
        if (abs(diff) > 2.5 && wd < 90) { dt = clamp(wrap(diff - PI) / TURN, -1, 1); dm = -1; }
        else { dt = clamp(diff / TURN, -1, 1); dm = abs(diff) < 0.5 ? 1 : abs(diff) < 1.2 ? 0.35 : 0; }
      }

      // sentry aim, refreshed every third tick
      const close = enemies.filter(e => hyp(e.x - me.x, e.y - me.y) < 320);
      if (!close.length || me.shellsLive >= 3) aimAbs = null;
      else if (obs.tick % 3 === 0) {
        aimAbs = null;
        for (let k = 0; k <= 12 && aimAbs === null && clock() - start < 5; k++) {
          const a = me.angle + (k % 2 ? 1 : -1) * ceil(k / 2) * 0.11;
          if (testShot(me, a, SS, SR, gS, 75, close, null)) aimAbs = a;
        }
      }
      const nearest = obs.enemy;
      const nd = nearest ? D[here][cellOf(nearest.x, nearest.y)] : 99;
      if (nearest && (nd <= 3 || wd <= 7)) {
        if (aimAbs !== null) { dt = clamp(wrap(aimAbs - me.angle) / TURN, -1, 1); if (nd <= 3 && gx === null) dm = 0; }
        else if (wd <= 7) dt = clamp(wrap(atan2(nearest.y - me.y, nearest.x - me.x) - me.angle) / TURN, -1, 1);
      }

      // tactics: two-segment manoeuvres sharing the first segment
      const trail = { x: new Float64Array(H + 1), y: new Float64Array(H + 1) };
      const bestPath = { x: new Float64Array(H + 1).fill(me.x), y: new Float64Array(H + 1).fill(me.y) };
      let best = null, bestScore = -1e18;
      const copy = l => l.map(m => ({ x: m.x, y: m.y, a: m.a, age: m.age, own: m.own, dead: m.dead }));
      function run(p, ms, move, turn, t0, t1, score) {
        for (let t = t0; t <= t1; t++) {
          moveTank(p, move, turn);
          trail.x[t] = p.x; trail.y[t] = p.y;
          const w = 1 - t / (H + 16);
          const h = hard[t];
          for (let k = 0; k < h.length; k += 3) {
            const dx = h[k] - p.x, dy = h[k + 1] - p.y, d2 = dx * dx + dy * dy, rr = h[k + 2];
            if (d2 < rr * rr) return score - 1e6 + t * 10000;
            if (d2 < (rr + 5) * (rr + 5)) score -= 1.5 * w;
          }
          for (let i = 0; i < ms.length; i++) {
            const m = ms[i];
            if (m.dead) continue;
            if (!stepMissile(m, p.x, p.y)) { m.dead = true; continue; }
            const d = hyp(m.x - p.x, m.y - p.y);
            if (d < R + 6 && (!m.own || m.age + t > 45)) return score - 1e6 + t * 10000;
            if (d < 100) score -= (100 - d) * 0.01;
          }
          for (let i = 0; i < mines.length; i++) {
            const m = mines[i], dx = m.x - p.x, dy = m.y - p.y, d2 = dx * dx + dy * dy;
            if (d2 < 400 && (m.armed || t >= m.armsIn)) return score - 1e6 + t * 10000;
            if (d2 < 1100) score -= 0.5;
          }
          const s = soft[t];
          for (let k = 0; k < s.length; k += 3) {
            const dx = s[k] - p.x, dy = s[k + 1] - p.y;
            if (dx * dx + dy * dy < s[k + 2] * s[k + 2]) score -= 1.1 * w * w;
          }
          if (t % 8 === 0) for (let i = 0; i < enemies.length; i++) {
            const d = hyp(enemies[i].x - p.x, enemies[i].y - p.y);
            if (d < 70) score -= (70 - d) * 0.05 * w;
          }
          if (score <= bestScore) return score;
        }
        return score;
      }
      const acts = [[dm, dt]];
      for (const m of [1, 0, -1]) for (const t of [0, -1, 1]) acts.push([m, t]);
      for (let i = 0; i < acts.length; i++) {
        if (best && clock() - start > 9) break;
        const f = acts[i];
        const p = { x: me.x, y: me.y, a: me.angle }, ms = copy(chasing);
        const base = run(p, ms, f[0], f[1], 1, SEG, -abs(f[0] - dm) * 8 - abs(f[1] - dt) * 5);
        if (base <= bestScore) continue;
        for (let j = 1; j < acts.length; j++) {
          if (best && clock() - start > 9) break;
          const g = acts[j];
          const score = run({ x: p.x, y: p.y, a: p.a }, copy(ms), g[0], g[1], SEG + 1, H, base - abs(g[0]) * 0.1);
          if (score > bestScore) { bestScore = score; best = f; bestPath.x.set(trail.x); bestPath.y.set(trail.y); }
        }
      }
      if (!best) best = [dm, dt];

      // offence, evaluated after this tick's movement
      const after = { x: me.x, y: me.y, a: me.angle };
      moveTank(after, best[0], best[1]);
      let fire = false, special = false;
      const spare = clock() - start < 12;
      if (spare && me.cooldown === 0 && me.shellsLive < 4 && close.length) {
        fire = testShot(after, after.a, SS, SR, gS, me.shellsLive < 2 ? 80 : 45, close, bestPath);
      }
      const w = me.weapon;
      if (!spare) special = false;
      else if (w === 'laser') special = testLaser(after, after.a, enemies);
      else if (w === 'rocket') {
        const c = cos(after.a), s = sin(after.a);
        special = enemies.some(e => {
          const along = (e.x - after.x) * c + (e.y - after.y) * s;
          if (along < 15 || along > 600) return false;
          const k = floor(min(along / 5, 22)) * 2, q = pred[e.id];
          return abs((q[k] - after.x) * s - (q[k + 1] - after.y) * c) < R - 2;
        });
      } else if (w === 'shotgun') {
        let hits = 0, safe = true;
        for (let i = 0; i < 7 && safe; i++) {
          const a = after.a - 0.3 + i * 0.1;
          if (testShot(after, a, 3.6, 2, gP, 38, enemies, bestPath)) hits++;
          const q = { x: after.x + cos(a) * 14, y: after.y + sin(a) * 14, vx: cos(a) * 3.6, vy: sin(a) * 3.6 };
          if (solid(q.x, q.y, gP)) safe = false;
          for (let t = 1; t <= 70 && safe; t++) {
            half(q, gP); half(q, gP);
            const pt = min(t, H);
            if (t > 6 && hyp(q.x - bestPath.x[pt], q.y - bestPath.y[pt]) < 15) safe = false;
          }
        }
        special = safe && hits > 0;
      } else if (w === 'mine') {
        const own = mines.some(m => hyp(m.x - me.x, m.y - me.y) < 100);
        special = !own && ((nd <= 5 && adj[here].length <= 2 && abs(best[0]) > 0.3) || nd <= 2);
      } else if (w === 'missile' && nd <= 8 && obs.tick % 3 === 1) {
        const m = { x: after.x + cos(after.a) * 14, y: after.y + sin(after.a) * 14, a: after.a };
        if (!solid(m.x, m.y, gM)) {
          let tg = null;
          for (const e of enemies) if (!tg || D[here][cellOf(e.x, e.y)] < D[here][cellOf(tg.x, tg.y)]) tg = e;
          let end = 0, ok = false;
          for (let t = 1; t <= 260; t++) {
            end = t;
            if (!stepMissile(m, tg.x, tg.y)) break;
            if (hyp(m.x - tg.x, m.y - tg.y) < R + 3) { ok = true; break; }
            if (t > 45 && hyp(m.x - after.x, m.y - after.y) < R + 5) break;
          }
          let safe = ok;
          for (let t = 1; t <= min(end, H) && safe; t++) {
            for (const list of [hard[t], soft[t]]) for (let k = 0; k < list.length; k += 3) {
              if (hyp(list[k] - after.x, list[k + 1] - after.y) < R + 5) safe = false;
            }
          }
          special = safe && !chasing.length && (end < 70 || enemies.every(e => e.id === tg.id || D[here][cellOf(e.x, e.y)] > 3));
        }
      }
      if (special && w === 'missile') fire = false;
      return { move: best[0], turn: best[1], fire, special };
    },
  };
}
