// Point Blank by claude-sonnet-5-5
// A relentless hunter that paths through the maze to close range, then fires only when the shell, combined with those already in flight, cuts off most of the enemy's physical escape routes. It dodges with two-stage movement lookahead and steers clear of the enemy's barrel line.
function makeBot(info) {
  const C = info.constants, M = info.maze;
  const TR = C.TANK_R, SR = C.SHELL_R, CELL = M.cell, W = M.width, Hh = M.height;
  const HIT = TR + SR, H = 50, EH = 55, RES = 2;
  const GW = W * RES + 1, GH = Hh * RES + 1;
  const grid = new Uint8Array(GW * GH);
  for (const r of M.walls) {
    const x0 = Math.max(0, Math.ceil((r.x - SR) * RES)), x1 = Math.min(GW - 1, Math.floor((r.x + r.w + SR) * RES));
    const y0 = Math.max(0, Math.ceil((r.y - SR) * RES)), y1 = Math.min(GH - 1, Math.floor((r.y + r.h + SR) * RES));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid[y * GW + x] = 1;
  }
  function solid(x, y) {
    if (x < 0 || y < 0 || x > W || y > Hh) return true;
    return grid[Math.round(y * RES) * GW + Math.round(x * RES)] === 1;
  }
  const near = [];
  for (let r = 0; r < M.rows; r++) for (let c = 0; c < M.cols; c++) {
    const x0 = c * CELL - TR - 4, x1 = (c + 1) * CELL + TR + 4;
    const y0 = r * CELL - TR - 4, y1 = (r + 1) * CELL + TR + 4;
    near.push(M.walls.filter(w => w.x <= x1 && w.x + w.w >= x0 && w.y <= y1 && w.y + w.h >= y0));
  }
  const col = x => Math.max(0, Math.min(M.cols - 1, Math.floor(x / CELL)));
  const row = y => Math.max(0, Math.min(M.rows - 1, Math.floor(y / CELL)));
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = v => Math.max(-1, Math.min(1, v));

  function step(s, m, t) {
    s.a += t * C.TURN_RATE;
    const v = m >= 0 ? m * C.TANK_SPEED : m * C.TANK_REVERSE;
    s.x += Math.cos(s.a) * v;
    s.y += Math.sin(s.a) * v;
    const list = near[row(s.y) * M.cols + col(s.x)];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const px = s.x < w.x ? w.x : s.x > w.x + w.w ? w.x + w.w : s.x;
      const py = s.y < w.y ? w.y : s.y > w.y + w.h ? w.y + w.h : s.y;
      const dx = s.x - px, dy = s.y - py, d2 = dx * dx + dy * dy;
      if (d2 < TR * TR && d2 > 1e-9) {
        const d = Math.sqrt(d2);
        s.x = px + dx / d * TR;
        s.y = py + dy / d * TR;
      }
    }
  }

  // path[4k..4k+3] holds the two half-step positions during tick k+1
  function trace(x, y, vx, vy, n, graceTicks, mine) {
    const p = new Float32Array(n * 4);
    for (let k = 0; k < n; k++) {
      for (let h = 0; h < 2; h++) {
        const nx = x + vx / 2;
        if (solid(nx, y)) vx = -vx; else x = nx;
        const ny = y + vy / 2;
        if (solid(x, ny)) vy = -vy; else y = ny;
        p[k * 4 + h * 2] = x;
        p[k * 4 + h * 2 + 1] = y;
      }
    }
    return { p, n, grace: graceTicks, mine };
  }

  // distance from tank to a shell during tick k (1-based)
  function gap(sh, k, x, y) {
    const i = (k - 1) * 4, p = sh.p;
    const a = (p[i] - x) ** 2 + (p[i + 1] - y) ** 2;
    const b = (p[i + 2] - x) ** 2 + (p[i + 3] - y) ** 2;
    return Math.sqrt(Math.min(a, b));
  }

  const ACTS = [];
  for (const m of [1, 0, -1]) for (const t of [0, -1, 1]) ACTS.push([m, t]);

  // best survival time (and clearance) achievable after starting with action a
  function survive(me, a, shells) {
    const SEG = 9;
    const s = { x: me.x, y: me.y, a: me.angle };
    let clear = 20;
    function check(st, k) {
      let c = 20;
      for (let i = 0; i < shells.length; i++) {
        const sh = shells[i];
        if (k <= sh.grace || k > sh.n) continue;
        const d = gap(sh, k, st.x, st.y) - HIT - 0.8;
        if (d <= 0) return -1;
        if (d < c) c = d;
      }
      return c;
    }
    for (let k = 1; k <= SEG; k++) {
      step(s, a[0], a[1]);
      const c = check(s, k);
      if (c < 0) return { time: k - 1, clear: 0 };
      if (c < clear) clear = c;
    }
    if (!shells.length) return { time: H, clear: 20 };
    let bestT = 0, bestC = 0;
    for (const b of ACTS) {
      const q = { x: s.x, y: s.y, a: s.a };
      let k = SEG + 1, cl = clear;
      for (; k <= H; k++) {
        step(q, b[0], b[1]);
        const c = check(q, k);
        if (c < 0) break;
        if (c < cl) cl = c;
      }
      const time = k - 1;
      if (time > bestT || (time === bestT && cl > bestC)) { bestT = time; bestC = cl; }
      if (bestT === H && bestC > 8) break;
    }
    return { time: bestT, clear: bestC };
  }

  function enemyRoutes(e) {
    const out = [];
    for (const a of ACTS) {
      for (const b of ACTS) {
        const s = { x: e.x, y: e.y, a: e.angle };
        const p = new Float32Array(EH * 2);
        for (let k = 0; k < EH; k++) {
          const c = k < 10 ? a : b;
          step(s, c[0], c[1]);
          p[k * 2] = s.x;
          p[k * 2 + 1] = s.y;
        }
        out.push(p);
      }
    }
    return out;
  }

  function hits(route, sh) {
    const n = Math.min(EH, sh.n);
    for (let k = 1; k <= n; k++) {
      if (gap(sh, k, route[2 * k - 2], route[2 * k - 1]) < HIT - 0.5) return k;
    }
    return 0;
  }

  function newShot(x, y, a, n) {
    const d = TR + SR + 1, c = Math.cos(a), s = Math.sin(a);
    let sx = x + c * d, sy = y + s * d;
    if (solid(sx, sy)) { sx = x; sy = y; }
    return trace(sx, sy, c * C.SHELL_SPEED, s * C.SHELL_SPEED, n, C.SELF_GRACE, true);
  }

  function pathTarget(me, e) {
    const sc = col(me.x), sr = row(me.y), gc = col(e.x), gr = row(e.y);
    const dist = new Array(M.cols * M.rows).fill(-1);
    const q = [gr * M.cols + gc];
    dist[q[0]] = 0;
    const nbrs = i => {
      const r = Math.floor(i / M.cols), c = i % M.cols, w = M.cells[r][c], out = [];
      if (!w.n && r > 0) out.push(i - M.cols);
      if (!w.s && r < M.rows - 1) out.push(i + M.cols);
      if (!w.w && c > 0) out.push(i - 1);
      if (!w.e && c < M.cols - 1) out.push(i + 1);
      return out;
    };
    for (let h = 0; h < q.length; h++) {
      for (const j of nbrs(q[h])) if (dist[j] < 0) { dist[j] = dist[q[h]] + 1; q.push(j); }
    }
    let cur = sr * M.cols + sc;
    const steps = dist[cur];
    const center = i => ({ x: (i % M.cols + 0.5) * CELL, y: (Math.floor(i / M.cols) + 0.5) * CELL });
    const chain = [];
    for (let n = 0; n < 2 && dist[cur] > 0; n++) {
      cur = nbrs(cur).find(j => dist[j] === dist[cur] - 1);
      chain.push(center(cur));
    }
    let target = chain[0] || { x: e.x, y: e.y };
    if (chain[1] && clearLine(me.x, me.y, chain[1].x, chain[1].y, TR - SR + 1)) target = chain[1];
    return { target, steps };
  }

  function clearLine(x0, y0, x1, y1, r) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < 1) return true;
    const ox = -(y1 - y0) / d * r, oy = (x1 - x0) / d * r;
    for (let t = 0; t <= d; t += 3) {
      const x = x0 + (x1 - x0) * t / d, y = y0 + (y1 - y0) * t / d;
      if (solid(x, y) || solid(x + ox, y + oy) || solid(x - ox, y - oy)) return false;
    }
    return true;
  }

  // search for a firing angle (direct or banked) that reaches the enemy soon
  function findAim(me, e) {
    let best = null, bestScore = 1e9;
    for (let i = -24; i <= 24; i++) {
      const off = i * C.TURN_RATE * 0.75;
      const sh = newShot(me.x, me.y, me.angle + off, 45);
      for (let k = 1; k <= 45; k++) {
        if (k > C.SELF_GRACE && gap(sh, k, me.x, me.y) < HIT) {
          if (gap(sh, k, e.x, e.y) >= HIT) break;
        }
        const d = gap(sh, k, e.x, e.y);
        if (d < HIT - 3) {
          const score = k + Math.abs(off) * 14 + d * 0.4;
          if (score < bestScore) { bestScore = score; best = off; }
          break;
        }
      }
    }
    return best;
  }

  return {
    tick(obs) {
      const me = obs.self, e = obs.enemy;
      const shells = obs.shells.map(s => trace(s.x, s.y, s.vx, s.vy, Math.max(0, Math.min(EH, s.ttl)),
        s.mine ? Math.max(0, C.SELF_GRACE - s.age) : 0, s.mine));
      const dist = Math.hypot(e.x - me.x, e.y - me.y);

      // desired hunting motion
      const nav = pathTarget(me, e);
      const los = clearLine(me.x, me.y, e.x, e.y, SR);
      const aim = (dist < 220 || nav.steps <= 3) ? findAim(me, e) : null;
      let dm = 0, dt = 0;
      if (aim !== null) {
        dt = clamp(aim / C.TURN_RATE);
        dm = dist > 90 && Math.abs(aim) < 0.35 ? 0.8 : dist < 40 ? -0.6 : 0;
      } else {
        const tg = los && dist < 130 ? e : nav.target;
        const diff = wrap(Math.atan2(tg.y - me.y, tg.x - me.x) - me.angle);
        dt = clamp(diff / C.TURN_RATE);
        dm = Math.abs(diff) < 0.5 ? 1 : Math.abs(diff) < 1.3 ? 0.4 : 0;
        if (los && dist < 60) dm = 0;
      }

      // shells the enemy could fire right now (soft threats)
      const ghosts = [];
      if (dist < 230) {
        for (const o of [-0.13, 0, 0.13]) {
          const g = newShot(e.x, e.y, e.angle + o, 40);
          g.grace = 1;
          ghosts.push(g);
        }
      }

      const cands = [[dm, dt]].concat(ACTS);
      const results = cands.map(a => {
        const r = survive(me, a, shells);
        let score = r.time * 1000 + Math.min(r.clear, 6) * 4;
        score -= Math.abs(a[1] - dt) * 14 + Math.abs(a[0] - dm) * 10;
        if (ghosts.length) {
          const g = survive(me, a, ghosts);
          if (g.time < H) score -= (H - g.time) * (dist < 100 ? 0.7 : 1.2);
        }
        return { a, r, score };
      });
      results.sort((p, q) => q.score - p.score);
      const best = results[0];
      let move = best.a[0], turn = best.a[1], fire = false;

      if (me.cooldown <= 0 && me.shellsLive < C.MAX_SHELLS && dist < 300) {
        let routes = null, base = null, baseCount = 0;
        const options = [best];
        for (const r of results.slice(1)) {
          if (options.length >= 5) break;
          if (r.r.time >= best.r.time && Math.abs(r.a[0] - move) <= 1) options.push(r);
        }
        let chosen = null, chosenCov = 0;
        for (const opt of options) {
          const s = { x: me.x, y: me.y, a: me.angle };
          step(s, opt.a[0], opt.a[1]);
          const shot = newShot(s.x, s.y, s.a, EH);
          // quick rejection: the shot must pass near the enemy
          let close = false;
          for (let k = 1; k <= EH && !close; k++) {
            if (gap(shot, k, e.x, e.y) < HIT + Math.min(45, k * 1.4)) close = true;
          }
          if (!close) continue;
          if (!routes) {
            routes = enemyRoutes(e);
            const mine = shells.filter(sh => sh.mine);
            base = routes.map(rt => mine.some(sh => hits(rt, sh) > 0));
            baseCount = base.filter(Boolean).length;
          }
          let added = 0;
          for (let i = 0; i < routes.length; i++) if (!base[i] && hits(routes[i], shot)) added++;
          const total = (baseCount + added) / routes.length;
          const gain = added / routes.length;
          let need = [0.5, 0.55, 0.65, 0.78, 0.9][me.shellsLive];
          if (obs.ticksLeft < 600) need -= 0.15;
          const worth = (total >= need && gain >= 0.12) || gain >= need;
          if (!worth || total <= chosenCov) continue;
          const safe = survive(me, opt.a, shells.concat([shot]));
          if (safe.time < H) continue;
          chosen = opt;
          chosenCov = total;
        }
        if (chosen) {
          move = chosen.a[0];
          turn = chosen.a[1];
          fire = true;
        }
      }
      return { move, turn, fire };
    },
  };
}
