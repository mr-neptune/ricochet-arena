// Bank Shot by claude-sonnet-5-5
// A cautious survivor that simulates incoming projectiles to dodge, keeps its distance from the crowd, and grabs weapon boxes it can reach first. It fires bank shots and special weapons only when its simulation predicts a hit, and turns hunter in the endgame.
function makeBot(info) {
  const K = info.constants, M = info.maze, CS = M.cell, COLS = M.cols, ROWS = M.rows, N = COLS * ROWS;
  const R = K.TANK_R, TR = K.TURN_RATE, H = 48, SPLIT = 12, PI = Math.PI, W = M.width, HT = M.height;

  // fine-grained wall buckets: most are empty, so collision checks are cheap
  function makeBuckets(margin) {
    const out = [];
    for (let j = 0; j < 40; j++) for (let i = 0; i < 60; i++) {
      const list = [];
      for (const w of M.walls) {
        if (w.x <= i * 16 + 16 + margin && w.x + w.w >= i * 16 - margin &&
            w.y <= j * 16 + 16 + margin && w.y + w.h >= j * 16 - margin) list.push(w.x, w.y, w.x + w.w, w.y + w.h);
      }
      out.push(list);
    }
    return out;
  }
  const small = makeBuckets(5), big = makeBuckets(12);
  const clampI = (v, hi) => v < 0 ? 0 : v > hi ? hi : v;
  const bucket = (x, y) => clampI(y >> 4, 39) * 60 + clampI(x >> 4, 59);
  const cellOf = (x, y) => clampI(Math.floor(y / CS), ROWS - 1) * COLS + clampI(Math.floor(x / CS), COLS - 1);
  const cx = c => (c % COLS + 0.5) * CS, cy = c => (Math.floor(c / COLS) + 0.5) * CS;
  function wallAt(x, y, r) {
    if (x < r || y < r || x > W - r || y > HT - r) return true;
    const b = (r > 5 ? big : small)[bucket(x, y)];
    for (let i = 0; i < b.length; i += 4) {
      const dx = x < b[i] ? b[i] - x : x > b[i + 2] ? x - b[i + 2] : 0;
      const dy = y < b[i + 1] ? b[i + 1] - y : y > b[i + 3] ? y - b[i + 3] : 0;
      if (r > 0 ? dx * dx + dy * dy < r * r : dx === 0 && dy === 0) return true;
    }
    return false;
  }
  function pushOut(p) {
    const b = big[bucket(p.x, p.y)];
    for (let i = 0; i < b.length; i += 4) {
      const nx = p.x < b[i] ? b[i] : p.x > b[i + 2] ? b[i + 2] : p.x;
      const ny = p.y < b[i + 1] ? b[i + 1] : p.y > b[i + 3] ? b[i + 3] : p.y;
      const dx = p.x - nx, dy = p.y - ny, d2 = dx * dx + dy * dy;
      if (d2 < R * R && d2 > 1e-9) {
        const d = Math.sqrt(d2);
        p.x = nx + dx / d * R; p.y = ny + dy / d * R;
      }
    }
  }
  function step(p, move, turn) {
    p.a += turn * TR;
    const s = move >= 0 ? move * K.TANK_SPEED : move * K.TANK_REVERSE;
    p.x += Math.cos(p.a) * s; p.y += Math.sin(p.a) * s;
    pushOut(p);
  }
  const wrap = a => a - 2 * PI * Math.round(a / (2 * PI));
  const clampT = v => v > 1 ? 1 : v < -1 ? -1 : v;
  const near2 = (ax, ay, bx, by, r) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by) < r * r;

  const adj = [];
  for (let i = 0; i < N; i++) {
    const w = M.cells[Math.floor(i / COLS)][i % COLS], l = [];
    if (!w.n && i >= COLS) l.push(i - COLS);
    if (!w.s && i + COLS < N) l.push(i + COLS);
    if (!w.w && i % COLS) l.push(i - 1);
    if (!w.e && i % COLS < COLS - 1) l.push(i + 1);
    adj.push(l);
  }
  function bfs(src, blocked, prev) {
    const d = new Array(N).fill(999), q = [src];
    d[src] = 0;
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of adj[u]) {
        if (d[v] < 999 || (blocked && blocked[v])) continue;
        d[v] = d[u] + 1; if (prev) prev[v] = u; q.push(v);
      }
    }
    return d;
  }
  const dist = [];
  for (let i = 0; i < N; i++) dist.push(bfs(i));

  function stepMissile(m, tx, ty) {
    const mc = cellOf(m.x, m.y), tc = cellOf(tx, ty);
    if (mc !== tc) {
      let best = mc;
      for (const v of adj[mc]) if (dist[tc][v] < dist[tc][best]) best = v;
      tx = cx(best); ty = cy(best);
    }
    const d = wrap(Math.atan2(ty - m.y, tx - m.x) - m.a);
    m.a += Math.max(-K.MISSILE_TURN, Math.min(K.MISSILE_TURN, d));
    m.x += Math.cos(m.a) * K.MISSILE_SPEED; m.y += Math.sin(m.a) * K.MISSILE_SPEED;
    return !wallAt(m.x, m.y, K.MISSILE_R);
  }

  function traj(x, y, vx, vy, r) {
    const p = new Float32Array(H * 4);
    for (let i = 0; i < H * 2; i++) {
      const nx = x + vx / 2;
      if (wallAt(nx, y, r)) vx = -vx; else x = nx;
      const ny = y + vy / 2;
      if (wallAt(x, ny, r)) vy = -vy; else y = ny;
      p[i * 2] = x; p[i * 2 + 1] = y;
    }
    return p;
  }
  function muzzle(x, y, a) {
    const d = R + K.SHELL_R + 1;
    const mx = x + Math.cos(a) * d, my = y + Math.sin(a) * d;
    return wallAt(mx, my, K.SHELL_R) ? [x, y] : [mx, my];
  }

  const prevPos = {};
  let enemies = [], preds = [], threats = [], homing = [], mines = [], meX = 0, meY = 0;
  const danger = new Uint8Array(120 * 80);
  let goal = -1, goalAge = 0, heldFor = 0, aim = null;

  // keep a threat only for the ticks in which we could possibly reach it
  function addThreat(path, r, from, life, soft, bit) {
    let first = 0, last = 0;
    for (let t = from; t <= life; t++) {
      const k = t * 4 - 2;
      if (near2(path[k], path[k + 1], meX, meY, t * 1.6 + R + 14)) { if (!first) first = t; last = t; }
    }
    if (!first) return false;
    threats.push({ path, r, from: first, life: last, soft, bit });
    return true;
  }
  function stamp(x, y, w) {
    const gx = x >> 3, gy = y >> 3;
    for (let j = gy - 1; j <= gy + 1; j++) for (let i = gx - 1; i <= gx + 1; i++) {
      if (i >= 0 && j >= 0 && i < 120 && j < 80 && danger[j * 120 + i] < w) danger[j * 120 + i] = w;
    }
  }

  function run(st, move, turn, from, to) {
    const p = st.p;
    for (let t = from; t <= to; t++) {
      step(p, move, turn);
      const x = p.x, y = p.y;
      for (let i = 0; i < threats.length; i++) {
        const q = threats[i];
        if (t > q.life || t < q.from) continue;
        const k = t * 4 - 4, a = q.path;
        let dx = a[k + 2] - x, dy = a[k + 3] - y;
        if (dx > 26 || dx < -26 || dy > 26 || dy < -26) continue;
        let d2 = dx * dx + dy * dy;
        dx = a[k] - x; dy = a[k + 1] - y;
        if (dx * dx + dy * dy < d2) d2 = dx * dx + dy * dy;
        const gap = Math.sqrt(d2) - R - q.r;
        if (q.soft) {
          if (gap < 1 && !(st.seen & (1 << q.bit))) { st.seen |= 1 << q.bit; st.soft += q.soft * (1 - t / 80); }
        } else {
          if (gap < 0.8 && st.death > t) st.death = t;
          if (gap < st.clear) st.clear = gap;
        }
      }
      for (let i = 0; i < st.ms.length; i++) {
        const m = st.ms[i];
        if (!m.live || t > m.ttl) continue;
        m.live = stepMissile(m, x, y);
        if (m.live && near2(m.x, m.y, x, y, R + K.MISSILE_R + 1) && (!m.own || m.age + t > K.MISSILE_GRACE) && st.death > t) st.death = t;
      }
      for (let i = 0; i < mines.length; i++) {
        const m = mines[i];
        if (t >= m.armsIn && near2(m.x, m.y, x, y, K.MINE_TRIGGER + 2) && st.death > t) st.death = t;
      }
      if (t % 8 === 0) st.soft += danger[clampI(y >> 3, 79) * 120 + clampI(x >> 3, 119)] * 0.25;
      if (t <= 24 && t % 8 === 0) for (const e of enemies) {
        if (near2(e.x, e.y, x, y, 80)) st.soft += (80 - Math.hypot(e.x - x, e.y - y)) * 0.08;
      }
      if (st.death <= t) return;
    }
  }
  const clone = s => ({ p: { x: s.p.x, y: s.p.y, a: s.p.a }, death: s.death, clear: s.clear, soft: s.soft, seen: s.seen, ms: s.ms.map(m => Object.assign({}, m)) });
  const FIRST = [[1, 0], [1, -1], [1, 1], [0, 0], [-1, 0], [-1, -1], [-1, 1], [0, -1], [0, 1]];
  const SECOND = [[1, 0], [1, -1], [1, 1], [-1, 0], [0, 0]];

  function evaluate(self, a1) {
    const st = { p: { x: self.x, y: self.y, a: self.angle }, death: H + 1, clear: 6, soft: 0, seen: 0, ms: homing.map(m => Object.assign({}, m)) };
    run(st, a1[0], a1[1], 1, SPLIT);
    if (st.death <= SPLIT) return { death: st.death, score: st.death * 1000, clean: false };
    let best = -1e9, bd = 0;
    for (const a2 of SECOND) {
      const s = clone(st);
      run(s, a2[0], a2[1], SPLIT + 1, H);
      const v = s.death * 1000 + s.clear * 4 - s.soft;
      if (v > best) { best = v; bd = s.death; }
      if (s.death > H && s.clear >= 6 && s.soft - st.soft < 1) break;
    }
    return { death: bd, score: best, clean: bd > H && best >= 22 };
  }

  function shotHit(x, y, a, speed, r, ticks, selfCheck) {
    const m = muzzle(x, y, a);
    let px = m[0], py = m[1], vx = Math.cos(a) * speed, vy = Math.sin(a) * speed;
    for (let t = 1; t <= ticks; t++) {
      for (let h = 0; h < 2; h++) {
        const nx = px + vx / 2;
        if (wallAt(nx, py, r)) vx = -vx; else px = nx;
        const ny = py + vy / 2;
        if (wallAt(px, ny, r)) vy = -vy; else py = ny;
      }
      const k = Math.min(t, 40) * 2;
      for (let i = 0; i < enemies.length; i++) {
        const p = preds[i];
        if (near2(p[k], p[k + 1], px, py, t < 40 || enemies[i].frozen ? R : R - 4)) return t;
      }
      if (selfCheck && t > K.SELF_GRACE && near2(px, py, x, y, R + r + 2)) return 0;
    }
    return 0;
  }
  function laserHit(x, y, a) {
    const m = muzzle(x, y, a);
    let px = m[0], py = m[1], dx = Math.cos(a) * 3, dy = Math.sin(a) * 3, b = 0;
    for (let l = 0; l < K.LASER_RANGE; l += 3) {
      let bounced = false;
      if (wallAt(px + dx, py, 0)) { dx = -dx; bounced = true; } else px += dx;
      if (wallAt(px, py + dy, 0)) { dy = -dy; bounced = true; } else py += dy;
      if (bounced && ++b > K.LASER_BOUNCES) return false;
      for (let i = 0; i < enemies.length; i++) if (near2(enemies[i].x, enemies[i].y, px, py, R - 2)) return true;
      if (b > 0 && near2(x, y, px, py, R + 2)) return false;
    }
    return false;
  }
  function rocketHit(x, y, a) {
    const m = muzzle(x, y, a), c = Math.cos(a) * K.ROCKET_SPEED, s = Math.sin(a) * K.ROCKET_SPEED;
    for (let t = 1; t < 200; t++) {
      const px = m[0] + c * t, py = m[1] + s * t;
      if (px < 0 || py < 0 || px > W || py > HT) return false;
      const k = Math.min(t, 40) * 2;
      for (let i = 0; i < enemies.length; i++) {
        if (near2(preds[i][k], preds[i][k + 1], px, py, t < 50 ? R : R - 4)) return true;
      }
    }
    return false;
  }
  function shotgunHit(x, y, a) {
    for (let i = 0; i < K.PELLETS; i++) {
      const b = a - K.PELLET_SPREAD / 2 + K.PELLET_SPREAD * i / (K.PELLETS - 1);
      if (shotHit(x, y, b, K.PELLET_SPEED, K.PELLET_R, 36, false)) return true;
    }
    return false;
  }
  function missileGood(x, y, a) {
    let target = null, bd = 999;
    const here = cellOf(x, y);
    for (const e of enemies) {
      const d = dist[here][cellOf(e.x, e.y)];
      if (d < bd) { bd = d; target = e; }
    }
    if (!target || bd > 12 || homing.length || threats.some(q => !q.soft)) return false;
    for (const e of enemies) if (e !== target && dist[here][cellOf(e.x, e.y)] < 3) return false;
    const m0 = muzzle(x, y, a), m = { x: m0[0], y: m0[1], a };
    for (let t = 1; t < 300; t++) {
      if (!stepMissile(m, target.x, target.y)) return false;
      if (t > K.MISSILE_GRACE && near2(m.x, m.y, x, y, R + 8)) return false;
      if (near2(m.x, m.y, target.x, target.y, R + 3)) return true;
    }
    return false;
  }

  return {
    tick(obs) {
      const started = Date.now();
      const me = obs.self;
      meX = me.x; meY = me.y;
      enemies = obs.enemies;
      preds = enemies.map(e => {
        const o = prevPos[e.id] || e;
        const vx = e.frozen ? 0 : e.x - o.x, vy = e.frozen ? 0 : e.y - o.y;
        const p = { x: e.x, y: e.y }, a = new Float32Array(82);
        for (let t = 0; t <= 40; t++) {
          a[t * 2] = p.x; a[t * 2 + 1] = p.y;
          if (t < 28) { p.x += vx; p.y += vy; pushOut(p); }
        }
        return a;
      });
      for (const e of enemies) prevPos[e.id] = { x: e.x, y: e.y };
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };

      threats = []; homing = [];
      danger.fill(0);
      for (const s of obs.shells) {
        if (!near2(s.x, s.y, meX, meY, H * 5 + 30)) continue;
        const r = s.kind === 'pellet' ? K.PELLET_R : K.SHELL_R;
        addThreat(traj(s.x, s.y, s.vx, s.vy, r), r, s.owner === me.id ? Math.max(1, K.SELF_GRACE - s.age + 1) : 1, Math.min(H, s.ttl), 0, 0);
      }
      for (const k of obs.rockets) {
        const p = new Float32Array(H * 4);
        for (let i = 0; i < H * 2; i++) { p[i * 2] = k.x + k.vx * (i + 1) / 2; p[i * 2 + 1] = k.y + k.vy * (i + 1) / 2; }
        addThreat(p, K.ROCKET_R + 0.5, k.owner === me.id ? Math.max(1, K.ROCKET_GRACE - k.age + 1) : 1, H, 0, 0);
      }
      for (const m of obs.missiles) {
        const st = { x: m.x, y: m.y, a: m.angle, ttl: m.ttl, age: m.age, own: m.owner === me.id, live: true };
        if (!near2(m.x, m.y, meX, meY, 260)) continue;
        if (m.target === me.id) { homing.push(st); continue; }
        const t = obs.tanks[m.target];
        const p = new Float32Array(H * 4);
        let n = 0;
        for (; n < Math.min(H, m.ttl); n++) {
          const ox = st.x, oy = st.y;
          if (!t || !stepMissile(st, t.x, t.y)) break;
          p[n * 4] = (ox + st.x) / 2; p[n * 4 + 1] = (oy + st.y) / 2; p[n * 4 + 2] = st.x; p[n * 4 + 3] = st.y;
        }
        addThreat(p, K.MISSILE_R + 1, 1, n, 0, 0);
      }
      mines = obs.mines.filter(m => near2(m.x, m.y, meX, meY, 140));
      let bit = 0;
      for (const e of enemies) {
        const close = near2(e.x, e.y, meX, meY, 130);
        if (near2(e.x, e.y, meX, meY, 280)) {
          const m = muzzle(e.x, e.y, e.angle);
          if (addThreat(traj(m[0], m[1], Math.cos(e.angle) * K.SHELL_SPEED, Math.sin(e.angle) * K.SHELL_SPEED, K.SHELL_R),
            K.SHELL_R, 1, H, close ? 90 : 40, bit)) bit++;
        }
        if (e.weapon === 'laser' || e.weapon === 'rocket') {
          let x = e.x, y = e.y, dx = Math.cos(e.angle) * 8, dy = Math.sin(e.angle) * 8, b = 0;
          const laser = e.weapon === 'laser';
          for (let l = 0; l < 1100; l += 8) {
            if (laser && wallAt(x + dx, y, 0)) { dx = -dx; b++; } else x += dx;
            if (laser && wallAt(x, y + dy, 0)) { dy = -dy; b++; } else y += dy;
            if (b > 4 || x < 0 || y < 0 || x > W || y > HT) break;
            if (l > 12) stamp(x, y, 35);
          }
        } else if (e.weapon === 'shotgun' && near2(e.x, e.y, meX, meY, 260)) {
          for (let o = -0.3; o <= 0.31; o += 0.15) {
            for (let l = 20; l < 210; l += 10) {
              const x = e.x + Math.cos(e.angle + o) * l, y = e.y + Math.sin(e.angle + o) * l;
              if (wallAt(x, y, 0)) break;
              stamp(x, y, 25);
            }
          }
        }
      }

      // navigation
      const here = cellOf(me.x, me.y);
      const blocked = new Array(N).fill(false);
      for (const m of obs.mines) blocked[cellOf(m.x, m.y)] = true;
      const prev = new Array(N).fill(-1);
      const reach = bfs(here, blocked, prev);
      const eCells = enemies.map(e => cellOf(e.x, e.y));
      const nearest = c => { let b = 30; for (let i = 0; i < eCells.length; i++) if (dist[eCells[i]][c] < b) b = dist[eCells[i]][c]; return b; };

      let pick = -1, pickD = 999;
      if (!me.weapon) {
        for (const p of obs.pickups) {
          const c = cellOf(p.x, p.y), d = reach[c];
          if (d < pickD && d < 12 && d <= nearest(c) + (enemies.length < 3 ? 2 : 0)) { pickD = d; pick = c; }
        }
      }
      goalAge++;
      if (pick >= 0) goal = pick;
      else if (goal < 0 || goalAge > 20 || reach[goal] >= 999) {
        const hunt = me.weapon && me.weapon !== 'mine' && enemies.length <= 2;
        const close = [];
        for (let c = 0; c < N; c++) close.push(nearest(c));
        const value = c => {
          let v = 0;
          if (hunt) v = -Math.abs(close[c] - 3) * 2;
          else {
            v = Math.min(close[c], 7) * 1.6;
            for (const ec of eCells) if (dist[ec][c] < 7) v -= (7 - dist[ec][c]) * 0.35;
          }
          v += adj[c].length * 1.3 - (adj[c].length === 1 ? 3 : 0) - reach[c] * 0.45;
          for (let u = c; u !== here && u >= 0; u = prev[u]) if (close[u] < 2) v -= 3;
          return v;
        };
        let bv = goal >= 0 && reach[goal] < 999 ? value(goal) + 1.2 : -1e9;
        for (let c = 0; c < N; c++) {
          if (reach[c] >= 999) continue;
          const v = value(c);
          if (v > bv) { bv = v; goal = c; }
        }
        goalAge = 0;
      }
      if (goal < 0) goal = here;

      let way = goal;
      while (way !== here && prev[way] !== here && prev[way] >= 0) way = prev[way];
      let tx = cx(way), ty = cy(way);
      if (way !== here && way !== goal && near2(tx, ty, me.x, me.y, 20)) {
        let nxt = goal;
        while (prev[nxt] !== way && prev[nxt] >= 0) nxt = prev[nxt];
        tx = cx(nxt); ty = cy(nxt);
      }
      let want = [0, 0];
      const dd = Math.hypot(tx - me.x, ty - me.y);
      if (dd > 7) {
        const diff = wrap(Math.atan2(ty - me.y, tx - me.x) - me.angle);
        if (Math.abs(diff) > 2.4 && dd < 80) want = [-1, clampT(wrap(diff + PI) / TR)];
        else want = [Math.abs(diff) < 0.5 ? 1 : Math.abs(diff) < 1.2 ? 0.4 : 0, clampT(diff / TR)];
      } else if (obs.enemy) {
        want = [0, clampT(wrap(Math.atan2(obs.enemy.y - me.y, obs.enemy.x - me.x) - me.angle) / TR)];
      }

      // aim assist, rescanned every few ticks
      const w = me.weapon;
      const longGun = w === 'laser' || w === 'rocket';
      if (!enemies.length || (pick >= 0 && pickD <= 2)) aim = null;
      else if ((obs.tick + me.id) % 4 === 0) {
        aim = null;
        const canShoot = me.cooldown <= 6 && me.shellsLive < K.MAX_SHELLS - 1;
        if (longGun || (canShoot && obs.enemy && near2(obs.enemy.x, obs.enemy.y, me.x, me.y, 300))) {
          const range = longGun ? 12 : 6;
          for (let i = 0; i <= range * 2 && Date.now() - started < 5; i++) {
            const k = (i & 1 ? 1 : -1) * Math.ceil(i / 2), a = me.angle + k * TR;
            const ok = w === 'laser' ? laserHit(me.x, me.y, a) : w === 'rocket' ? rocketHit(me.x, me.y, a) :
              shotHit(me.x, me.y, a, K.SHELL_SPEED, K.SHELL_R, 70, true);
            if (ok) { aim = a; break; }
          }
        }
      }
      if (aim !== null) {
        const diff = wrap(aim - me.angle) / TR;
        want = [Math.abs(diff) > 3 ? 0 : want[0] * 0.4, clampT(diff)];
      }

      // keep the wanted action if it is clean, otherwise search for a safer one
      let best = want, bestEval = evaluate(me, want);
      if (!bestEval.clean) {
        let bestScore = bestEval.score;
        for (const a of FIRST) {
          if (Date.now() - started > 8) break;
          const ev = evaluate(me, a);
          const s = ev.score - Math.abs(a[0] - want[0]) * 14 - Math.abs(a[1] - want[1]) * 9;
          if (s > bestScore) { bestScore = s; best = a; bestEval = ev; }
        }
      }

      const p = { x: me.x, y: me.y, a: me.angle };
      step(p, best[0], best[1]);
      let fire = false, special = false;
      heldFor = w ? heldFor + 1 : 0;
      if (w && enemies.length) {
        if (w === 'laser') special = laserHit(p.x, p.y, p.a);
        else if (w === 'rocket') special = rocketHit(p.x, p.y, p.a);
        else if (w === 'shotgun') special = obs.tick % 2 === 0 && bestEval.death > H && shotgunHit(p.x, p.y, p.a);
        else if (w === 'missile') special = obs.tick % 6 === 0 && missileGood(p.x, p.y, p.a);
        else if (w === 'mine') {
          special = adj[here].length >= 2 && way !== here && Math.abs(best[0]) > 0.5 &&
            (nearest(here) <= 4 || heldFor > 500) && !obs.mines.some(m => near2(m.x, m.y, p.x, p.y, 80));
          if (special) goalAge = 99;
        }
      }
      if (!special && enemies.length && me.cooldown === 0 && me.shellsLive < K.MAX_SHELLS - 1 &&
          Date.now() - started < 9 && shotHit(p.x, p.y, p.a, K.SHELL_SPEED, K.SHELL_R, 90, true)) {
        const m = muzzle(p.x, p.y, p.a);
        const added = addThreat(traj(m[0], m[1], Math.cos(p.a) * K.SHELL_SPEED, Math.sin(p.a) * K.SHELL_SPEED, K.SHELL_R),
          K.SHELL_R, K.SELF_GRACE + 1, H, 0, 0);
        fire = !added || evaluate(me, best).death > H;
        if (added) threats.pop();
      }
      return { move: best[0], turn: best[1], fire, special };
    }
  };
}
