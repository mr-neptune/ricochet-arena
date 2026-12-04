// Wallflower Hunter by claude-sonnet-5-5
// Moves through the maze toward uncrowded, well-connected cells with few sightlines, while a short two-stage search dodges real shells and likely barrel lines. It fires only quick direct shots at close, visible targets, never banked ones; a precomputed wall bitmap and cached route planning keep ticks fast.
function makeBot(info) {
  const C = info.constants, M = info.maze;
  const CS = M.cell, COLS = M.cols, ROWS = M.rows, N = COLS * ROWS;
  const R = C.TANK_R, SR = C.SHELL_R, HIT = R + SR, H = 44, SEG = 12;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const near = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    near.push(M.walls.filter(w => w.x < (c + 1) * CS + R + 4 && w.x + w.w > c * CS - R - 4 &&
      w.y < (r + 1) * CS + R + 4 && w.y + w.h > r * CS - R - 4));
  }
  // half-pixel bitmap of walls inflated by the shell radius
  const GW = M.width * 2, GH = M.height * 2;
  const grid = new Uint8Array(GW * GH);
  for (const w of M.walls) {
    const x0 = clamp(Math.round((w.x - SR) * 2), 0, GW), x1 = clamp(Math.round((w.x + w.w + SR) * 2), 0, GW);
    const y0 = clamp(Math.round((w.y - SR) * 2), 0, GH), y1 = clamp(Math.round((w.y + w.h + SR) * 2), 0, GH);
    for (let y = y0; y < y1; y++) grid.fill(1, y * GW + x0, y * GW + x1);
  }
  function inWall(x, y) {
    if (!(x >= 0 && y >= 0 && x < M.width && y < M.height)) return true;
    return grid[((y * 2) | 0) * GW + ((x * 2) | 0)] === 1;
  }

  const cellOf = (x, y) => clamp(Math.floor(y / CS), 0, ROWS - 1) * COLS + clamp(Math.floor(x / CS), 0, COLS - 1);
  const centre = i => ({ x: (i % COLS + 0.5) * CS, y: (Math.floor(i / COLS) + 0.5) * CS });
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const adj = [];
  for (let i = 0; i < N; i++) {
    const w = M.cells[Math.floor(i / COLS)][i % COLS], a = [];
    if (!w.n && i >= COLS) a.push(i - COLS);
    if (!w.s && i < N - COLS) a.push(i + COLS);
    if (!w.w && i % COLS > 0) a.push(i - 1);
    if (!w.e && i % COLS < COLS - 1) a.push(i + 1);
    adj.push(a);
  }

  // positions after every half-step
  function trace(x, y, vx, vy, ticks) {
    const p = new Float64Array(ticks * 4);
    let hx = vx / 2, hy = vy / 2;
    for (let i = 0; i < ticks * 2; i++) {
      x += hx;
      if (inWall(x, y)) { x -= hx; hx = -hx; }
      y += hy;
      if (inWall(x, y)) { y -= hy; hy = -hy; }
      p[i * 2] = x; p[i * 2 + 1] = y;
    }
    return p;
  }

  function stepTank(s, move, turn, n) {
    s.a += turn * C.TURN_RATE * n;
    const v = (move > 0 ? move * C.TANK_SPEED : move * C.TANK_REVERSE) * n;
    s.x += Math.cos(s.a) * v;
    s.y += Math.sin(s.a) * v;
    const list = near[cellOf(s.x, s.y)];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const dx = s.x - clamp(s.x, w.x, w.x + w.w), dy = s.y - clamp(s.y, w.y, w.y + w.h);
      const d2 = dx * dx + dy * dy;
      if (d2 < R * R && d2 > 1e-9) {
        const k = R / Math.sqrt(d2) - 1;
        s.x += dx * k;
        s.y += dy * k;
      }
    }
  }

  function bfs(start) {
    const d = new Array(N).fill(99), q = [start];
    d[start] = 0;
    for (let h = 0; h < q.length; h++) {
      for (const n of adj[q[h]]) if (d[n] > d[q[h]] + 1) { d[n] = d[q[h]] + 1; q.push(n); }
    }
    return d;
  }

  function clearLine(x0, y0, x1, y1) {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 5);
    for (let i = 1; i < n; i++) {
      if (inWall(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n)) return false;
    }
    return true;
  }

  let goal = -1, route = [], planned = -100, prev = {};

  function plan(obs) {
    const start = cellOf(obs.self.x, obs.self.y);
    const maps = obs.enemies.map(e => bfs(cellOf(e.x, e.y)));
    const duel = obs.enemies.length === 1;
    const danger = new Array(N), value = new Array(N);
    for (let i = 0; i < N; i++) {
      const p = centre(i);
      let min = 12, crowd = 0, seen = 0;
      for (let k = 0; k < maps.length; k++) {
        const d = maps[k][i], e = obs.enemies[k];
        min = Math.min(min, d);
        crowd += 1 / (1 + d * d);
        const dx = e.x - p.x, dy = e.y - p.y;
        if (dx * dx + dy * dy < 90000 && clearLine(e.x, e.y, p.x, p.y)) seen++;
      }
      danger[i] = crowd * 5 + seen * 1.5 + (min <= 1 ? 8 : 0);
      value[i] = (duel ? -Math.abs(min - 3) * 2 : Math.min(min, 7) * 1.5) -
        danger[i] + adj[i].length * 1.2 - (adj[i].length === 1 ? 4 : 0);
    }
    const cost = new Array(N).fill(1e9), from = new Array(N).fill(-1), done = new Array(N).fill(false);
    cost[start] = 0;
    for (let it = 0; it < N; it++) {
      let u = -1;
      for (let i = 0; i < N; i++) if (!done[i] && (u < 0 || cost[i] < cost[u])) u = i;
      done[u] = true;
      for (const n of adj[u]) {
        const c = cost[u] + 1 + danger[n] * 0.6;
        if (c < cost[n]) { cost[n] = c; from[n] = u; }
      }
    }
    let best = start, bv = -1e9;
    for (let i = 0; i < N; i++) {
      const v = value[i] - cost[i] * 0.45 + (i === goal ? 1.5 : 0);
      if (v > bv) { bv = v; best = i; }
    }
    goal = best;
    route = [start];
    const tail = [];
    for (let u = best; u >= 0 && u !== start; u = from[u]) tail.unshift(u);
    route = route.concat(tail);
  }

  function waypoint(obs) {
    const me = obs.self, here = cellOf(me.x, me.y);
    let at = route.indexOf(here);
    if (at < 0 || obs.tick - planned >= 10) {
      plan(obs);
      planned = obs.tick;
      at = 0;
    }
    let i = Math.min(at + 1, route.length - 1);
    const p = centre(route[i]);
    if (i + 1 < route.length && Math.hypot(p.x - me.x, p.y - me.y) < 30) return centre(route[i + 1]);
    return p;
  }

  const ACTIONS = [];
  for (const m of [1, 0, -1]) for (const t of [0, 1, -1]) ACTIONS.push([m, t]);
  const slots = [];
  for (let t = 0; t < H; t++) slots.push([]);

  // keep only shell positions the tank could possibly reach at that tick
  function addThreat(p, life, grace, soft, delay, me) {
    for (let t = Math.max(delay, grace, 0); t < H && t - delay < life; t++) {
      const i = (t - delay) * 4 + 2;
      const reach = C.TANK_SPEED * (t + 1) + HIT + 8;
      if (Math.abs(p[i] - me.x) < reach && Math.abs(p[i + 1] - me.y) < reach) {
        slots[t].push(p[i], p[i + 1], soft);
      }
    }
  }

  // returns penalty, or -1 if the tank is hit
  function check(t, x, y) {
    const l = slots[t];
    let pen = 0;
    for (let k = 0; k < l.length; k += 3) {
      const dx = l[k] - x, dy = l[k + 1] - y, d2 = dx * dx + dy * dy;
      if (d2 >= 400) continue;
      const d = Math.sqrt(d2);
      if (l[k + 2]) {
        if (d < HIT + 3) pen += 36 / (1 + t / 12);
      } else if (d < HIT + 0.8) {
        return -1;
      } else if (d < HIT + 6) {
        pen += (HIT + 6 - d) * 6 / (1 + t / 15);
      }
    }
    return pen;
  }

  return {
    tick(obs) {
      const me = obs.self;
      const reach = H * (C.SHELL_SPEED + C.TANK_SPEED) + 30;
      for (let t = 0; t < H; t++) slots[t].length = 0;
      for (const s of obs.shells) {
        if (Math.abs(s.x - me.x) > reach || Math.abs(s.y - me.y) > reach) continue;
        const life = Math.min(H, s.ttl);
        addThreat(trace(s.x, s.y, s.vx, s.vy, life), life, s.mine ? C.SELF_GRACE - s.age : 0, 0, 0, me);
      }
      // imagined shells along each nearby gun barrel, now and shortly
      for (const e of obs.enemies) {
        if (Math.hypot(e.x - me.x, e.y - me.y) > 240) continue;
        const old = prev[e.id];
        const spin = old ? wrap(e.angle - old.angle) : 0;
        for (const lead of [0, 10]) {
          const a = e.angle + spin * lead;
          let x = e.x + Math.cos(a) * 14.5, y = e.y + Math.sin(a) * 14.5;
          if (inWall(x, y)) { x = e.x; y = e.y; }
          addThreat(trace(x, y, Math.cos(a) * C.SHELL_SPEED, Math.sin(a) * C.SHELL_SPEED, H - lead),
            H - lead, 0, 1, lead, me);
        }
      }

      const wp = waypoint(obs);

      let target = null, aim = 0, td = 230;
      for (const e of obs.enemies) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (d >= td || !clearLine(me.x, me.y, e.x, e.y)) continue;
        const old = prev[e.id];
        const vx = old ? e.x - old.x : 0, vy = old ? e.y - old.y : 0;
        const t = Math.max(0, d - 14.5) / C.SHELL_SPEED;
        target = { x: e.x, y: e.y, vx, vy };
        aim = Math.atan2(e.y + vy * t * 0.7 - me.y, e.x + vx * t * 0.7 - me.x);
        td = d;
      }

      let best = null, bestScore = -Infinity;
      const path = new Float64Array(H * 2);
      for (const a of ACTIONS) {
        const first = { x: me.x, y: me.y, a: me.angle };
        let pen1 = 0, alive1 = H, midA = me.angle;
        for (let t = 0; t < SEG; t++) {
          stepTank(first, a[0], a[1], 1);
          path[t * 2] = first.x; path[t * 2 + 1] = first.y;
          if (t === 7) midA = first.a;
          const p = check(t, first.x, first.y);
          if (p < 0) { alive1 = t; break; }
          pen1 += p;
        }
        for (const b of ACTIONS) {
          let pen = pen1, alive = alive1;
          const s = { x: first.x, y: first.y, a: first.a };
          for (let t = SEG; t < H && alive === H; t += 2) {
            const ox = s.x, oy = s.y;
            stepTank(s, b[0], b[1], 2);
            const mx = (ox + s.x) / 2, my = (oy + s.y) / 2;
            path[t * 2] = mx; path[t * 2 + 1] = my;
            path[t * 2 + 2] = s.x; path[t * 2 + 3] = s.y;
            const p = check(t, mx, my);
            if (p < 0) { alive = t; break; }
            const q = check(t + 1, s.x, s.y);
            if (q < 0) { alive = t + 1; break; }
            pen += p + q;
          }
          let score = alive * 10000 - pen;
          if (alive === H) {
            const midX = path[42], midY = path[43];
            score -= Math.hypot(wp.x - midX, wp.y - midY) * 1.3;
            score -= Math.abs(wrap(Math.atan2(wp.y - midY, wp.x - midX) - midA)) * 3;
            if (target) score -= Math.abs(wrap(aim - midA)) * (td < 150 ? 45 : 18);
            for (const e of obs.enemies) {
              const d = Math.hypot(e.x - midX, e.y - midY);
              if (d < 80) score -= (80 - d) * 2;
            }
            if (a[0] === 0) score -= 3;
          }
          if (score > bestScore) {
            bestScore = score;
            best = { a, alive, path: path.slice() };
          }
          if (alive1 < H) break;
        }
      }

      let fire = false;
      const limit = obs.enemies.length > 2 ? 3 : 4;
      if (target && me.cooldown <= 1 && me.shellsLive < limit && best.alive === H) {
        const s = { x: me.x, y: me.y, a: me.angle };
        stepTank(s, best.a[0], best.a[1], 1);
        const vx = Math.cos(s.a) * C.SHELL_SPEED, vy = Math.sin(s.a) * C.SHELL_SPEED;
        let x = s.x + Math.cos(s.a) * 14.5, y = s.y + Math.sin(s.a) * 14.5;
        if (!inWall(x, y)) {
          const p = trace(x, y, vx, vy, H);
          let hits = false, px = x, py = y;
          for (let k = 0; k < H * 2 && !hits; k++) {
            const qx = p[k * 2], qy = p[k * 2 + 1];
            // stop at the first bounce: direct shots only
            if (Math.abs(qx - px - vx / 2) > 0.01 || Math.abs(qy - py - vy / 2) > 0.01) break;
            px = qx; py = qy;
            const f = Math.min((k + 1) / 2, 30) * 0.7;
            if (Math.hypot(qx - target.x - target.vx * f, qy - target.y - target.vy * f) < HIT - 3) hits = true;
          }
          if (hits) {
            fire = true;
            for (let k = C.SELF_GRACE * 2; k < H * 2; k++) {
              const t = k >> 1;
              if (Math.hypot(p[k * 2] - best.path[t * 2], p[k * 2 + 1] - best.path[t * 2 + 1]) < HIT + 3) {
                fire = false;
                break;
              }
            }
          }
        }
      }

      prev = {};
      for (const e of obs.enemies) prev[e.id] = { x: e.x, y: e.y, angle: e.angle };
      return { move: best.a[0], turn: best.a[1], fire };
    }
  };
}
