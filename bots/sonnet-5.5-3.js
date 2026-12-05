// Ghost Warden by claude-sonnet-5-5
// A pure evader that stays out of enemy sightlines, crowds and dead ends, takes only quick or self-defence shots, and uses boxes mainly for denial and traps. To keep ticks cheap, it alternates dodge planning and aiming, prunes unreachable threats and skips manoeuvres that cannot beat the current best.
function makeBot(info) {
  const K = info.constants, M = info.maze, CS = M.cell, COLS = M.cols, ROWS = M.rows, N = COLS * ROWS;
  const W = M.width, HT = M.height, R = K.TANK_R, H = 42, PRE = 8;
  const GW = W * 2, GH = HT * 2;

  // collision bitmaps (half-pixel resolution)
  function grid(r) {
    const g = new Uint8Array(GW * GH);
    for (const w of M.walls) {
      const x0 = Math.max(0, Math.ceil((w.x - r) * 2)), x1 = Math.min(GW - 1, Math.floor((w.x + w.w + r) * 2));
      const y0 = Math.max(0, Math.ceil((w.y - r) * 2)), y1 = Math.min(GH - 1, Math.floor((w.y + w.h + r) * 2));
      for (let y = y0; y <= y1; y++) g.fill(1, y * GW + x0, y * GW + x1 + 1);
    }
    return g;
  }
  const gShell = grid(K.SHELL_R), gSmall = grid(K.PELLET_R), gBurst = grid(K.BURST_R), gMis = grid(K.MISSILE_R);
  const solid = (g, x, y) => x < 0 || y < 0 || x >= W || y >= HT || g[((y * 2) | 0) * GW + ((x * 2) | 0)] === 1;

  const near = [];
  for (let c = 0; c < N; c++) {
    const x = (c % COLS) * CS, y = ((c / COLS) | 0) * CS;
    near.push(M.walls.filter(w => w.x < x + CS + 16 && w.x + w.w > x - 16 && w.y < y + CS + 16 && w.y + w.h > y - 16));
  }
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const cellOf = (x, y) => clamp((y / CS) | 0, 0, ROWS - 1) * COLS + clamp((x / CS) | 0, 0, COLS - 1);
  const cx = c => (c % COLS + 0.5) * CS, cy = c => (((c / COLS) | 0) + 0.5) * CS;
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

  // maze graph and all-pairs paths
  const adj = [];
  for (let c = 0; c < N; c++) {
    const q = M.cells[(c / COLS) | 0][c % COLS], a = [];
    if (!q.n && c >= COLS) a.push(c - COLS);
    if (!q.s && c < N - COLS) a.push(c + COLS);
    if (!q.w && c % COLS) a.push(c - 1);
    if (!q.e && c % COLS < COLS - 1) a.push(c + 1);
    adj.push(a);
  }
  const dist = new Int16Array(N * N).fill(999), nxt = new Int16Array(N * N);
  for (let goal = 0; goal < N; goal++) {
    const q = [goal];
    dist[goal * N + goal] = 0; nxt[goal * N + goal] = goal;
    for (let i = 0; i < q.length; i++) for (const v of adj[q[i]]) {
      if (dist[v * N + goal] === 999) { dist[v * N + goal] = dist[q[i] * N + goal] + 1; nxt[v * N + goal] = q[i]; q.push(v); }
    }
  }
  // cell-to-cell sightlines, computed once
  const vis = new Uint8Array(N * N);
  for (let a = 0; a < N; a++) for (let b = a; b < N; b++) {
    const dx = cx(b) - cx(a), dy = cy(b) - cy(a), d = Math.hypot(dx, dy);
    if (d > 330) continue;
    const n = Math.ceil(d / 4);
    let clear = 1;
    for (let i = 1; i < n && clear; i++) if (solid(gShell, cx(a) + dx * i / n, cy(a) + dy * i / n)) clear = 0;
    vis[a * N + b] = vis[b * N + a] = clear;
  }

  function stepTank(p, move, turn) {
    p.a += turn * K.TURN_RATE;
    const s = move > 0 ? move * K.TANK_SPEED : move * K.TANK_REVERSE;
    p.x += Math.cos(p.a) * s; p.y += Math.sin(p.a) * s;
    const list = near[cellOf(p.x, p.y)];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const dx = p.x - clamp(p.x, w.x, w.x + w.w), dy = p.y - clamp(p.y, w.y, w.y + w.h), d2 = dx * dx + dy * dy;
      if (d2 < R * R && d2 > 1e-9) {
        const k = R / Math.sqrt(d2) - 1;
        p.x += dx * k; p.y += dy * k;
      }
    }
  }

  // projectile path: two points per tick
  function trace(g, x, y, vx, vy, ticks, maxBounce) {
    const pts = new Float32Array(ticks * 4);
    let n = 0, b = 0;
    for (let i = 0; i < ticks * 2; i++) {
      let nx = x + vx / 2;
      if (g && solid(g, nx, y)) { vx = -vx; b++; nx = x; }
      x = nx;
      let ny = y + vy / 2;
      if (g && solid(g, x, ny)) { vy = -vy; b++; ny = y; }
      y = ny;
      if (b > maxBounce) break;
      pts[n++] = x; pts[n++] = y;
    }
    return { p: pts, n: n >> 1 };
  }

  let threats = [], missiles = [], mines = [], boom = [];
  // keep only threats the tank could actually reach within the horizon
  function addThreat(me, tr, rad, from, soft) {
    const h = R + rad, p = tr.p;
    for (let t = from; t * 2 + 1 < tr.n && t < H; t++) {
      const dx = p[t * 4 + 2] - me.x, dy = p[t * 4 + 3] - me.y, reach = h + 13 + 1.6 * (t + 1);
      if (dx * dx + dy * dy < reach * reach) {
        threats.push({ p, n: tr.n, from: t, soft, hit: (h + 0.8) * (h + 0.8), graze: (h + 7) * (h + 7) });
        return;
      }
    }
  }

  function muzzle(t, ang, off) {
    let x = t.x + Math.cos(ang) * off, y = t.y + Math.sin(ang) * off;
    if (solid(gSmall, x, y)) { x = t.x; y = t.y; }
    return [x, y];
  }
  function shot(t, ang, speed, g, ticks, maxB) {
    const m = muzzle(t, ang, R + K.SHELL_R + 1);
    return trace(g, m[0], m[1], Math.cos(ang) * speed, Math.sin(ang) * speed, ticks, maxB);
  }

  function steerMissile(m, tx, ty) {
    const mc = cellOf(m.x, m.y), tc = cellOf(tx, ty);
    let gx = tx, gy = ty;
    if (mc !== tc) { const n = nxt[mc * N + tc]; gx = cx(n); gy = cy(n); }
    const d = wrap(Math.atan2(gy - m.y, gx - m.x) - m.a);
    m.a += clamp(d, -K.MISSILE_TURN, K.MISSILE_TURN);
    m.x += Math.cos(m.a) * K.MISSILE_SPEED; m.y += Math.sin(m.a) * K.MISSILE_SPEED;
    if (solid(gMis, m.x, m.y)) m.dead = true;
  }

  function evalSeg(st, move, turn, t0, t1, traj) {
    const p = st.p;
    for (let t = t0; t < t1; t++) {
      stepTank(p, move, turn);
      traj[t * 2] = p.x; traj[t * 2 + 1] = p.y;
      let dead = false;
      for (let i = 0; i < threats.length; i++) {
        const th = threats[i];
        if (t < th.from || t * 2 + 1 >= th.n) continue;
        const a = t * 4, q = th.p;
        let dx = q[a] - p.x, dy = q[a + 1] - p.y, d = dx * dx + dy * dy;
        dx = q[a + 2] - p.x; dy = q[a + 3] - p.y;
        const e = dx * dx + dy * dy;
        if (e < d) d = e;
        if (d < th.graze) {
          if (th.soft) {
            if (d < th.hit && !st.seen[i]) { st.seen[i] = 1; st.pen += th.soft * (1 - t / (H + 10)); }
          } else if (d < th.hit) dead = true;
          else st.pen += 12 * (1 - t / H);
        }
      }
      for (let i = 0; i < st.mis.length; i++) {
        const m = st.mis[i];
        if (m.dead || t >= m.ttl) continue;
        steerMissile(m, p.x, p.y);
        if (!m.dead && m.age + t >= K.MISSILE_GRACE * m.own) {
          const dx = m.x - p.x, dy = m.y - p.y, h = R + K.MISSILE_R + 2;
          if (dx * dx + dy * dy < h * h) dead = true;
        }
      }
      for (let i = 0; i < mines.length; i++) {
        const m = mines[i];
        if (t < m.arm || st.mineHit) continue;
        const dx = m.x - p.x, dy = m.y - p.y;
        if (dx * dx + dy * dy < m.r * m.r) { st.mineHit = true; st.pen += m.cost; }
      }
      for (let i = 0; i < boom.length; i++) {
        if (t === boom[i].t) {
          const d = Math.hypot(boom[i].x - p.x, boom[i].y - p.y);
          if (d < 200) st.pen += 9000 / (1 + d / 25);
        }
      }
      if (dead) { st.surv = t; return false; }
    }
    return true;
  }

  const clone = s => ({ p: { x: s.p.x, y: s.p.y, a: s.p.a }, pen: s.pen, surv: s.surv, mineHit: s.mineHit, seen: s.seen.slice(), mis: s.mis.map(m => ({ x: m.x, y: m.y, a: m.a, age: m.age, ttl: m.ttl, own: m.own, dead: m.dead })) });

  const prev = {}, enemyMines = [];
  let goal = -1, goalTimer = 0, way = [0, 0];
  let plan = null, planScore = 0, planTraj = new Float32Array(H * 2);

  function chooseGoal(obs, me) {
    const here = cellOf(me.x, me.y);
    const en = obs.enemies.map(e => ({ e, c: cellOf(e.x, e.y) }));
    const risk = new Float64Array(N);
    for (let c = 0; c < N; c++) {
      let r = adj[c].length === 1 ? 4 : adj[c].length === 2 ? 0.8 : 0;
      for (const o of en) {
        const d = dist[c * N + o.c] + 0.6;
        r += 40 / (d * d);
        if (vis[c * N + o.c]) r += 3 * (1 - Math.hypot(cx(c) - o.e.x, cy(c) - o.e.y) / 380) + (o.e.weapon ? 1 : 0);
      }
      risk[c] = r;
    }
    for (const m of obs.mines) risk[cellOf(m.x, m.y)] += 3;
    // risk-weighted shortest paths from here
    const cost = new Float64Array(N).fill(1e9), done = new Uint8Array(N), first = new Int16Array(N).fill(here);
    cost[here] = 0;
    for (let i = 0; i < N; i++) {
      let u = -1;
      for (let c = 0; c < N; c++) if (!done[c] && (u < 0 || cost[c] < cost[u])) u = c;
      done[u] = 1;
      for (const v of adj[u]) {
        const nc = cost[u] + 1 + risk[v] * 0.7;
        if (nc < cost[v]) { cost[v] = nc; first[v] = u === here ? v : first[u]; }
      }
    }
    let best = here, bs = -1e9;
    for (let c = 0; c < N; c++) {
      const s = -risk[c] * 2 - cost[c] * 0.45 + (c === goal ? 1.2 : 0);
      if (s > bs) { bs = s; best = c; }
    }
    let low = 22;
    if (!me.weapon) for (const b of obs.pickups) {
      const c = cellOf(b.x, b.y), d = dist[here * N + c];
      let rival = 99;
      for (const o of en) if (!o.e.weapon) rival = Math.min(rival, dist[o.c * N + c]);
      if (d <= rival + (d < 3 ? 1 : 0) && cost[c] < low) { low = cost[c]; best = c; }
    }
    goal = best;
    // waypoint, skipping ahead one cell when the corridor is straight
    if (best === here) way = [cx(here), cy(here)];
    else {
      const a = first[best];
      way = [cx(a), cy(a)];
      if (a !== best) {
        const b = nxt[a * N + best];
        if (b - a === a - here) way = [cx(b), cy(b)];
      }
    }
  }

  const acts = [[0, 0], [1, 0], [1, 1], [1, -1], [0, 1], [0, -1], [-1, 0], [-1, 1], [-1, -1]];

  function makePlan(obs, me) {
    threats = []; boom = []; missiles = []; mines = [];
    for (const m of obs.mines) mines.push({ x: m.x, y: m.y, arm: m.armed ? 0 : m.armsIn, r: K.MINE_BLAST + 2, cost: 40000 });
    for (const m of enemyMines) mines.push({ x: m.x, y: m.y, arm: Math.max(0, K.MINE_ARM - (obs.tick - m.born)), r: K.MINE_TRIGGER + 5, cost: 30000 });
    mines = mines.filter(m => Math.hypot(m.x - me.x, m.y - me.y) < 120);

    const add = (s, rad, g, grace, maxB) => {
      const ttl = Math.min(H, s.ttl === undefined ? H : s.ttl);
      if (ttl < 1 || Math.hypot(s.x - me.x, s.y - me.y) > (Math.hypot(s.vx, s.vy) + 1.7) * ttl + 30) return;
      addThreat(me, trace(g, s.x, s.y, s.vx, s.vy, ttl, maxB), rad, s.owner === me.id ? Math.max(0, grace - s.age) : 0, 0);
    };
    for (const s of obs.shells) {
      if (s.kind === 'burst') {
        add(s, K.BURST_R + 2, gBurst, K.SELF_GRACE, 1e9);
        if (s.ttl < H) {
          const tr = trace(gBurst, s.x, s.y, s.vx, s.vy, Math.max(1, s.ttl), 1e9);
          boom.push({ x: tr.p[tr.n * 2 - 2], y: tr.p[tr.n * 2 - 1], t: Math.max(0, s.ttl - 1) });
        }
      } else if (s.kind === 'pellet') add(s, K.PELLET_R, gSmall, K.SELF_GRACE, 1e9);
      else add(s, K.SHELL_R, gShell, K.SELF_GRACE, 1e9);
    }
    for (const s of obs.lasers) add(s, K.LASER_R, gSmall, s.bounces ? 0 : 1e4, K.LASER_BOUNCES - s.bounces);
    for (const s of obs.rockets) add(s, K.ROCKET_R, null, K.ROCKET_GRACE, 1e9);
    for (const s of obs.fragments) add(s, K.FRAG_R, null, 0, 1e9);
    for (const m of obs.missiles) {
      if (Math.hypot(m.x - me.x, m.y - me.y) > 220) continue;
      const sim = { x: m.x, y: m.y, a: m.angle, age: m.age, ttl: m.ttl, own: m.owner === me.id ? 1 : 0, dead: false };
      const tg = obs.tanks[m.target];
      if (m.target === me.id || !tg || !tg.alive) missiles.push(sim);
      else {
        const p = new Float32Array(H * 4);
        let n = 0;
        for (let t = 0; t < H && t < m.ttl && !sim.dead; t++) {
          steerMissile(sim, tg.x, tg.y);
          p[n * 2] = p[n * 2 + 2] = sim.x; p[n * 2 + 1] = p[n * 2 + 3] = sim.y; n += 2;
        }
        addThreat(me, { p, n }, K.MISSILE_R + 3, 0, 0);
      }
    }
    // soft threats: what each nearby enemy could fire right now
    for (const e of obs.enemies) {
      const d = Math.hypot(e.x - me.x, e.y - me.y);
      if (e.frozen || d > 330) continue;
      const w = d < 150 ? 650 : 300;
      for (const off of [0, -0.17, 0.17]) addThreat(me, shot(e, e.angle + off, K.SHELL_SPEED, gShell, H, 1e9), K.SHELL_R + 1, 0, off ? w * 0.45 : w);
      if (e.weapon === 'laser') addThreat(me, shot(e, e.angle, K.LASER_SPEED, gSmall, H, 3), 4, 0, 700);
      if (e.weapon === 'rocket') addThreat(me, shot(e, e.angle, K.ROCKET_SPEED, null, H, 0), 6, 0, 700);
      if (e.weapon === 'shotgun') for (const off of [-0.3, -0.1, 0.1, 0.3]) addThreat(me, shot(e, e.angle + off, K.PELLET_SPEED, gSmall, H, 1e9), 3, 0, 350);
    }

    const traj = new Float32Array(H * 2);
    const root = { p: { x: me.x, y: me.y, a: me.angle }, pen: 0, surv: H + 1, mineHit: false, seen: new Uint8Array(threats.length), mis: missiles };
    const wd0 = Math.hypot(way[0] - me.x, way[1] - me.y);
    const order = plan ? [plan].concat(acts.filter(a => a !== plan)) : acts;
    let best = null, bestScore = -1e18;
    for (const a of order) {
      const s1 = clone(root);
      const alive = evalSeg(s1, a[0], a[1], 0, PRE, traj);
      const px = s1.p.x, py = s1.p.y;
      const wx = way[0] - px, wy = way[1] - py, wd = Math.hypot(wx, wy);
      let extra = (wd0 - wd) * 6;
      if (wd > 12) extra += 18 * Math.cos(Math.atan2(wy, wx) - s1.p.a) * (a[0] < 0 ? -0.5 : 1);
      for (const e of obs.enemies) {
        const d = Math.hypot(e.x - px, e.y - py);
        if (d < 110) extra -= (110 - d) * 2;
      }
      if (a[0] === 0 && a[1] === 0) extra -= 1;
      // skip manoeuvres that cannot beat the current best
      if (alive && (H + 1) * 1000 - s1.pen + extra <= bestScore) continue;
      for (let j = 0; j < (alive ? 7 : 1); j++) {
        let s = s1;
        if (alive) { s = clone(s1); evalSeg(s, acts[j][0], acts[j][1], PRE, H, traj); }
        const sc = s.surv * 1000 - s.pen + extra;
        if (sc > bestScore) {
          bestScore = sc; best = a; planTraj.set(traj);
          if (s.surv <= H) planTraj.fill(-999, s.surv * 2);
        }
        if (s.surv > H && s.pen === s1.pen) break;
      }
    }
    plan = best; planScore = bestScore;
  }

  function shoot(obs, me, out) {
    const pose = { x: me.x, y: me.y, a: me.angle };
    stepTank(pose, out.move, out.turn);

    const selfSafe = (tr, rad, from, until) => {
      const h = R + rad + 4;
      for (let t = from; t * 2 + 1 < tr.n && t < until; t++) {
        const k = Math.min(t, H - 1), x = planTraj[k * 2], y = planTraj[k * 2 + 1];
        if (x === -999) return false;
        for (let q = 0; q < 2; q++) {
          const dx = tr.p[t * 4 + q * 2] - x, dy = tr.p[t * 4 + q * 2 + 1] - y;
          if (dx * dx + dy * dy < h * h) return false;
        }
      }
      return true;
    };
    // first tick at which the path meets a predicted enemy
    const hits = (tr, rad, lead, slack) => {
      const h2 = (R + rad - slack) * (R + rad - slack);
      for (let t = 0; t * 2 + 1 < tr.n; t++) {
        const x = tr.p[t * 4 + 2], y = tr.p[t * 4 + 3];
        for (const e of obs.enemies) {
          const k = e.frozen ? 0 : Math.min(t, lead);
          const dx = x - e.x - e.vx * k, dy = y - e.y - e.vy * k;
          if (dx * dx + dy * dy < h2) return t;
        }
      }
      return -1;
    };

    if (me.cooldown <= 1 && me.shellsLive < 4) {
      const lim = obs.enemies.some(e => e.frozen) ? 130 : me.shellsLive < 2 ? 55 : 32;
      const tr = shot(pose, pose.a, K.SHELL_SPEED, gShell, 130, 1e9);
      const led = hits(tr, K.SHELL_R, 25, 1), now = hits(tr, K.SHELL_R, 0, 2);
      if (((led >= 0 && led < lim) || (now >= 0 && now < 28)) && selfSafe(tr, K.SHELL_R, K.SELF_GRACE, 1e9)) out.fire = true;
    }

    const w = me.weapon;
    if (w === 'laser') {
      const tr = shot(pose, pose.a, K.LASER_SPEED, gSmall, 40, K.LASER_BOUNCES);
      const t = hits(tr, K.LASER_R, 12, 2);
      if (t >= 0 && selfSafe(tr, K.LASER_R, 2, t + 1)) out.special = true;
    } else if (w === 'rocket') {
      const t = hits(shot(pose, pose.a, K.ROCKET_SPEED, null, 45, 0), K.ROCKET_R, 25, 3);
      if (t >= 0) out.special = true;
    } else if (w === 'shotgun') {
      let n = 0, safe = true;
      if (obs.enemy && Math.hypot(obs.enemy.x - me.x, obs.enemy.y - me.y) < 200) {
        for (let i = 0; i < K.PELLETS && safe; i++) {
          const a = pose.a + (i / (K.PELLETS - 1) - 0.5) * K.PELLET_SPREAD;
          const tr = shot(pose, a, K.PELLET_SPEED, gSmall, 70, 1e9);
          const t = hits(tr, K.PELLET_R, 12, 1);
          if (t >= 0 && t < 30) n++;
          if (!selfSafe(tr, K.PELLET_R - 2, K.SELF_GRACE, 1e9)) safe = false;
        }
        if (n >= 2 && safe) out.special = true;
      }
    } else if (w === 'burst') {
      const tr = shot(pose, pose.a, K.BURST_SPEED, gBurst, 110, 1e9);
      const t = hits(tr, K.BURST_R, 20, 2);
      if (t > 45 && selfSafe(tr, K.BURST_R, K.SELF_GRACE, t) && Math.hypot(tr.p[t * 4] - me.x, tr.p[t * 4 + 1] - me.y) > 130) out.special = true;
    } else if (w === 'mine') {
      const here = cellOf(me.x, me.y);
      if (planScore > H * 900 && out.move !== 0 && adj[here].length <= 2 && obs.enemies.some(e => dist[here * N + cellOf(e.x, e.y)] <= 3)) out.special = true;
    } else if (w === 'missile') {
      const here = cellOf(pose.x, pose.y);
      let tg = null, td = 99, second = 99;
      for (const e of obs.enemies) {
        const d = dist[here * N + cellOf(e.x, e.y)];
        if (d < td) { second = td; td = d; tg = e; } else if (d < second) second = d;
      }
      if (tg && td <= 5 && (td >= 2 || tg.frozen) && second >= 3) {
        const still = { p: { x: pose.x, y: pose.y, a: pose.a }, pen: 0, surv: H + 1, mineHit: false, seen: new Uint8Array(threats.length), mis: missiles.map(m => Object.assign({}, m)) };
        const safe = evalSeg(still, 0, 0, 0, H, new Float32Array(H * 2)) && still.pen < 250;
        const mz = muzzle(pose, pose.a, R + K.MISSILE_R + 1);
        const m = { x: mz[0], y: mz[1], a: pose.a, dead: false };
        for (let t = 0; safe && t < 240 && !m.dead; t++) {
          steerMissile(m, tg.x, tg.y);
          if (Math.hypot(m.x - tg.x, m.y - tg.y) < R + K.MISSILE_R) { out.special = true; out.fire = false; break; }
        }
      }
    }
  }

  return {
    tick(obs) {
      const me = obs.self;
      // infer enemy mine drops and enemy velocity
      for (const t of obs.tanks) {
        const o = prev[t.id];
        if (t.id !== me.id && o && o.weapon === 'mine' && !t.weapon && t.alive) enemyMines.push({ x: t.x, y: t.y, born: obs.tick });
        t.vx = o ? t.x - o.x : 0; t.vy = o ? t.y - o.y : 0;
        prev[t.id] = { x: t.x, y: t.y, weapon: t.weapon };
      }
      for (const e of obs.enemies) { const t = obs.tanks[e.id]; e.vx = t.vx; e.vy = t.vy; }
      while (enemyMines.length && obs.tick - enemyMines[0].born > K.MINE_LIFE) enemyMines.shift();
      if (me.frozen) { plan = null; return { move: 0, turn: 0, fire: false, special: false }; }

      goalTimer--;
      // alternate heavy work: dodge planning on one tick, goals and aiming on the next
      const planning = !plan || (obs.tick & 1) === 1;
      if (goal < 0 || (!planning && goalTimer <= 0)) { chooseGoal(obs, me); goalTimer = 10; }
      if (planning) makePlan(obs, me);
      const out = { move: plan[0], turn: plan[1], fire: false, special: false };
      if (!planning) shoot(obs, me, out);
      return out;
    }
  };
}
