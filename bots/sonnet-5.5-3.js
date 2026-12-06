// Center Camper by claude-sonnet-5-5
// A zone-aware survivor that avoids fights early. It roams to the cells farthest from enemies, then settles in the final safe center, dodging by simulating bouncing projectiles. It shoots only with clear, aimed lead shots and uses special weapons only when the shot is aligned, or when a mine can ambush a close enemy.
function makeBot(info) {
  const C = info.constants, M = info.maze, W = M.walls;
  const COLS = 15, ROWS = 10, CELL = 64;
  const cellWalls = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * CELL - 24, x1 = (c + 1) * CELL + 24, y0 = r * CELL - 24, y1 = (r + 1) * CELL + 24;
    cellWalls.push(W.filter(w => w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0));
  }
  const cl = (v, a, b) => v < a ? a : v > b ? b : v;
  function hit(x, y, r) {
    const cx = cl(Math.floor(x / CELL), 0, COLS - 1), cy = cl(Math.floor(y / CELL), 0, ROWS - 1);
    if (x < r || y < r || x > 960 - r || y > 640 - r) return true;
    const L = cellWalls[cy * COLS + cx];
    for (let i = 0; i < L.length; i++) {
      const w = L[i];
      const nx = Math.max(w.x, Math.min(x, w.x + w.w)), ny = Math.max(w.y, Math.min(y, w.y + w.h));
      const dx = x - nx, dy = y - ny;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  // BFS all pairs
  const nb = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const k = M.cells[r][c], a = [];
    if (!k.n && r > 0) a.push((r - 1) * COLS + c);
    if (!k.s && r < ROWS - 1) a.push((r + 1) * COLS + c);
    if (!k.w && c > 0) a.push(r * COLS + c - 1);
    if (!k.e && c < COLS - 1) a.push(r * COLS + c + 1);
    nb.push(a);
  }
  const N_ = COLS * ROWS;
  const D = [], NEXT = [];
  for (let s = 0; s < N_; s++) {
    const d = new Array(N_).fill(99), nx = new Array(N_).fill(s);
    d[s] = 0; const q = [s];
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      for (const v of nb[u]) if (d[v] === 99) { d[v] = d[u] + 1; q.push(v); }
    }
    D.push(d);
  }
  // NEXT[s][t]: neighbor of s closest to t
  for (let s = 0; s < N_; s++) {
    const nx = new Array(N_).fill(s);
    for (let t = 0; t < N_; t++) {
      if (t === s) continue;
      let best = s, bd = 99;
      for (const v of nb[s]) if (D[v][t] < bd) { bd = D[v][t]; best = v; }
      nx[t] = best;
    }
    NEXT.push(nx);
  }
  const cellOf = (x, y) => cl(Math.floor(y / CELL), 0, ROWS - 1) * COLS + cl(Math.floor(x / CELL), 0, COLS - 1);
  const depth = c => { const r = Math.floor(c / COLS), q = c % COLS; return Math.min(r, q, ROWS - 1 - r, COLS - 1 - q); };
  const cx = c => (c % COLS) * CELL + 32, cy = c => Math.floor(c / COLS) * CELL + 32;
  const nd = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  function los(x0, y0, x1, y1) {
    const d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / 5);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (hit(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 3)) return false;
    }
    return true;
  }
  const prev = {};
  let goal = -1, goalAt = -999;
  const N = 30;

  return {
    tick(obs) {
      const me = obs.self, tk = obs.tick;
      const mc = cellOf(me.x, me.y);
      const enemies = obs.enemies.filter(e => e.alive);
      const vel = {};
      for (const e of enemies) {
        const p = prev[e.id];
        vel[e.id] = p ? { x: e.x - p.x, y: e.y - p.y } : { x: 0, y: 0 };
      }
      for (const e of enemies) prev[e.id] = { x: e.x, y: e.y };

      const z = obs.zone;
      const ringT = (z.ticksToNext !== null && z.ticksToNext < N + 60) ? z.nextRing : z.ring;
      let minDepth = ringT;
      if (tk > 6300) minDepth = Math.max(minDepth, 4);

      // goal selection
      const minED = c => { let m = 20; for (const e of enemies) m = Math.min(m, D[cellOf(e.x, e.y)][c]); return m; };
      let pk = null;
      if (!me.weapon) {
        let bd = 1e9;
        for (const p of obs.pickups) {
          const pc = cellOf(p.x, p.y);
          if (depth(pc) < ringT + (z.ticksToNext !== null && z.ticksToNext < 600 ? 1 : 0)) continue;
          if (D[mc][pc] > 5) continue;
          const dm = Math.hypot(p.x - me.x, p.y - me.y);
          let ok = true;
          for (const e of enemies) if (Math.hypot(p.x - e.x, p.y - e.y) < dm * 1.1) ok = false;
          if (ok && dm < bd) { bd = dm; pk = pc; }
        }
      }
      if (pk !== null) { goal = pk; goalAt = tk; }
      else if (goal < 0 || tk - goalAt > 25 || depth(goal) < minDepth) {
        let best = -1, bs = -1e9;
        for (let c = 0; c < N_; c++) {
          if (depth(c) < minDepth) continue;
          const dm = D[mc][c];
          if (dm > 9) continue;
          let s = minED(c) * 1.0 - 0.6 * dm + (tk > 5400 ? depth(c) * 0.3 : 0);
          if (c === goal) s += 1.5;
          if (s > bs) { bs = s; best = c; }
        }
        if (best < 0) best = (4 * COLS + 7);
        goal = best; goalAt = tk;
      }

      // target for shooting
      let tgt = null, tAim = 0, tDist = 0;
      {
        let bd = 1e9;
        for (const e of enemies) {
          const d = Math.hypot(e.x - me.x, e.y - me.y);
          if (d > 520) continue;
          const tt = d / C.SHELL_SPEED, v = vel[e.id];
          const px = e.x + v.x * tt * 0.8, py = e.y + v.y * tt * 0.8;
          if (!los(me.x, me.y, px, py) || !los(me.x, me.y, e.x, e.y)) continue;
          if (d < bd) { bd = d; tgt = e; tAim = Math.atan2(py - me.y, px - me.x); tDist = d; }
        }
      }

      // danger map
      const dang = [];
      for (let t = 0; t <= N; t++) dang.push([]);
      for (const s of obs.shells) {
        const r = s.kind === 'burst' ? 5 : s.kind === 'pellet' ? 1.5 : 2.5;
        const gr = s.owner === me.id ? Math.max(0, 6 - s.age) : 0;
        let x = s.x, y = s.y, vx = s.vx, vy = s.vy;
        for (let t = 1; t <= N; t++) {
          for (let h = 0; h < 2; h++) {
            const nx = x + vx / 2; if (hit(nx, y, r)) vx = -vx; else x = nx;
            const ny = y + vy / 2; if (hit(x, ny, r)) vy = -vy; else y = ny;
          }
          if (t > gr) dang[t].push([x, y, r]);
        }
      }
      for (const r of obs.rockets) {
        const gr = r.owner === me.id ? Math.max(0, 8 - r.age) : 0;
        for (let t = gr + 1; t <= N; t++) dang[t].push([r.x + r.vx * t, r.y + r.vy * t, 3]);
      }
      for (const f of obs.fragments) {
        for (let t = 1; t <= N && t < f.ttl - f.age; t++) dang[t].push([f.x + f.vx * t, f.y + f.vy * t, 1.5]);
      }
      for (const m of obs.missiles) {
        let x = m.x, y = m.y;
        for (let t = 1; t <= N; t++) {
          x += m.vx; y += m.vy;
          if (hit(x, y, 4)) break;
          dang[t].push([x, y, 4]);
        }
      }

      // candidates
      let bestA = null, bestC = 1e18;
      const gx = cx(goal), gy = cy(goal);
      const moves = [1, 0, -1], turns = [-1, 0, 1];
      for (const mv of moves) for (const tr of turns) {
        let x = me.x, y = me.y, a = me.angle, cost = 0;
        const sp = mv > 0 ? C.TANK_SPEED * mv : C.TANK_REVERSE * mv;
        for (let t = 1; t <= N; t++) {
          a += tr * C.TURN_RATE;
          const nx = x + Math.cos(a) * sp; if (!hit(nx, y, 11)) x = nx;
          const ny = y + Math.sin(a) * sp; if (!hit(x, ny, 11)) y = ny;
          const L = dang[t];
          for (let i = 0; i < L.length; i++) {
            const d = Math.hypot(L[i][0] - x, L[i][1] - y);
            if (d < 11 + L[i][2] + 3) cost += 2000 * (1 + (N - t) / N);
          }
          for (const m of obs.mines) {
            if (t >= m.armsIn && Math.hypot(m.x - x, m.y - y) < 24) cost += 800;
          }
        }
        const ec = cellOf(x, y);
        if (depth(ec) < ringT) cost += 400 * (ringT - depth(ec));
        let pot;
        if (ec === goal) pot = Math.hypot(x - gx, y - gy) * 0.5;
        else {
          const n = NEXT[ec][goal];
          pot = D[ec][goal] * 64 + Math.hypot(x - cx(n), y - cy(n));
        }
        cost += pot * 0.5;
        if (tgt) cost += Math.abs(nd(tAim - a)) * 40;
        // avoid close enemies
        for (const e of enemies) {
          const d = Math.hypot(e.x - x, e.y - y);
          if (d < 50) cost += (50 - d) * 4;
        }
        cost += (mv === 0 ? 3 : 0);
        if (cost < bestC) { bestC = cost; bestA = { move: mv, turn: tr }; }
      }

      let fire = false, special = false;
      if (tgt && me.shellsLive < 3 && me.cooldown === 0 && Math.abs(nd(tAim - me.angle)) < 0.07 && tDist < 420) fire = true;

      const w = me.weapon;
      if (w) {
        const ne = enemies.reduce((b, e) => (!b || Math.hypot(e.x - me.x, e.y - me.y) < Math.hypot(b.x - me.x, b.y - me.y)) ? e : b, null);
        const nPath = ne ? D[mc][cellOf(ne.x, ne.y)] : 99;
        if (w === 'laser' && ne) {
          for (const e of enemies) {
            const d = Math.hypot(e.x - me.x, e.y - me.y);
            if (d < 440 && los(me.x, me.y, e.x, e.y) && Math.abs(nd(Math.atan2(e.y - me.y, e.x - me.x) - me.angle)) < Math.atan2(8, d)) special = true;
          }
        } else if (w === 'rocket') {
          for (const e of enemies) {
            const d = Math.hypot(e.x - me.x, e.y - me.y);
            if (d < 450 && Math.abs(nd(Math.atan2(e.y - me.y, e.x - me.x) - me.angle)) < Math.atan2(7, d)) special = true;
          }
        } else if (w === 'shotgun') {
          for (const e of enemies) {
            const d = Math.hypot(e.x - me.x, e.y - me.y);
            if (d < 230 && los(me.x, me.y, e.x, e.y) && Math.abs(nd(Math.atan2(e.y - me.y, e.x - me.x) - me.angle)) < 0.25) special = true;
          }
        } else if (w === 'burst') {
          for (const e of enemies) {
            const d = Math.hypot(e.x - me.x, e.y - me.y);
            if (d > 130 && d < 400 && los(me.x, me.y, e.x, e.y) && Math.abs(nd(Math.atan2(e.y - me.y, e.x - me.x) - me.angle)) < 0.06) special = true;
          }
        } else if (w === 'mine') {
          if (nPath <= 3 || (tk > 6800 && mc === goal)) special = true;
        } else if (w === 'missile') {
          if (ne && nPath <= 4 && nPath >= 2 && dang[1].length === 0 && dang[10].length === 0) {
            let near = 0;
            for (const e of enemies) if (D[mc][cellOf(e.x, e.y)] <= 3) near++;
            if (near <= 1) special = true;
          }
        }
      }

      return { move: bestA.move, turn: bestA.turn, fire, special };
    },
  };
}
