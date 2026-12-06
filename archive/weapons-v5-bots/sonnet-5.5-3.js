// Ghost Warden by claude-sonnet-5-5
// A patient survivor that slips along low-danger routes away from other tanks and their firing lanes, dodges forecast projectiles, and remembers where enemies dropped mines. It takes boxes it can safely reach, mines its own trail, and shoots only when a hit looks quick and clean.
function makeBot(info) {
  // cache globals: global lookups are very slow inside a sandbox
  const MM = Math, abs = MM.abs, sqrt = MM.sqrt, cos = MM.cos, sin = MM.sin, atan2 = MM.atan2, min = MM.min, max = MM.max;
  const now = Date.now;
  const K = info.constants, M = info.maze;
  const COLS = M.cols, ROWS = M.rows, CELL = M.cell, N = COLS * ROWS, W = M.width, HT = M.height;
  const R = K.TANK_R || 11, TS = K.TANK_SPEED || 1.6, TREV = K.TANK_REVERSE || 1, TR = K.TURN_RATE || 0.065;
  const SS = K.SHELL_SPEED || 3.2, SR = K.SHELL_R || 2.5;
  const H = 46, SEG = 10, MID = 26, PI = 3.141592653589793;

  const vw = new Uint8Array((COLS + 1) * ROWS), hw = new Uint8Array((ROWS + 1) * COLS);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
    const q = M.cells[j][i];
    if (q.w) vw[i * ROWS + j] = 1;
    if (q.e) vw[(i + 1) * ROWS + j] = 1;
    if (q.n) hw[j * COLS + i] = 1;
    if (q.s) hw[(j + 1) * COLS + i] = 1;
  }
  function solid(x, y, r) {
    if (!(x >= 0 && y >= 0 && x < W && y < HT)) return true;
    const e = 2 + r;
    const gx = (x / CELL + 0.5) | 0;
    if (abs(x - gx * CELL) <= e) {
      let a = ((y - e) / CELL) | 0, b = ((y + e) / CELL) | 0;
      if (b >= ROWS) b = ROWS - 1;
      for (let j = a; j <= b; j++) if (vw[gx * ROWS + j]) return true;
    }
    const gy = (y / CELL + 0.5) | 0;
    if (abs(y - gy * CELL) <= e) {
      let a = ((x - e) / CELL) | 0, b = ((x + e) / CELL) | 0;
      if (b >= COLS) b = COLS - 1;
      for (let i = a; i <= b; i++) if (hw[gy * COLS + i]) return true;
    }
    return false;
  }
  function cellOf(x, y) {
    let i = (x / CELL) | 0, j = (y / CELL) | 0;
    i = i < 0 ? 0 : i >= COLS ? COLS - 1 : i;
    j = j < 0 ? 0 : j >= ROWS ? ROWS - 1 : j;
    return j * COLS + i;
  }
  const cx = c => (c % COLS + 0.5) * CELL, cy = c => (((c / COLS) | 0) + 0.5) * CELL;
  const near = [], adj = [];
  for (let c = 0; c < N; c++) {
    const x0 = (c % COLS) * CELL - 16, y0 = ((c / COLS) | 0) * CELL - 16, s = CELL + 32, list = [];
    for (const w of M.walls) if (w.x < x0 + s && w.x + w.w > x0 && w.y < y0 + s && w.y + w.h > y0) list.push(w.x, w.y, w.x + w.w, w.y + w.h);
    near[c] = list;
    const q = M.cells[(c / COLS) | 0][c % COLS], a = [];
    if (!q.n && c >= COLS) a.push(c - COLS);
    if (!q.s && c < N - COLS) a.push(c + COLS);
    if (!q.w && c % COLS > 0) a.push(c - 1);
    if (!q.e && c % COLS < COLS - 1) a.push(c + 1);
    adj[c] = a;
  }
  const D = new Int16Array(N * N).fill(999), NX = new Int16Array(N * N), los = new Uint8Array(N * N);
  for (let g = 0; g < N; g++) {
    D[g * N + g] = 0;
    NX[g * N + g] = g;
    const q = [g];
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of adj[u]) if (D[v * N + g] === 999) { D[v * N + g] = D[u * N + g] + 1; NX[v * N + g] = u; q.push(v); }
    }
    for (const first of adj[g]) {
      const step = first - g;
      let u = g, v = first;
      while (adj[u].indexOf(v) >= 0) { los[g * N + v] = 1; u = v; v += step; }
    }
  }

  const dist = (ax, ay, bx, by) => sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
  function wrap(a) { while (a > PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; }
  function stepTank(s, move, turn) {
    s.a = wrap(s.a + turn * TR);
    if (move !== 0) {
      const v = move > 0 ? move * TS : move * TREV;
      s.x += cos(s.a) * v;
      s.y += sin(s.a) * v;
    }
    const mx = s.x % CELL, my = s.y % CELL;
    if (mx > 13 && mx < CELL - 13 && my > 13 && my < CELL - 13) return;
    const l = near[cellOf(s.x, s.y)];
    for (let i = 0; i < l.length; i += 4) {
      const px = s.x < l[i] ? l[i] : s.x > l[i + 2] ? l[i + 2] : s.x;
      const py = s.y < l[i + 1] ? l[i + 1] : s.y > l[i + 3] ? l[i + 3] : s.y;
      const dx = s.x - px, dy = s.y - py, d2 = dx * dx + dy * dy;
      if (d2 < R * R && d2 > 1e-9) {
        const d = sqrt(d2);
        s.x = px + dx / d * R; s.y = py + dy / d * R;
      }
    }
  }
  function bounceHalf(p, r) {
    const nx = p.x + p.vx * 0.5;
    if (solid(nx, p.y, r)) p.vx = -p.vx; else p.x = nx;
    const ny = p.y + p.vy * 0.5;
    if (solid(p.x, ny, r)) p.vy = -p.vy; else p.y = ny;
  }
  function stepMissile(m, tx, ty) {
    const c = cellOf(m.x, m.y), t = cellOf(tx, ty);
    let ax = tx, ay = ty;
    if (c !== t) { const n = NX[c * N + t]; ax = cx(n); ay = cy(n); }
    let d = wrap(atan2(ay - m.y, ax - m.x) - m.a);
    d = d > 0.12 ? 0.12 : d < -0.12 ? -0.12 : d;
    m.a = wrap(m.a + d);
    const vx = cos(m.a) * m.sp * 0.5, vy = sin(m.a) * m.sp * 0.5;
    for (let k = 0; k < 2; k++) {
      m.x += vx; m.y += vy;
      if (solid(m.x, m.y, 4)) { m.dead = true; return; }
    }
  }

  // ---------- hazards (reused buffers) ----------
  const CAP = 160;
  const hz = new Float64Array((H + 1) * CAP * 3), hn = new Int32Array(H + 1);
  const so = new Float64Array((H + 1) * CAP * 3), sn = new Int32Array(H + 1);
  function add(buf, cnt, t, x, y, r) {
    const n = cnt[t];
    if (n >= CAP) return;
    const i = (t * CAP + n) * 3;
    buf[i] = x; buf[i + 1] = y; buf[i + 2] = r;
    cnt[t] = n + 1;
  }
  let chasers = [], mines = [], ghostMines = [];
  function buildHazards(o, t0) {
    hn.fill(0); sn.fill(0);
    chasers = [];
    const me = o.self, mx = me.x, my = me.y;
    const reach = (x, y, t) => abs(x - mx) < 34 + t * 1.7 && abs(y - my) < 34 + t * 1.7;
    const shells = o.shells.filter(s => abs(s.x - mx) < 360 && abs(s.y - my) < 360);
    shells.sort((a, b) => dist(a.x, a.y, mx, my) - dist(b.x, b.y, mx, my));
    for (let n = 0; n < shells.length; n++) {
      if (n > 12 && now() - t0 > 4) break;
      const s = shells[n];
      const r = s.kind === 'pellet' ? 1.5 : s.kind === 'burst' ? 5 : SR;
      const p = { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
      const grace = s.mine ? max(1, 7 - s.age) : 1;
      const life = min(H, s.ttl);
      for (let t = 1; t <= life; t++) {
        for (let k = 0; k < 2; k++) {
          bounceHalf(p, r);
          if (t >= grace && reach(p.x, p.y, t)) add(hz, hn, t, p.x, p.y, R + r + 1.2);
        }
      }
      if (s.kind === 'burst' && s.ttl < H) for (let t = max(1, s.ttl); t <= H; t += 2) add(so, sn, t, p.x, p.y, 90);
      else if (s.kind === 'burst') for (let t = 1; t <= H; t += 3) add(so, sn, t, s.x, s.y, 55);
    }
    for (let l = 0; l < 2; l++) {
      for (const s of l ? o.fragments : o.rockets) {
        const r = l ? 1.5 : 3, life = l ? min(H, s.ttl) : H;
        const from = !l && s.owner === me.id ? max(1, 9 - s.age) : 1;
        for (let t = from; t <= life; t++) {
          for (let k = 1; k <= 2; k++) {
            const f = t - 1 + k / 2, x = s.x + s.vx * f, y = s.y + s.vy * f;
            if (reach(x, y, t)) add(hz, hn, t, x, y, R + r + 1.2);
          }
        }
      }
    }
    for (const m of o.missiles) {
      const st = { x: m.x, y: m.y, a: m.angle, sp: m.speed, dead: false, ttl: m.ttl, grace: m.owner === me.id ? max(0, 45 - m.age) : 0 };
      if (m.target === me.id) { chasers.push(st); continue; }
      const tg = o.tanks[m.target];
      if (!tg) continue;
      for (let t = 1; t <= min(H, m.ttl); t++) {
        stepMissile(st, tg.x, tg.y);
        if (st.dead) break;
        if (t > st.grace) add(hz, hn, t, st.x, st.y, R + 6);
        if (dist(st.x, st.y, tg.x, tg.y) < R + 4) break;
      }
    }
    // where enemies could shoot right now
    for (const e of o.enemies) {
      if (dist(e.x, e.y, mx, my) > 260 || e.frozen) continue;
      const sg = e.weapon === 'shotgun', sp = sg ? 4.5 : SS;
      for (let k = -1; k <= 1; k++) {
        const a = e.angle + k * (sg ? 0.22 : 0.09);
        const p = { x: e.x + cos(a) * 14, y: e.y + sin(a) * 14, vx: cos(a) * sp, vy: sin(a) * sp };
        if (solid(p.x, p.y, SR)) { p.x = e.x; p.y = e.y; }
        for (let t = 1; t <= H; t++) {
          bounceHalf(p, SR); bounceHalf(p, SR);
          if (reach(p.x, p.y, t)) add(so, sn, t, p.x, p.y, R + 5);
        }
      }
      if (e.weapon === 'laser') {
        traceLaser(e.x, e.y, e.angle, 8, (x, y) => {
          if (reach(x, y, H)) for (let t = 2; t <= H; t += 4) add(so, sn, t, x, y, R + 4);
          return false;
        });
      } else if (e.weapon === 'rocket') {
        const c = cos(e.angle), s = sin(e.angle);
        for (let d = 16; d < 360; d += 12) {
          const x = e.x + c * d, y = e.y + s * d;
          if (reach(x, y, H)) for (let t = 4; t <= H; t += 4) add(so, sn, t, x, y, R + 4);
        }
      }
    }
  }
  function traceLaser(x, y, a, step, visit) {
    const p = { x: x + cos(a) * 14, y: y + sin(a) * 14, vx: cos(a) * step, vy: sin(a) * step };
    if (solid(p.x, p.y, 0)) { p.x = x; p.y = y; }
    let b = 0;
    for (let d = 0; d < 480; d += step) {
      const ox = p.vx, oy = p.vy;
      const nx = p.x + p.vx;
      if (solid(nx, p.y, 0)) p.vx = -p.vx; else p.x = nx;
      const ny = p.y + p.vy;
      if (solid(p.x, ny, 0)) p.vy = -p.vy; else p.y = ny;
      if (ox !== p.vx) b++;
      if (oy !== p.vy) b++;
      if (b > 3 || visit(p.x, p.y, b)) return;
    }
  }

  // ---------- strategic map ----------
  const danger = new Float64Array(N), value = new Float64Array(N), costMe = new Float64Array(N);
  const costG = new Float64Array(N), par = new Int16Array(N), seen = new Uint8Array(N);
  function dijkstra(src, cost) {
    cost.fill(1e9); seen.fill(0);
    cost[src] = 0; par[src] = src;
    for (let n = 0; n < N; n++) {
      let u = -1, b = 1e9;
      for (let c = 0; c < N; c++) if (!seen[c] && cost[c] < b) { b = cost[c]; u = c; }
      if (u < 0) break;
      seen[u] = 1;
      const a = adj[u];
      for (let i = 0; i < a.length; i++) {
        const v = a[i], w = b + 1 + danger[v] * 0.6;
        if (w < cost[v]) { cost[v] = w; par[v] = u; }
      }
    }
  }
  let goal = -1, boxGoal = false;
  function chooseGoal(o) {
    const me = o.self, my = cellOf(me.x, me.y), es = o.enemies;
    const ec = es.map(e => cellOf(e.x, e.y));
    for (let c = 0; c < N; c++) {
      let dg = 0, md = 12;
      for (let i = 0; i < ec.length; i++) {
        const d = D[c * N + ec[i]];
        if (d < md) md = d;
        if (d < 5) dg += (5 - d) * (5 - d) * (es[i].weapon ? 0.65 : 0.45);
        if (d < 8 && los[c * N + ec[i]]) dg += 2;
      }
      for (const m of mines) if (cellOf(m.x, m.y) === c) dg += 9;
      danger[c] = dg;
      const deg = adj[c].length;
      value[c] = min(md, 7) * 1.6 - dg * 2 + deg * 1.8 - (deg === 1 ? 7 : 0);
    }
    dijkstra(my, costMe);
    let best = -1e9, g = my;
    for (let c = 0; c < N; c++) {
      const s = value[c] - costMe[c] * 0.8 + (c === goal ? 2.5 : 0);
      if (s > best) { best = s; g = c; }
    }
    boxGoal = false;
    if (!me.weapon) {
      for (const p of o.pickups) {
        const c = cellOf(p.x, p.y), d = D[my * N + c];
        let ed = 999;
        for (let i = 0; i < ec.length; i++) if (!es[i].weapon) ed = min(ed, D[ec[i] * N + c]);
        const s = value[c] - costMe[c] * 0.8 + (p.type === 'mine' ? 24 : 18);
        if ((d <= ed + 1 || d <= 2) && s > best) { best = s; g = c; boxGoal = true; }
      }
    }
    goal = g;
    dijkstra(goal, costG);
  }
  function endScore(s, o) {
    const c = cellOf(s.x, s.y), n = par[c];
    const left = c === goal ? dist(s.x, s.y, cx(goal), cy(goal)) : dist(s.x, s.y, cx(n), cy(n)) + costG[n] * CELL;
    let v = -left * (boxGoal ? 0.2 : 0.11) - danger[c] * 0.7;
    if (c !== goal) v -= abs(wrap(atan2(cy(n) - s.y, cx(n) - s.x) - s.a)) * 1.2;
    const es = o.enemies;
    for (let i = 0; i < es.length; i++) {
      const d = dist(es[i].x, es[i].y, s.x, s.y);
      if (d < 120) v -= (120 - d) * 0.2;
    }
    for (let i = 0; i < mines.length; i++) {
      const d = dist(mines[i].x, mines[i].y, s.x, s.y);
      if (d < 36) v -= (36 - d) * 1.2;
    }
    return v;
  }

  // ---------- rollouts ----------
  let pen = 0;
  function check(s, t, ms) {
    const x = s.x, y = s.y;
    let i = t * CAP * 3;
    for (let end = i + hn[t] * 3; i < end; i += 3) {
      const dx = hz[i] - x, dy = hz[i + 1] - y, d2 = dx * dx + dy * dy, r = hz[i + 2];
      if (d2 < r * r) return false;
      if (d2 < (r + 5) * (r + 5)) pen += 1.2 / (1 + t * 0.1);
    }
    i = t * CAP * 3;
    for (let end = i + sn[t] * 3; i < end; i += 3) {
      const dx = so[i] - x, dy = so[i + 1] - y, r = so[i + 2];
      if (dx * dx + dy * dy < r * r) { pen += 5 / (1 + t * 0.06); break; }
    }
    for (let k = 0; k < ms.length; k++) {
      const m = ms[k];
      if (m.dead || t > m.ttl) continue;
      stepMissile(m, x, y);
      if (!m.dead && t > m.grace && dist(m.x, m.y, x, y) < R + 6) return false;
    }
    for (let k = 0; k < mines.length; k++) {
      const m = mines[k], dx = m.x - x, dy = m.y - y;
      if (dx * dx + dy * dy < 400 && t >= m.armsIn && t <= m.ttl) return false;
    }
    return true;
  }
  const MOVES = [0, 1, -1, 1, 1, -1, -1, 0, 0], TURNS = [0, 0, 0, -1, 1, -1, 1, -1, 1];
  const copyM = ms => ms.length ? ms.map(m => ({ x: m.x, y: m.y, a: m.a, sp: m.sp, dead: m.dead, ttl: m.ttl, grace: m.grace })) : ms;
  let prev = 0;
  function plan(o, aim, t0) {
    const me = o.self, first = [];
    let best = -1e18, bi = 0, bj = 0;
    for (let i = 0; i < 9; i++) {
      const s = { x: me.x, y: me.y, a: me.angle }, ms = copyM(chasers);
      let died = 0;
      pen = 0;
      for (let t = 1; t <= SEG; t++) {
        stepTank(s, MOVES[i], TURNS[i]);
        if (!check(s, t, ms)) { died = t; break; }
      }
      first.push({ s, ms, pen, died });
      if (died && died * 1000 - 100000 > best) { best = died * 1000 - 100000; bi = bj = i; }
    }
    for (let j = 0; j < 9; j++) {
      if (j > 0 && now() - t0 > 8) break;
      for (let i = 0; i < 9; i++) {
        const f = first[i];
        if (f.died) continue;
        const s = { x: f.s.x, y: f.s.y, a: f.s.a }, ms = copyM(f.ms);
        let died = 0;
        pen = f.pen;
        for (let t = SEG + 1; t <= H; t++) {
          stepTank(s, MOVES[j], t <= MID ? TURNS[j] : 0);
          if (!check(s, t, ms)) { died = t; break; }
        }
        let sc = (died ? died * 1000 - 100000 : 0) + endScore(s, o) - pen;
        for (let k = 0; k < ms.length; k++) if (!ms[k].dead) sc += min(200, dist(ms[k].x, ms[k].y, s.x, s.y)) * 0.15;
        if (aim !== null && TURNS[i] === aim) sc += 1.8;
        if (prev === i) sc += 0.4;
        if (sc > best) { best = sc; bi = i; bj = j; }
      }
    }
    prev = bi;
    return { i: bi, j: bj };
  }

  // ---------- offence ----------
  const pathX = new Float64Array(H + 1), pathY = new Float64Array(H + 1);
  function makePath(me, p) {
    const s = { x: me.x, y: me.y, a: me.angle };
    for (let t = 1; t <= H; t++) {
      const k = t <= SEG ? p.i : p.j;
      stepTank(s, MOVES[k], t <= MID ? TURNS[k] : 0);
      pathX[t - 1] = s.x; pathY[t - 1] = s.y;
    }
    pathX[H] = s.x; pathY[H] = s.y;
  }
  // >0: tick an enemy is hit; -1: hits me first; 0: nothing
  function simShot(me, angle, foes, speed, r, life, self) {
    const c = cos(angle), s = sin(angle), off = R + r + 1;
    const p = { x: me.x + c * off, y: me.y + s * off, vx: c * speed, vy: s * speed };
    if (solid(p.x, p.y, r)) { p.x = me.x; p.y = me.y; }
    for (let t = 1; t <= life; t++) {
      const k = t < 14 ? t : 14;
      for (let h = 0; h < 2; h++) {
        bounceHalf(p, r);
        for (let i = 0; i < foes.length; i++) {
          const e = foes[i];
          if (abs(e.x + e.vx * k - p.x) < R + r - 2 && abs(e.y + e.vy * k - p.y) < R + r - 2) return t;
        }
        if (self && t > 6 && t <= H && dist(pathX[t], pathY[t], p.x, p.y) < R + r + 3) return -1;
      }
    }
    return 0;
  }
  function useSpecial(o, me, foes) {
    const w = me.weapon, a = me.angle, my = cellOf(me.x, me.y);
    let nd = 999, ne = null;
    for (const e of foes) {
      const d = D[my * N + cellOf(e.x, e.y)];
      if (d < nd) { nd = d; ne = e; }
    }
    if (!ne) return false;
    if (w === 'laser') {
      let ok = false;
      traceLaser(me.x, me.y, a, 4, (x, y, b) => {
        if (b > 0 && dist(x, y, me.x, me.y) < R + 3) return true;
        for (const e of foes) if (dist(e.x, e.y, x, y) < R - 2) { ok = true; return true; }
        return false;
      });
      return ok;
    }
    if (w === 'rocket') {
      const c = cos(a), s = sin(a);
      return foes.some(e => {
        const d = (e.x - me.x) * c + (e.y - me.y) * s;
        if (d < 0 || d > 380) return false;
        const k = min(d / 5, 30);
        return abs((e.y + e.vy * k - me.y) * c - (e.x + e.vx * k - me.x) * s) < 9;
      });
    }
    if (w === 'shotgun') {
      let n = 0;
      for (let k = 0; k < 7; k++) {
        const t = simShot(me, a - 0.3 + k * 0.1, foes, 4.5, 1.5, 40, true);
        if (t < 0) return false;
        if (t > 0) n++;
      }
      return n >= 2;
    }
    if (w === 'burst') return simShot(me, a, foes, 2.8, 5, 85, true) > 38;
    if (w === 'missile') {
      if (nd > 5 || chasers.length) return false;
      const m = { x: me.x + cos(a) * 15, y: me.y + sin(a) * 15, a, sp: 2.2, dead: false };
      if (solid(m.x, m.y, 4)) return false;
      let hit = 0;
      for (let t = 1; t <= 180 && !hit; t++) {
        stepMissile(m, ne.x, ne.y);
        if (m.dead) return false;
        if (dist(m.x, m.y, ne.x, ne.y) < R + 4) hit = t;
      }
      if (!hit) return false;
      // I will be frozen, so standing still must be safe
      for (let t = 1; t <= H; t++) {
        for (let i = t * CAP * 3, end = i + hn[t] * 3; i < end; i += 3) if (dist(hz[i], hz[i + 1], me.x, me.y) < hz[i + 2]) return false;
        for (let i = t * CAP * 3, end = i + sn[t] * 3; i < end; i += 3) if (dist(so[i], so[i + 1], me.x, me.y) < so[i + 2]) return false;
      }
      return true;
    }
    if (w === 'mine') {
      if (adj[my].length === 1 || dist(pathX[H], pathY[H], me.x, me.y) < 40) return false;
      return nd <= 4 || (adj[my].length === 2 && nd <= 7) || o.pickups.some(p => D[my * N + cellOf(p.x, p.y)] <= 2);
    }
    return false;
  }

  const lx = new Float64Array(9), ly = new Float64Array(9), lt = new Int32Array(9), held = [];
  return {
    tick(o) {
      const t0 = now(), me = o.self;
      const foes = [];
      for (const e of o.enemies) {
        const seenLast = lt[e.id] === o.tick - 1 && !e.frozen;
        foes.push({ x: e.x, y: e.y, vx: seenLast ? e.x - lx[e.id] : 0, vy: seenLast ? e.y - ly[e.id] : 0 });
        // an enemy that just used a mine left it where it stood
        if (held[e.id] === 'mine' && e.weapon !== 'mine') ghostMines.push({ x: e.x, y: e.y, at: o.tick });
        lx[e.id] = e.x; ly[e.id] = e.y; lt[e.id] = o.tick; held[e.id] = e.weapon;
      }
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };

      ghostMines = ghostMines.filter(g => o.tick - g.at < 1500);
      mines = o.mines.slice();
      for (const g of ghostMines) mines.push({ x: g.x, y: g.y, armsIn: max(0, 90 - (o.tick - g.at)), ttl: 1500 - (o.tick - g.at) });

      buildHazards(o, t0);
      chooseGoal(o);

      const close = foes.filter(e => dist(e.x, e.y, me.x, me.y) < 220);
      const canShoot = close.length > 0 && me.shellsLive < 3;
      let aim = null;
      if (canShoot) {
        for (let k = 0; k <= 7 && now() - t0 < 6; k++) {
          if (simShot(me, me.angle + k * TR, close, SS, SR, 45, false) > 0) { aim = k ? 1 : 0; break; }
          if (k && simShot(me, me.angle - k * TR, close, SS, SR, 45, false) > 0) { aim = -1; break; }
        }
      }

      const p = plan(o, aim, t0);
      const move = MOVES[p.i], turn = TURNS[p.i];
      let fire = false, special = false;
      if (now() - t0 < 12) {
        makePath(me, p);
        // shots leave after this tick's movement
        const s = { x: me.x, y: me.y, a: me.angle };
        stepTank(s, move, turn);
        const after = { x: s.x, y: s.y, angle: s.a, weapon: me.weapon };
        if (canShoot && me.cooldown <= 0) {
          const hit = simShot(after, s.a, close, SS, SR, o.enemies.length <= 2 ? 65 : 42, true);
          if (hit > 0) {
            // if the target dodges, the shell must not come straight back
            fire = hit < 18 || simShot(after, s.a, [], SS, SR, H, true) === 0;
          }
        }
        if (me.weapon) special = useSpecial(o, after, foes);
        if (special && me.weapon === 'missile') fire = false;
      }
      return { move, turn, fire, special };
    },
  };
}
