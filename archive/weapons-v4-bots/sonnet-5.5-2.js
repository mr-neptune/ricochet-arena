// Lone Wolf by claude-sonnet-5-5
// An aggressive stalker that hunts frozen or isolated tanks at a tight stand-off, turning onto direct and bank shots and grabbing boxes it can win the race to, with a dodge override for incoming fire. Collision bitmaps, distance pruning and a staggered aim search keep each tick cheap.
function makeBot(info) {
  const C = info.constants, M = info.maze, S = 64, W = M.cols, N = W * M.rows;
  const H = 36, SEG = 9, FULL = H * 20, TAU = Math.PI * 2, GW = M.width * 2, GH = M.height * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const wrap = a => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
  const cellOf = (x, y) => clamp(Math.floor(y / S), 0, M.rows - 1) * W + clamp(Math.floor(x / S), 0, W - 1);
  const cx = i => (i % W) * S + 32, cy = i => Math.floor(i / W) * S + 32;

  // half-pixel collision bitmaps, one per radius
  const maps = new Map();
  function grid(r) {
    let g = maps.get(r);
    if (g) return g;
    const a = new Uint8Array(GW * GH);
    for (const w of M.walls) {
      const x0 = Math.max(0, Math.floor((w.x - r) * 2)), x1 = Math.min(GW, Math.ceil((w.x + w.w + r) * 2));
      const y0 = Math.max(0, Math.floor((w.y - r) * 2)), y1 = Math.min(GH, Math.ceil((w.y + w.h + r) * 2));
      for (let y = y0; y < y1; y++) a.fill(1, y * GW + x0, y * GW + x1);
    }
    g = { a, r, xm: M.width - r, ym: M.height - r };
    maps.set(r, g);
    return g;
  }
  const hit = (g, x, y) => x < g.r || y < g.r || x > g.xm || y > g.ym || g.a[(y * 2 | 0) * GW + (x * 2 | 0)] === 1;
  for (const r of [C.PELLET_R, C.LASER_R, C.SHELL_R, C.MISSILE_R, C.MISSILE_R + 1, C.BURST_R, 8, C.TANK_R, C.TANK_R + 0.5]) grid(r);
  const tankGrid = grid(C.TANK_R), leadGrid = grid(8), pathGrid = grid(C.TANK_R + 0.5);

  const buckets = [];
  for (let r = 0; r < M.rows; r++) for (let c = 0; c < W; c++) {
    buckets.push(M.walls.filter(w => w.x < (c + 1) * S + 14 && w.x + w.w > c * S - 14 && w.y < (r + 1) * S + 14 && w.y + w.h > r * S - 14));
  }
  const adj = [];
  for (let i = 0; i < N; i++) {
    const c = M.cells[Math.floor(i / W)][i % W], a = [];
    if (!c.n && i >= W) a.push(i - W);
    if (!c.s && i + W < N) a.push(i + W);
    if (!c.w && i % W > 0) a.push(i - 1);
    if (!c.e && i % W < W - 1) a.push(i + 1);
    adj.push(a);
  }
  const dist = [];
  for (let s = 0; s < N; s++) {
    const d = new Array(N).fill(999), q = [s];
    d[s] = 0;
    for (let h = 0; h < q.length; h++) for (const n of adj[q[h]]) if (d[n] > d[q[h]] + 1) { d[n] = d[q[h]] + 1; q.push(n); }
    dist.push(d);
  }
  const nextCell = (from, to) => {
    let best = from;
    for (const n of adj[from]) if (dist[to][n] < dist[to][best]) best = n;
    return best;
  };

  // tank motion with wall push-out
  function step(p, move, turn) {
    p.a += turn * C.TURN_RATE;
    const v = move * (move >= 0 ? C.TANK_SPEED : C.TANK_REVERSE);
    p.x += Math.cos(p.a) * v;
    p.y += Math.sin(p.a) * v;
    if (!hit(tankGrid, p.x, p.y)) return;
    const b = buckets[cellOf(p.x, p.y)], R = C.TANK_R;
    for (let i = 0; i < b.length; i++) {
      const w = b[i];
      const nx = clamp(p.x, w.x, w.x + w.w), ny = clamp(p.y, w.y, w.y + w.h);
      const dx = p.x - nx, dy = p.y - ny, d2 = dx * dx + dy * dy;
      if (d2 < R * R && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        p.x = nx + dx / d * R;
        p.y = ny + dy / d * R;
      }
    }
  }
  // one half-step of a bouncing projectile; returns number of bounces
  function bounce(b, g) {
    let n = 0;
    const nx = b.x + b.vx / 2;
    if (hit(g, nx, b.y)) { b.vx = -b.vx; n++; } else b.x = nx;
    const ny = b.y + b.vy / 2;
    if (hit(g, b.x, ny)) { b.vy = -b.vy; n++; } else b.y = ny;
    return n;
  }

  const pool = [];
  let threats = [], used = 0, mines = [];
  function addThreat(me, src, kind, r, ttl, from, soft, wallR) {
    const reach = r + C.TANK_R + 6 + H * C.TANK_SPEED;
    const speed = Math.hypot(src.vx, src.vy);
    const far = reach + speed * Math.min(H, ttl);
    const ox = src.x - me.x, oy = src.y - me.y;
    if (ox * ox + oy * oy > far * far) return;
    const p = pool[used] || (pool[used] = new Float32Array(H * 4));
    const b = { x: src.x, y: src.y, vx: src.vx, vy: src.vy, a: src.angle };
    const g = kind === 'bounce' || kind === 'laser' ? grid(wallR) : null;
    let n = 0, bounces = src.bounces || 0, near = false;
    for (let t = 0; t < H && t < ttl; t++) {
      let dead = false;
      if (kind === 'missile') {
        const c = cellOf(b.x, b.y), mc = cellOf(me.x, me.y);
        let tx = me.x, ty = me.y;
        if (c !== mc) { const nc = nextCell(c, mc); tx = cx(nc); ty = cy(nc); }
        b.a += clamp(wrap(Math.atan2(ty - b.y, tx - b.x) - b.a), -C.MISSILE_TURN, C.MISSILE_TURN);
        b.vx = Math.cos(b.a) * C.MISSILE_SPEED;
        b.vy = Math.sin(b.a) * C.MISSILE_SPEED;
      }
      for (let h = 0; h < 2; h++) {
        if (kind === 'bounce') bounce(b, g);
        else if (kind === 'laser') {
          bounces += bounce(b, g);
          if (bounces > C.LASER_BOUNCES) dead = true;
        } else {
          b.x += b.vx / 2;
          b.y += b.vy / 2;
          if (kind === 'missile' && hit(grid(C.MISSILE_R), b.x, b.y)) dead = true;
        }
        p[t * 4 + h * 2] = b.x;
        p[t * 4 + h * 2 + 1] = b.y;
        const dx = b.x - me.x, dy = b.y - me.y, lim = r + C.TANK_R + 6 + (t + 1) * C.TANK_SPEED;
        if (dx * dx + dy * dy < lim * lim) near = true;
      }
      if (dead) break;
      n = t + 1;
    }
    if (near) {
      used++;
      threats.push({ p, n, r: r + C.TANK_R + (soft ? 2 : 1.3), from, soft });
    }
  }

  // survival score of holding (m1,t1) for SEG ticks then (m2,t2); gives up once below floor
  function evaluate(me, m1, t1, m2, t2, floor) {
    const p = { x: me.x, y: me.y, a: me.angle };
    let softPen = 0;
    for (let t = 0; t < H; t++) {
      if (t < SEG) step(p, m1, t1); else step(p, m2, t2);
      for (let i = 0; i < threats.length; i++) {
        const q = threats[i];
        if (t >= q.n || t < q.from) continue;
        const k = t * 4, r2 = q.r * q.r;
        let dx = q.p[k] - p.x, dy = q.p[k + 1] - p.y;
        let h = dx * dx + dy * dy < r2;
        if (!h) { dx = q.p[k + 2] - p.x; dy = q.p[k + 3] - p.y; h = dx * dx + dy * dy < r2; }
        if (h) {
          if (!q.soft) return t * 20 - softPen;
          softPen = Math.max(softPen, (H - t) * q.soft);
          if (FULL - softPen < floor) return -1e9;
        }
      }
      for (let i = 0; i < mines.length; i++) {
        const m = mines[i], dx = m.x - p.x, dy = m.y - p.y, lim = C.MINE_BLAST + 2;
        if (t >= m.armsIn && dx * dx + dy * dy < lim * lim) return t * 20 - softPen;
      }
    }
    return FULL - softPen;
  }

  const ACTS = [];
  for (const m of [1, 0, -1]) for (const t of [0, 1, -1]) ACTS.push([m, t]);
  const THEN = [[1, 0], [-1, 0], [0, 0], [1, 1], [1, -1]];

  const last = {}, LEAD = 23, pred = new Float32Array(9 * LEAD * 2);

  // trace a shot; returns hit data, or null (also null if it endangers me first)
  function trace(me, enemies, ang, speed, r, life, maxBounce) {
    const g = grid(r), mz = C.TANK_R + r + 1;
    const c = Math.cos(ang), s = Math.sin(ang);
    const b = { x: me.x + c * mz, y: me.y + s * mz, vx: c * speed, vy: s * speed };
    if (hit(g, b.x, b.y)) { b.x = me.x; b.y = me.y; }
    let bounces = 0;
    const lim = C.TANK_R + r - 2, lim2 = lim * lim, safe = (C.TANK_R + r + 5) * (C.TANK_R + r + 5);
    for (let t = 1; t <= life; t++) {
      const lead = t < LEAD ? t : LEAD - 1;
      for (let h = 0; h < 2; h++) {
        bounces += bounce(b, g);
        if (bounces > maxBounce) return null;
        for (let i = 0; i < enemies.length; i++) {
          const k = (enemies[i].id * LEAD + lead) * 2;
          const dx = b.x - pred[k], dy = b.y - pred[k + 1];
          if (dx * dx + dy * dy < lim2) return { t, x: b.x, y: b.y };
        }
        if (t > C.SELF_GRACE || bounces > 0 && t > 3) {
          const dx = b.x - me.x, dy = b.y - me.y;
          if (dx * dx + dy * dy < safe) return null;
        }
      }
    }
    return null;
  }

  const OFFS = [0.04, -0.04, 0.1, -0.1, 0.19, -0.19, 0.3, -0.3, 0.45, -0.45, 0.65, -0.65];
  let scan = 0, aim = null;

  return {
    tick(obs) {
      const me = obs.self, enemies = obs.enemies;
      for (const e of obs.tanks) {
        const l = last[e.id];
        const vx = l && !e.frozen ? clamp(e.x - l.x, -1.7, 1.7) : 0;
        const vy = l && !e.frozen ? clamp(e.y - l.y, -1.7, 1.7) : 0;
        last[e.id] = { x: e.x, y: e.y };
        if (!e.alive || e.id === me.id) continue;
        let px = e.x, py = e.y;
        for (let t = 0; t < LEAD; t++) {
          const nx = e.x + vx * t, ny = e.y + vy * t;
          if (!hit(leadGrid, nx, ny)) { px = nx; py = ny; }
          pred[(e.id * LEAD + t) * 2] = px;
          pred[(e.id * LEAD + t) * 2 + 1] = py;
        }
      }
      const act = { move: 0, turn: 0, fire: false, special: false };
      if (me.frozen) return act;
      const myCell = cellOf(me.x, me.y);

      threats = [];
      used = 0;
      mines = obs.mines;
      for (const s of obs.shells) {
        const r = s.kind === 'pellet' ? C.PELLET_R : s.kind === 'burst' ? C.BURST_R : C.SHELL_R;
        const from = s.owner === me.id ? Math.max(0, C.SELF_GRACE - s.age) : 0;
        addThreat(me, s, 'bounce', s.kind === 'burst' ? r + 8 : r, s.ttl, from, 0, r);
      }
      for (const l of obs.lasers) addThreat(me, l, 'laser', C.LASER_R, l.ttl, 0, 0, C.LASER_R);
      for (const m of obs.missiles) {
        if (m.target === me.id || Math.hypot(m.x - me.x, m.y - me.y) < 140) addThreat(me, m, 'missile', C.MISSILE_R + 2, m.ttl, 0, 0);
      }
      for (const k of obs.rockets) addThreat(me, k, 'line', C.ROCKET_R, H, 0, 0);
      for (const f of obs.fragments) addThreat(me, f, 'line', C.FRAG_R, f.ttl, 0, 0);
      // possible shots from nearby enemy guns
      for (const e of enemies) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (e.frozen || d > 260) continue;
        const c = Math.cos(e.angle), s = Math.sin(e.angle);
        const src = { x: e.x + c * 14, y: e.y + s * 14, vx: c * C.SHELL_SPEED, vy: s * C.SHELL_SPEED };
        if (hit(grid(C.SHELL_R), src.x, src.y)) { src.x = e.x; src.y = e.y; }
        addThreat(me, src, 'bounce', C.SHELL_R, H, 0, 3, C.SHELL_R);
        if (e.weapon === 'laser') addThreat(me, { x: src.x, y: src.y, vx: c * C.LASER_SPEED, vy: s * C.LASER_SPEED }, 'laser', C.LASER_R, H, 0, 4, C.LASER_R);
        if (e.weapon === 'rocket') addThreat(me, { x: src.x, y: src.y, vx: c * C.ROCKET_SPEED, vy: s * C.ROCKET_SPEED }, 'line', C.ROCKET_R, H, 0, 4);
        if (e.weapon === 'shotgun' && d < 170) {
          for (const o of [-0.2, 0.2]) {
            addThreat(me, { x: src.x, y: src.y, vx: Math.cos(e.angle + o) * C.PELLET_SPEED, vy: Math.sin(e.angle + o) * C.PELLET_SPEED }, 'bounce', 4, H, 0, 3, C.PELLET_R);
          }
        }
      }

      // target: close, frozen, and isolated
      let target = null, best = 1e9;
      for (const e of enemies) {
        const ec = cellOf(e.x, e.y);
        let score = dist[myCell][ec] + Math.hypot(e.x - me.x, e.y - me.y) / 300;
        if (e.frozen) score -= 6;
        for (const o of enemies) if (o !== e && dist[ec][cellOf(o.x, o.y)] <= 2) score += 1;
        if (score < best) { best = score; target = e; }
      }

      // destination
      let goal = null, goalPos = null;
      if (!me.weapon) {
        let bs = 18;
        for (const p of obs.pickups) {
          const pc = cellOf(p.x, p.y), d = dist[myCell][pc];
          let rival = 999;
          for (const e of enemies) if (!e.weapon) rival = Math.min(rival, dist[cellOf(e.x, e.y)][pc]);
          const score = d + Math.max(0, d - rival) * 2;
          if (score < bs) { bs = score; goal = pc; goalPos = p; }
        }
      }
      if (goal === null && target) {
        const tc = cellOf(target.x, target.y);
        const keep = target.frozen ? 0 : enemies.length > 4 && !me.weapon ? 3 : enemies.length > 1 ? 2 : 1;
        if (dist[myCell][tc] > keep) goal = tc;
        else if (dist[myCell][tc] < keep) {
          let far = myCell;
          for (const n of adj[myCell]) if (dist[tc][n] > dist[tc][far]) far = n;
          goal = far;
        }
      }

      let wantM = 0, wantT = 0;
      if (goal !== null) {
        let tx, ty;
        if (goal === myCell) {
          tx = goalPos ? goalPos.x : cx(goal);
          ty = goalPos ? goalPos.y : cy(goal);
        } else {
          const n1 = nextCell(myCell, goal), n2 = nextCell(n1, goal);
          tx = cx(n1); ty = cy(n1);
          let clear = n2 !== n1;
          for (let i = 1; clear && i <= 10; i++) {
            if (hit(pathGrid, me.x + (cx(n2) - me.x) * i / 10, me.y + (cy(n2) - me.y) * i / 10)) clear = false;
          }
          if (clear) { tx = cx(n2); ty = cy(n2); }
        }
        const diff = wrap(Math.atan2(ty - me.y, tx - me.x) - me.angle);
        wantT = clamp(diff / C.TURN_RATE, -1, 1);
        wantM = Math.abs(diff) < 0.5 ? 1 : Math.abs(diff) < 1.3 ? 0.4 : 0;
      } else if (target) {
        wantT = clamp(wrap(Math.atan2(target.y - me.y, target.x - me.x) - me.angle) / C.TURN_RATE, -1, 1);
      }

      // aiming: current heading, then the remembered angle, then a few new ones
      if (me.shellsLive < C.MAX_SHELLS && me.cooldown <= 6 && enemies.length) {
        const shoot = a => trace(me, enemies, a, C.SHELL_SPEED, C.SHELL_R, 85, 5);
        let shot = shoot(me.angle), off = 0;
        if (shot) {
          aim = null;
          if (me.cooldown === 0) act.fire = true;
        } else {
          if (aim !== null) {
            off = wrap(aim - me.angle);
            if (Math.abs(off) < 0.8) shot = shoot(aim);
            if (!shot) aim = null;
          }
          for (let i = 0; !shot && i < 3; i++) {
            off = OFFS[scan++ % OFFS.length];
            shot = shoot(me.angle + off);
            if (shot) aim = me.angle + off;
          }
        }
        const nearBox = goalPos && Math.hypot(goalPos.x - me.x, goalPos.y - me.y) < 130;
        if (shot && !nearBox && shot.t < 65) {
          wantT = clamp(off / C.TURN_RATE, -1, 1);
          if (Math.abs(off) > 0.05) wantM *= 0.4;
        }
      }

      // special weapons
      const w = me.weapon;
      if (w && target) {
        const d = Math.hypot(target.x - me.x, target.y - me.y);
        if (w === 'laser') {
          if (trace(me, enemies, me.angle, C.LASER_SPEED, C.LASER_R, 70, C.LASER_BOUNCES)) act.special = true;
        } else if (w === 'shotgun') {
          if (obs.tick % 2 === 0) {
            let hits = 0;
            for (let i = 0; i < 7; i++) {
              if (trace(me, enemies, me.angle - 0.3 + i * 0.1, C.PELLET_SPEED, C.PELLET_R, 40, 3)) hits++;
            }
            if (hits >= 2) act.special = true;
          }
        } else if (w === 'burst') {
          const h = trace(me, enemies, me.angle, C.BURST_SPEED, C.BURST_R, 130, 5);
          if (h && Math.hypot(h.x - me.x, h.y - me.y) > 170) act.special = true;
        } else if (w === 'rocket') {
          let reach = null, ba = 9;
          for (const e of enemies) {
            const ed = Math.hypot(e.x - me.x, e.y - me.y);
            if (ed > 420) continue;
            const lead = Math.min(LEAD - 1, Math.round(Math.max(0, ed - 14) / C.ROCKET_SPEED));
            const k = (e.id * LEAD + lead) * 2;
            const px = pred[k] - me.x, py = pred[k + 1] - me.y;
            const df = wrap(Math.atan2(py, px) - me.angle);
            if (Math.abs(df) < Math.abs(ba)) { ba = df; reach = Math.hypot(px, py); }
          }
          if (reach !== null) {
            if (Math.abs(ba) * reach < 8) act.special = true;
            else if (Math.abs(ba) < 0.8 && !goalPos) { wantT = clamp(ba / C.TURN_RATE, -1, 1); wantM *= 0.5; }
          }
        } else if (w === 'missile') {
          const mx = me.x + Math.cos(me.angle) * 14, my = me.y + Math.sin(me.angle) * 14;
          const mc = cellOf(mx, my);
          let md = 999;
          for (const e of enemies) md = Math.min(md, dist[mc][cellOf(e.x, e.y)]);
          const g = grid(C.MISSILE_R + 1);
          const frontClear = !hit(g, mx, my) && !hit(g, me.x + Math.cos(me.angle) * 30, me.y + Math.sin(me.angle) * 30);
          if (md >= 1 && md <= 5 && frontClear && (d > 90 || target.frozen) && evaluate(me, 0, 0, 0, 0, FULL) === FULL) act.special = true;
        } else if (w === 'mine') {
          if (wantM > 0.3 && enemies.some(e => Math.hypot(e.x - me.x, e.y - me.y) < 120 && dist[myCell][cellOf(e.x, e.y)] <= 2)) act.special = true;
        }
      }

      // safety override
      act.move = wantM;
      act.turn = wantT;
      if (threats.length || mines.length) {
        let bestScore = evaluate(me, wantM, wantT, wantM, 0, -1e9);
        for (let i = 0; i < THEN.length && bestScore < FULL; i++) {
          bestScore = Math.max(bestScore, evaluate(me, wantM, wantT, THEN[i][0], THEN[i][1], bestScore));
        }
        if (bestScore < FULL) {
          let bestPref = 1e9;
          for (const a of ACTS) {
            const pref = Math.abs(a[0] - wantM) + Math.abs(a[1] - wantT);
            for (const b of THEN) {
              const s = evaluate(me, a[0], a[1], b[0], b[1], bestScore);
              if (s > bestScore || (s === bestScore && bestPref < 1e9 && pref < bestPref)) {
                bestScore = s;
                bestPref = pref;
                act.move = a[0];
                act.turn = a[1];
              }
              if (s >= FULL) break;
            }
          }
        }
      }
      return act;
    }
  };
}
