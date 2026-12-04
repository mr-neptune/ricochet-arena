// Bank Shot by claude-sonnet-5-5
// Simulates every nearby ricochet to pick a safe one- or two-stage manoeuvre, steering clear of likely enemy shots. Fires only when a simulated (possibly banked) shell hits a predicted target without returning to its own path, with a time budget that keeps each tick fast.
function makeBot(info) {
  // Cache globals: global lookups can be very slow inside a sandbox
  const sqrt = Math.sqrt, cos = Math.cos, sin = Math.sin, atan2 = Math.atan2;
  const floor = Math.floor, ceil = Math.ceil, min = Math.min, max = Math.max, abs = Math.abs;
  const F32 = Float32Array, now = Date.now.bind(Date);

  const K = info.constants, mz = info.maze;
  const R = K.TANK_R, SR = K.SHELL_R, SS = K.SHELL_SPEED, TR = K.TURN_RATE, CELL = K.CELL;
  const FWD = K.TANK_SPEED, REV = K.TANK_REVERSE, GRACE = K.SELF_GRACE, MAXS = K.MAX_SHELLS;
  const COLS = mz.cols, ROWS = mz.rows;
  const H = 48, VT = 40, MAXT = 48, MAXV = 24, SAFE2 = (R + SR + 0.9) * (R + SR + 0.9);
  const PT = 130;

  const GW = mz.width * 2, GH = mz.height * 2;
  const grid = new Uint8Array(GW * GH);
  for (const w of mz.walls) {
    const x0 = max(0, floor((w.x - SR) * 2)), x1 = min(GW, ceil((w.x + w.w + SR) * 2));
    const y0 = max(0, floor((w.y - SR) * 2)), y1 = min(GH, ceil((w.y + w.h + SR) * 2));
    for (let y = y0; y < y1; y++) grid.fill(1, y * GW + x0, y * GW + x1);
  }
  function solid(x, y) {
    if (!(x >= 0 && y >= 0 && x < mz.width && y < mz.height)) return true;
    return grid[((y * 2) | 0) * GW + ((x * 2) | 0)] === 1;
  }

  const buckets = [], nbrs = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * CELL - R - 4, x1 = (c + 1) * CELL + R + 4;
    const y0 = r * CELL - R - 4, y1 = (r + 1) * CELL + R + 4;
    const flat = [];
    for (const w of mz.walls) {
      if (w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0) flat.push(w.x, w.y, w.x + w.w, w.y + w.h);
    }
    buckets.push(new F32(flat));
    const q = mz.cells[r][c], i = r * COLS + c, l = [];
    if (!q.n && r > 0) l.push(i - COLS);
    if (!q.s && r < ROWS - 1) l.push(i + COLS);
    if (!q.w && c > 0) l.push(i - 1);
    if (!q.e && c < COLS - 1) l.push(i + 1);
    nbrs.push(l);
  }
  function cellOf(x, y) {
    let c = (x / CELL) | 0, r = (y / CELL) | 0;
    c = c < 0 ? 0 : c >= COLS ? COLS - 1 : c;
    r = r < 0 ? 0 : r >= ROWS ? ROWS - 1 : r;
    return r * COLS + c;
  }

  let PX = 0, PY = 0;
  function resolve(x, y) {
    const lx = x % CELL, ly = y % CELL, m = R + 2.5;
    if (!(lx > m && lx < CELL - m && ly > m && ly < CELL - m)) {
      const l = buckets[cellOf(x, y)];
      for (let i = 0; i < l.length; i += 4) {
        const cx = x < l[i] ? l[i] : x > l[i + 2] ? l[i + 2] : x;
        const cy = y < l[i + 1] ? l[i + 1] : y > l[i + 3] ? l[i + 3] : y;
        const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
        if (d2 < R * R && d2 > 1e-9) {
          const d = sqrt(d2);
          x = cx + dx / d * R;
          y = cy + dy / d * R;
        }
      }
    }
    PX = x; PY = y;
  }

  // writes x,y for each half step into buf
  function simShell(buf, off, x, y, vx, vy, ticks, life) {
    let hx = vx * 0.5, hy = vy * 0.5;
    for (let t = 0; t < ticks; t++) {
      for (let h = 0; h < 2; h++) {
        x += hx;
        if (solid(x, y)) { x -= hx; hx = -hx; }
        y += hy;
        if (solid(x, y)) { y -= hy; hy = -hy; }
        buf[off++] = t < life ? x : -9999;
        buf[off++] = t < life ? y : -9999;
      }
    }
  }
  function muzzle(buf, off, x, y, a, ticks) {
    const c = cos(a), s = sin(a), m = R + SR + 1;
    let sx = x + c * m, sy = y + s * m;
    if (solid(sx, sy)) { sx = x; sy = y; }
    simShell(buf, off, sx, sy, c * SS, s * SS, ticks, ticks);
  }

  const wrap = a => atan2(sin(a), cos(a));

  function bfs(sources) {
    const d = new Array(nbrs.length).fill(99), q = [];
    for (const s of sources) { d[s] = 0; q.push(s); }
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      for (const j of nbrs[i]) if (d[j] > d[i] + 1) { d[j] = d[i] + 1; q.push(j); }
    }
    return d;
  }

  const last = [], paths = [];
  for (let i = 0; i < 9; i++) paths.push(new F32(PT * 2));
  const threat = new F32(MAXT * H * 4), virt = new F32(MAXV * VT * 4), vw = new F32(MAXV);
  const scratch = new F32(H * 4), shot = new F32(PT * 4);
  let px = new F32(H), py = new F32(H), bx = new F32(H), by = new F32(H);
  let prevM = 0, prevT = 0;
  const base = [];
  for (const m of [1, 0, -1]) for (const t of [-1, 0, 1]) base.push([m, t]);

  function predict(e) {
    const p = last[e.id];
    let v = 0, w = 0;
    if (p) {
      v = (e.x - p.x) * cos(e.angle) + (e.y - p.y) * sin(e.angle);
      v = max(-REV, min(FWD, v));
      w = max(-TR, min(TR, wrap(e.angle - p.angle)));
    }
    last[e.id] = { x: e.x, y: e.y, angle: e.angle };
    const out = paths[e.id];
    let x = e.x, y = e.y, a = e.angle;
    for (let t = 0; t < PT; t++) {
      if (t < 28) {
        if (t < 14) a += w;
        if (v !== 0) {
          resolve(x + cos(a) * v, y + sin(a) * v);
          x = PX; y = PY;
        }
      }
      out[t * 2] = x; out[t * 2 + 1] = y;
    }
    return { path: out, w: w };
  }

  // tick at which a shot from (x,y,a) reaches a predicted enemy, or -1
  function trace(x, y, a, preds, delay, maxT, ownX, ownY) {
    const c = cos(a), s = sin(a), m = R + SR + 1;
    let sx = x + c * m, sy = y + s * m;
    if (solid(sx, sy)) { sx = x; sy = y; }
    let hx = c * SS * 0.5, hy = s * SS * 0.5;
    const n = preds.length;
    for (let t = 0; t < maxT; t++) {
      for (let h = 0; h < 2; h++) {
        sx += hx;
        if (solid(sx, sy)) { sx -= hx; hx = -hx; }
        sy += hy;
        if (solid(sx, sy)) { sy -= hy; hy = -hy; }
      }
      const j = min(PT - 1, t + delay) * 2;
      for (let i = 0; i < n; i++) {
        const p = preds[i].path, dx = sx - p[j], dy = sy - p[j + 1];
        if (dx * dx + dy * dy < 115) return t;
      }
      if (t >= GRACE) {
        const k = t < H ? t : H - 1;
        const dx = sx - (ownX ? ownX[k] : x), dy = sy - (ownY ? ownY[k] : y);
        if (dx * dx + dy * dy < 250) return -1;
      }
    }
    return -1;
  }

  return {
    tick(obs) {
      const start = now();
      const me = obs.self, enemies = obs.enemies, mx = me.x, my = me.y;
      const preds = enemies.map(predict);

      let nT = 0;
      const shells = obs.shells, reach = (SS + FWD) * H + 30;
      for (let i = 0; i < shells.length && nT < MAXT; i++) {
        const s = shells[i];
        if (abs(s.x - mx) > reach || abs(s.y - my) > reach) continue;
        simShell(scratch, 0, s.x, s.y, s.vx, s.vy, H, s.ttl);
        // keep only shells that can actually reach us
        for (let t = 0; t < H; t += 2) {
          const dx = scratch[t * 4] - mx, dy = scratch[t * 4 + 1] - my, r = FWD * t + 22;
          if (dx * dx + dy * dy < r * r) {
            threat.set(scratch, nT * H * 4);
            nT++;
            break;
          }
        }
      }

      let nV = 0, near = null, nd = 1e9;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        const dx = e.x - mx, dy = e.y - my, d = sqrt(dx * dx + dy * dy);
        if (d < nd) { nd = d; near = e; }
        if (d > 260 || nV > MAXV - 3) continue;
        muzzle(virt, nV * VT * 4, e.x, e.y, e.angle, VT);
        vw[nV++] = 1;
        if (d < 150) {
          for (let j = -1; j <= 1; j += 2) {
            muzzle(virt, nV * VT * 4, e.x, e.y, e.angle + j * 0.2, VT);
            vw[nV++] = 0.5;
          }
        }
      }

      let aim = null, aimW = 8;
      if (near && me.shellsLive < MAXS && me.cooldown < 10) {
        let bestAim = 1e9;
        // alternate parity each tick to cover all headings
        for (let n = 0; n <= 20; n++) {
          const i = n === 0 ? 0 : (n & 1 ? 1 : -1) * (((n + 1) >> 1) * 2 - (obs.tick & 1));
          const a = me.angle + i * TR, delay = max(abs(i), me.cooldown);
          if (abs(i) * 1.5 >= bestAim) continue;
          const t = trace(mx, my, a, preds, delay, 80, null, null);
          if (t >= 0 && t + abs(i) * 1.5 < bestAim) { bestAim = t + abs(i) * 1.5; aim = a; aimW = 45; }
          if (now() - start > 4) break;
        }
      }

      let hunt = null, field = null;
      const enemyDist = bfs(enemies.map(e => cellOf(e.x, e.y)));
      if (near) {
        field = bfs([cellOf(near.x, near.y)]);
        if (enemies.length <= 2 && me.shellsLive < 4) hunt = field;
        if (aim === null) {
          const c = cellOf(mx, my);
          let tx = near.x, ty = near.y;
          if (field[c] > 1) {
            let b = c;
            for (const j of nbrs[c]) if (field[j] < field[b]) b = j;
            tx = (b % COLS + 0.5) * CELL;
            ty = (floor(b / COLS) + 0.5) * CELL;
          }
          aim = atan2(ty - my, tx - mx);
        }
      }
      const aimTurn = aim === null ? 0 : max(-1, min(1, wrap(aim - me.angle) / TR));

      let bestScore = -1e18, best = base[4], danger = true;

      function evaluate(a, b, k) {
        let x = mx, y = my, ang = me.angle, c = 1, s = 0;
        let dead = H + 1, close = 0, vpen = 0, vmask = 0;
        for (let t = 0; t < H; t++) {
          const act = t < k ? a : b;
          if (t === 0 || t === k || act[1] !== 0) {
            ang += act[1] * TR;
            c = cos(ang); s = sin(ang);
          }
          const sp = act[0] > 0 ? act[0] * FWD : act[0] * REV;
          if (sp !== 0) {
            resolve(x + c * sp, y + s * sp);
            x = PX; y = PY;
          }
          px[t] = x; py[t] = y;
          for (let i = 0, j = t * 4; i < nT; i++, j += H * 4) {
            let dx = threat[j + 2] - x, dy = threat[j + 3] - y;
            if (dx > 24 || dx < -24 || dy > 24 || dy < -24) continue;
            let d = dx * dx + dy * dy;
            dx = threat[j] - x; dy = threat[j + 1] - y;
            const d1 = dx * dx + dy * dy;
            if (d1 < d) d = d1;
            if (d < SAFE2) { dead = t + 1; break; }
            if (d < 400) {
              const q = (20 - sqrt(d)) * (H - t) / H * 4;
              if (q > close) close = q;
            }
          }
          if (dead <= H) break;
          if (t < VT) {
            for (let i = 0, j = t * 4 + 2; i < nV; i++, j += VT * 4) {
              const dx = virt[j] - x, dy = virt[j + 1] - y;
              if (dx < 16 && dx > -16 && dy < 16 && dy > -16 && !(vmask & (1 << i))) {
                vmask |= 1 << i;
                vpen += vw[i] * (VT + 10 - t) * 4;
              }
            }
          }
          if ((t & 7) === 7 && (H + 1) * 1000 - vpen - close + 100 < bestScore) return;
        }
        let score = dead * 1000 - close - vpen;
        if (dead > H) {
          const cl = cellOf(x, y);
          score += min(enemyDist[cl], 4) * 14;
          score += nbrs[cl].length <= 1 ? -35 : nbrs[cl].length * 6;
          if (hunt) score -= abs(hunt[cl] - 2) * 40;
          for (let i = 0; i < enemies.length; i++) {
            const dx = enemies[i].x - px[12], dy = enemies[i].y - py[12], d2 = dx * dx + dy * dy;
            if (d2 < 12100) score -= (110 - sqrt(d2)) * 1.5;
          }
        }
        if (aim !== null) {
          const h = me.angle + a[1] * TR * (a[1] === aimTurn ? 1 : min(k, 6));
          score -= abs(wrap(aim - h)) * aimW;
        }
        if (a[0] === prevM && a[1] === prevT) score += 4;
        if (score > bestScore) {
          bestScore = score; best = a;
          danger = dead <= H || vpen + close > 40;
          let tmp = bx; bx = px; px = tmp;
          tmp = by; by = py; py = tmp;
          for (let t = max(1, dead - 1); t < H && dead <= H; t++) { bx[t] = bx[t - 1]; by[t] = by[t - 1]; }
        }
      }

      const firsts = base.concat([[1, aimTurn], [0, aimTurn], [-1, aimTurn]]);
      for (const a of firsts) evaluate(a, a, H);
      const splits = [12, 4, 24];
      for (let s = 0; s < 3 && danger; s++) {
        for (let i = 0; i < firsts.length; i++) {
          if (now() - start > 6) { s = 3; break; }
          for (let j = 0; j < base.length; j++) {
            if (firsts[i] !== base[j]) evaluate(firsts[i], base[j], splits[s]);
          }
        }
      }

      prevM = best[0]; prevT = best[1];

      let fire = false;
      if (me.cooldown === 0 && me.shellsLive < MAXS && near) {
        const ang = me.angle + best[1] * TR;
        const sp = best[0] > 0 ? best[0] * FWD : best[0] * REV;
        resolve(mx + cos(ang) * sp, my + sin(ang) * sp);
        const maxT = [120, 100, 75, 55, 35][me.shellsLive] || 35;
        fire = trace(PX, PY, ang, preds, 0, maxT, bx, by) >= 0;
      }

      return { move: best[0], turn: best[1], fire: fire };
    },
  };
}
