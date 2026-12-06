// Lone Hunter by claude-sonnet-5-5
// An aggressive stalker that grabs weapon boxes, picks off the most isolated enemy at close range and takes bank shots, while still dodging forecast projectiles. It uses constant-time wall lookups, reused buffers, cached globals and a time budget to stay fast.
function makeBot(info) {
  const G = Math, sin = G.sin, cos = G.cos, sqrt = G.sqrt, atan2 = G.atan2, PI = G.PI, TAU = 2 * PI;
  const Clock = Date, F64 = Float64Array;
  const M = info.maze, COLS = M.cols, ROWS = M.rows, N = COLS * ROWS, W = M.width, HT = M.height;
  const R = 11, TR = 0.065, H = 40, SV = ROWS + 3, SH = COLS + 3, FT = 29;

  // wall segments on grid lines, for constant-time collision tests
  const V = new Uint8Array((COLS + 1) * SV + 4), Z = new Uint8Array((ROWS + 1) * SH + 4);
  const adj = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const w = M.cells[r][c], i = r * COLS + c, a = [];
    if (w.w) V[c * SV + r + 1] = 1;
    if (w.e) V[(c + 1) * SV + r + 1] = 1;
    if (w.n) Z[r * SH + c + 1] = 1;
    if (w.s) Z[(r + 1) * SH + c + 1] = 1;
    if (!w.n && r > 0) a.push(i - COLS);
    if (!w.s && r < ROWS - 1) a.push(i + COLS);
    if (!w.w && c > 0) a.push(i - 1);
    if (!w.e && c < COLS - 1) a.push(i + 1);
    adj.push(a);
  }
  function hit(x, y, r) {
    if (x < 0 || y < 0 || x > W || y > HT) return true;
    const e = 2 + r;
    let k = (x / 64 + 0.5) | 0, d = x - k * 64;
    if (d < e && d > -e) {
      const j = (y / 64) | 0, f = y - j * 64, b = k * SV + j;
      if (V[b + 1] === 1 || (f < e && V[b] === 1) || (f > 64 - e && V[b + 2] === 1)) return true;
    }
    k = (y / 64 + 0.5) | 0; d = y - k * 64;
    if (d < e && d > -e) {
      const i = (x / 64) | 0, f = x - i * 64, b = k * SH + i;
      if (Z[b + 1] === 1 || (f < e && Z[b] === 1) || (f > 64 - e && Z[b + 2] === 1)) return true;
    }
    return false;
  }
  function cellOf(x, y) {
    let c = (x / 64) | 0, r = (y / 64) | 0;
    c = c < 0 ? 0 : c >= COLS ? COLS - 1 : c;
    r = r < 0 ? 0 : r >= ROWS ? ROWS - 1 : r;
    return r * COLS + c;
  }
  const cx = i => (i % COLS) * 64 + 32, cy = i => ((i / COLS) | 0) * 64 + 32;

  // all-pairs maze distances and next steps
  const D = new Int16Array(N * N).fill(999), NX = new Int16Array(N * N);
  for (let s = 0; s < N; s++) {
    const q = [s];
    D[s * N + s] = 0;
    for (let h = 0; h < q.length; h++) {
      const u = q[h], l = adj[u];
      for (let i = 0; i < l.length; i++) if (D[s * N + l[i]] === 999) {
        D[s * N + l[i]] = D[s * N + u] + 1;
        q.push(l[i]);
      }
    }
  }
  for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
    let best = a;
    const l = adj[a];
    for (let i = 0; i < l.length; i++) if (D[l[i] * N + b] < D[best * N + b]) best = l[i];
    NX[a * N + b] = best;
  }

  const wrap = a => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };

  // tank movement on shared state
  let px = 0, py = 0, pa = 0;
  function push(x0, y0, x1, y1) {
    const qx = px < x0 ? x0 : px > x1 ? x1 : px, qy = py < y0 ? y0 : py > y1 ? y1 : py;
    const dx = px - qx, dy = py - qy, d2 = dx * dx + dy * dy;
    if (d2 < R * R && d2 > 1e-9) {
      const d = sqrt(d2);
      px = qx + dx / d * R;
      py = qy + dy / d * R;
    }
  }
  function stepTank(move, turn) {
    pa += turn * TR;
    const s = move > 0 ? 1.6 * move : move;
    if (s !== 0) { px += cos(pa) * s; py += sin(pa) * s; }
    let k = (px / 64 + 0.5) | 0, d = px - k * 64;
    if (d < 13 && d > -13) {
      const j = (py / 64) | 0;
      for (let n = j - 1; n <= j + 1; n++)
        if (V[k * SV + n + 1] === 1) push(k * 64 - 2, n * 64 - 2, k * 64 + 2, n * 64 + 66);
    }
    k = (py / 64 + 0.5) | 0; d = py - k * 64;
    if (d < 13 && d > -13) {
      const i = (px / 64) | 0;
      for (let n = i - 1; n <= i + 1; n++)
        if (Z[k * SH + n + 1] === 1) push(n * 64 - 2, k * 64 - 2, n * 64 + 66, k * 64 + 2);
    }
  }

  // bouncing projectile on shared state
  let bx = 0, by = 0, bvx = 0, bvy = 0;
  function bounce(r) {
    bx += bvx * 0.5;
    if (hit(bx, by, r)) { bx -= bvx * 0.5; bvx = -bvx; }
    by += bvy * 0.5;
    if (hit(bx, by, r)) { by -= bvy * 0.5; bvy = -bvy; }
  }
  function launch(x0, y0, a, speed, r) {
    bx = x0 + cos(a) * (R + r + 1);
    by = y0 + sin(a) * (R + r + 1);
    if (hit(bx, by, r)) { bx = x0; by = y0; }
    bvx = cos(a) * speed;
    bvy = sin(a) * speed;
  }

  const HC = 200;
  const hx = new F64((H + 1) * HC), hy = new F64((H + 1) * HC), hr = new F64((H + 1) * HC);
  const hn = new Int32Array(H + 1);
  function addHz(t, x, y, r) {
    if (hn[t] >= HC) return;
    const i = t * HC + hn[t]++;
    hx[i] = x; hy[i] = y; hr[i] = r;
  }

  let mx = 0, my = 0, ma = 0;
  function missileStep(speed, tx, ty) {
    const c = cellOf(mx, my), tc = cellOf(tx, ty);
    let gx = tx, gy = ty;
    if (c !== tc) { const n = NX[c * N + tc]; gx = cx(n); gy = cy(n); }
    const d = wrap(atan2(gy - my, gx - mx) - ma);
    ma += d > 0.12 ? 0.12 : d < -0.12 ? -0.12 : d;
    mx += cos(ma) * speed;
    my += sin(ma) * speed;
    return !hit(mx, my, 4);
  }

  const far = (s, me, range) => (s.x - me.x) * (s.x - me.x) + (s.y - me.y) * (s.y - me.y) > range * range;

  function buildHazards(obs) {
    hn.fill(0);
    const me = obs.self;
    let list = obs.shells;
    for (let n = 0; n < list.length; n++) {
      const s = list[n], kind = s.kind;
      const r = kind === 'burst' ? 5 : kind === 'pellet' ? 1.5 : 2.5;
      if (far(s, me, kind === 'pellet' ? 265 : kind === 'burst' ? 250 : 215)) continue;
      bx = s.x; by = s.y; bvx = s.vx; bvy = s.vy;
      const own = s.mine, age = s.age, ttl = s.ttl;
      for (let t = 1; t <= H && t <= ttl; t++) {
        for (let h = 0; h < 2; h++) {
          bounce(r);
          if (!(own && age + t <= 6)) addHz(t, bx, by, R + r + 1);
        }
        if (kind === 'burst' && ttl - t < 2) addHz(t, bx, by, 70);
      }
    }
    list = obs.rockets;
    for (let n = 0; n < list.length; n++) {
      const s = list[n], x = s.x, y = s.y, vx = s.vx, vy = s.vy;
      const own = s.owner === me.id, age = s.age;
      for (let t = 1; t <= H; t++) {
        if (own && age + t <= 8) continue;
        addHz(t, x + vx * (t - 0.5), y + vy * (t - 0.5), R + 5);
        addHz(t, x + vx * t, y + vy * t, R + 5);
      }
    }
    list = obs.fragments;
    for (let n = 0; n < list.length; n++) {
      const s = list[n];
      if (far(s, me, 300)) continue;
      const x = s.x, y = s.y, vx = s.vx, vy = s.vy, ttl = s.ttl;
      for (let t = 1; t <= H && t <= ttl; t++) {
        addHz(t, x + vx * (t - 0.5), y + vy * (t - 0.5), R + 3);
        addHz(t, x + vx * t, y + vy * t, R + 3);
      }
    }
    list = obs.missiles;
    for (let n = 0; n < list.length; n++) {
      const s = list[n];
      if (far(s, me, 220)) continue;
      const tg = obs.tanks[s.target] || me, speed = s.speed, tx = tg.x, ty = tg.y;
      mx = s.x; my = s.y; ma = s.angle;
      for (let t = 1; t <= H && t <= s.ttl; t++) {
        if (!missileStep(speed, tx, ty)) break;
        addHz(t, mx, my, R + 6);
      }
    }
    list = obs.mines;
    for (let n = 0; n < list.length; n++) {
      const m = list[n];
      if (far(m, me, 130)) continue;
      for (let t = m.armsIn > 1 ? m.armsIn : 1; t <= H && t <= m.ttl; t++) addHz(t, m.x, m.y, 21);
    }
  }

  const lastX = new F64(9), lastY = new F64(9), seen = new Uint8Array(9);
  const fx = new F64(9 * FT), fy = new F64(9 * FT);
  let foes = [], nf = 0;
  function predict(obs) {
    const en = obs.enemies;
    nf = en.length;
    foes = [];
    for (let i = 0; i < nf; i++) {
      const e = en[i], id = e.id;
      let x = e.x, y = e.y;
      let vx = seen[id] ? x - lastX[id] : 0, vy = seen[id] ? y - lastY[id] : 0;
      if (vx * vx + vy * vy > 6.3 || e.frozen) vx = vy = 0;
      foes.push({ id, x, y, angle: e.angle, frozen: e.frozen, armed: !!e.weapon, speed: sqrt(vx * vx + vy * vy) });
      for (let t = 0; t < FT; t++) {
        fx[i * FT + t] = x; fy[i * FT + t] = y;
        if (!hit(x + vx, y, R - 0.5)) x += vx;
        if (!hit(x, y + vy, R - 0.5)) y += vy;
      }
    }
    const all = obs.tanks;
    for (let i = 0; i < all.length; i++) {
      const t = all[i];
      lastX[t.id] = t.x; lastY[t.id] = t.y; seen[t.id] = 1;
    }
  }

  const pathX = new F64(H), pathY = new F64(H), tmpX = new F64(H), tmpY = new F64(H);

  // tick at which a bouncing shot reaches an enemy, or -1
  function trace(x0, y0, a, delay, speed, r, maxT, checkSelf) {
    launch(x0, y0, a, speed, r);
    const self2 = (R + r + 3) * (R + r + 3);
    for (let t = 1; t <= maxT; t++) {
      const k = t + delay < FT ? t + delay : FT - 1;
      const lim = R + r - (t > 30 ? 4 : 1.5), lim2 = lim * lim;
      for (let h = 0; h < 2; h++) {
        bounce(r);
        for (let i = 0; i < nf; i++) {
          const dx = bx - fx[i * FT + k], dy = by - fy[i * FT + k];
          if (dx * dx + dy * dy < lim2) return t > 80 && foes[i].speed > 0.3 ? -1 : t;
        }
        if (checkSelf && t > 6 && t <= H + 20) {
          const j = t <= H ? t - 1 : H - 1;
          const dx = bx - pathX[j], dy = by - pathY[j];
          if (dx * dx + dy * dy < self2) return -1;
        }
      }
    }
    return -1;
  }

  function laser(x0, y0, a) {
    let x = x0 + cos(a) * 14, y = y0 + sin(a) * 14, dx = cos(a) * 3, dy = sin(a) * 3, b = 0;
    if (hit(x, y, 0)) { x = x0; y = y0; }
    for (let d = 0; d < 480; d += 3) {
      x += dx;
      if (hit(x, y, 0)) { x -= dx; dx = -dx; b++; }
      y += dy;
      if (hit(x, y, 0)) { y -= dy; dy = -dy; b++; }
      if (b > 3) break;
      for (let i = 0; i < nf; i++) {
        const ex = x - foes[i].x, ey = y - foes[i].y;
        if (ex * ex + ey * ey < 81) return true;
      }
      if (b > 0 && (x - x0) * (x - x0) + (y - y0) * (y - y0) < 169) return false;
    }
    return false;
  }

  function rocketHits(x0, y0, a, delay) {
    const c = cos(a), s = sin(a);
    for (let t = 1; t < 90; t++) {
      const d = 14 + 5 * t, x = x0 + c * d, y = y0 + s * d;
      if (x < 0 || y < 0 || x > W || y > HT) return false;
      const k = t + delay < FT ? t + delay : FT - 1;
      for (let i = 0; i < nf; i++) {
        const ex = x - fx[i * FT + k], ey = y - fy[i * FT + k];
        if (ex * ex + ey * ey < (t > 30 ? 64 : 121)) return true;
      }
    }
    return false;
  }

  function shotgunHits(x, y, angle) {
    let n = 0;
    for (let i = 0; i < 7; i++) {
      const a = angle - 0.3 + i * 0.1;
      if (trace(x, y, a, 0, 4.5, 1.5, 34, false) > 0) n++;
      launch(x, y, a, 4.5, 1.5);
      for (let t = 1; t <= 60; t++) {
        bounce(1.5);
        const j = t <= H ? t - 1 : H - 1;
        if (t > 6 && (bx - pathX[j]) * (bx - pathX[j]) + (by - pathY[j]) * (by - pathY[j]) < 200) return false;
      }
    }
    return n >= 1;
  }

  function missileGood(me) {
    mx = me.x + cos(me.angle) * 16; my = me.y + sin(me.angle) * 16; ma = me.angle;
    if (hit(mx, my, 4)) return false;
    let target = null, bd = 6;
    const mc = cellOf(mx, my);
    for (let i = 0; i < nf; i++) {
      const d = D[mc * N + cellOf(foes[i].x, foes[i].y)];
      if (d < bd) { bd = d; target = foes[i]; }
    }
    if (target === null) return false;
    // we stand still while it flies, so nothing may be about to hit us
    for (let t = 1; t <= H; t++) for (let i = t * HC, end = i + hn[t]; i < end; i++)
      if ((me.x - hx[i]) * (me.x - hx[i]) + (me.y - hy[i]) * (me.y - hy[i]) < (hr[i] + 2) * (hr[i] + 2)) return false;
    for (let t = 1; t < 160; t++) {
      if (!missileStep(2.24, target.x, target.y)) return false;
      if ((mx - target.x) * (mx - target.x) + (my - target.y) * (my - target.y) < 200) return true;
      if (t > 45 && (mx - me.x) * (mx - me.x) + (my - me.y) * (my - me.y) < 225) return false;
    }
    return false;
  }

  let prey = -1;
  function chooseGoal(obs) {
    const me = obs.self, mc = cellOf(me.x, me.y);
    if (!me.weapon) {
      let best = null, bs = 14;
      const boxes = obs.pickups;
      for (let n = 0; n < boxes.length; n++) {
        const p = boxes[n], pc = cellOf(p.x, p.y), d = D[mc * N + pc];
        let rival = 999;
        for (let i = 0; i < nf; i++) if (!foes[i].armed) {
          const v = D[cellOf(foes[i].x, foes[i].y) * N + pc];
          if (v < rival) rival = v;
        }
        const s = d + (d > rival + 1 ? 6 : 0) - (p.type === 'laser' || p.type === 'rocket' ? 1 : 0);
        if (s < bs) { bs = s; best = p; }
      }
      if (best !== null) return { x: best.x, y: best.y, keep: 0 };
    }
    let target = null, bs = 1e9;
    for (let n = 0; n < nf; n++) {
      const f = foes[n], c = cellOf(f.x, f.y);
      let crowd = 0;
      for (let i = 0; i < nf; i++) if (i !== n && D[c * N + cellOf(foes[i].x, foes[i].y)] <= 3) crowd++;
      const s = D[mc * N + c] + crowd * 2.5 + (f.armed && !me.weapon ? 3 : 0) -
        (f.frozen ? 6 : 0) - (f.id === prey ? 2 : 0);
      if (s < bs) { bs = s; target = f; }
    }
    if (target === null) return { x: me.x, y: me.y, keep: 0 };
    prey = target.id;
    let keep = nf > 4 ? 2 : 1;
    if (target.frozen || me.weapon === 'shotgun') keep = 1;
    if (me.shellsLive >= 4 && !me.weapon) keep = 3;
    return { x: target.x, y: target.y, keep };
  }

  const AM = [1, 1, 1, 0, 0, 0, -1, -1, -1], AT = [0, -1, 1, 0, -1, 1, 0, -1, 1];
  const BM = [1, 1, 1, -1, 0], BT = [0, -1, 1, 0, 0];

  function plan(obs, goal, aim, start) {
    const me = obs.self, mc = cellOf(me.x, me.y), gc = cellOf(goal.x, goal.y);
    let wx = goal.x, wy = goal.y;
    const hold = goal.keep > 0 && D[mc * N + gc] <= goal.keep;
    if (!hold && mc !== gc) {
      const n = NX[mc * N + gc], n2 = NX[n * N + gc];
      wx = cx(n); wy = cy(n);
      const ex = n === gc ? goal.x : cx(n2), ey = n === gc ? goal.y : cy(n2);
      let clear = true;
      for (let i = 1; i <= 12 && clear; i++)
        if (hit(me.x + (ex - me.x) * i / 12, me.y + (ey - me.y) * i / 12, R - 0.5)) clear = false;
      if (clear) { wx = ex; wy = ey; }
    }

    let bestScore = -1e18, move = 0, turn = 0, safe = false;
    for (let i = 0; i < 9; i++) {
      if (i > 0 && Clock.now() - start > 9) break;
      const am = AM[i], at = AT[i];
      for (let j = 0; j < 5; j++) {
        px = me.x; py = me.y; pa = me.angle;
        let death = H + 1, margin = 12, midX = px, midY = py, midA = pa;
        for (let t = 1; t <= H; t++) {
          if (t <= 10) stepTank(am, at);
          else stepTank(BM[j], t <= 28 ? BT[j] : 0);
          tmpX[t - 1] = px; tmpY[t - 1] = py;
          if (t === 10) { midX = px; midY = py; midA = pa; }
          for (let k = t * HC, end = k + hn[t]; k < end; k++) {
            const dx = px - hx[k], dy = py - hy[k], r = hr[k], lim = r + margin;
            if (dx > lim || dx < -lim || dy > lim || dy < -lim) continue;
            const m = sqrt(dx * dx + dy * dy) - r;
            if (m < margin) margin = m;
            if (m < 0) { death = t; break; }
          }
          if (death <= H) break;
        }
        let s = death <= H ? death * 1000 : 100000 + (margin < 7 ? margin : 7) * 12;
        // positional preferences only apply if we lived through the first leg
        if (death > 10) {
          const dx = wx - midX, dy = wy - midY, d = sqrt(dx * dx + dy * dy);
          let err = wrap(atan2(dy, dx) - midA);
          if (err < 0) err = -err;
          if (hold) {
            const gap = d - (goal.keep * 45 + 25);
            s += -err * 20 - (gap < 0 ? -gap : gap) * 0.15;
          } else s += -d * 1.2 - err * 14;
          if (aim !== null) s += 45 - (at > aim ? at - aim : aim - at) * 30;
          for (let n = 0; n < nf; n++) {
            const f = foes[n], ex = midX - f.x, ey = midY - f.y, e2 = ex * ex + ey * ey;
            if (e2 >= 48400) continue;
            const ed = sqrt(e2);
            if (ed < 65) s -= (65 - ed) * 1.2;
            if (!f.frozen) {
              let off = wrap(atan2(ey, ex) - f.angle);
              if (off < 0) off = -off;
              if (off * ed < 22) s -= (220 - ed) * 0.22;
            }
          }
        }
        if (am === 0 && !hold) s -= 3;
        if (s > bestScore) {
          bestScore = s; move = am; turn = at; safe = death > H;
          // remember the path, holding the last position after a predicted death
          const len = death <= H ? death : H;
          for (let t = 0; t < H; t++) {
            const q = t < len ? t : len - 1;
            pathX[t] = tmpX[q]; pathY[t] = tmpY[q];
          }
        }
      }
    }
    return { move, turn, safe };
  }

  return {
    tick(obs) {
      const start = Clock.now();
      const me = obs.self;
      predict(obs);
      if (me.frozen) return { move: 0, turn: 0, fire: false, special: false };
      buildHazards(obs);
      const goal = chooseGoal(obs);
      const w = me.weapon;

      let aim = null;
      const canShell = me.shellsLive < 5 && me.cooldown < 10;
      if (w === 'laser' || w === 'rocket' || canShell) {
        for (let i = 0; i <= 16; i++) {
          if (Clock.now() - start > 5) break;
          const k = (i % 2 ? 1 : -1) * ((i + 1) >> 1);
          const a = me.angle + k * TR, delay = k < 0 ? -k : k;
          let ok = false;
          if (w === 'laser') ok = laser(me.x, me.y, a);
          else if (w === 'rocket') ok = rocketHits(me.x, me.y, a, delay);
          if (!ok && canShell) ok = trace(me.x, me.y, a, delay, 3.2, 2.5, 90, false) > 0;
          if (ok) { aim = k > 0 ? 1 : k < 0 ? -1 : 0; break; }
        }
      }

      const best = plan(obs, goal, aim, start);
      let move = best.move;
      const turn = best.turn;
      let fire = false, special = false;

      // shots leave after this tick's movement
      px = me.x; py = me.y; pa = me.angle;
      stepTank(move, turn);
      const nx = px, ny = py, na = pa;

      if (w === 'laser') special = laser(nx, ny, na);
      else if (w === 'rocket') special = rocketHits(nx, ny, na, 0);
      else if (w === 'shotgun') {
        for (let i = 0; i < nf; i++) if (!far(foes[i], me, 150)) {
          special = shotgunHits(nx, ny, na);
          break;
        }
      } else if (w === 'burst') {
        special = trace(nx, ny, na, 0, 2.8, 5, 100, true) > 45;
      } else if (w === 'missile') {
        if (best.safe && missileGood(me)) { special = true; move = 0; return { move: 0, turn: 0, fire: false, special }; }
      } else if (w === 'mine') {
        const mc = cellOf(me.x, me.y);
        for (let i = 0; i < nf && !special; i++) {
          const f = foes[i], d = D[mc * N + cellOf(f.x, f.y)];
          const behind = cos(atan2(f.y - me.y, f.x - me.x) - me.angle) * move < 0;
          special = (d <= 3 && behind) || (d <= 4 && adj[mc].length === 2 && move !== 0);
        }
      }

      if (me.cooldown === 0 && me.shellsLive < 5 && Clock.now() - start < 12) {
        const t = trace(nx, ny, na, 0, 3.2, 2.5, 100, true);
        // keep the last shell for close range
        if (t > 0 && (me.shellsLive < 4 || t < 30)) fire = true;
      }
      return { move, turn, fire, special };
    },
  };
}
