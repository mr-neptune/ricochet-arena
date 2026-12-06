// Relentless Hunter by claude-sonnet-5-5
// Aggressive pursuit. It paths by BFS to the nearest enemy or a weapon box it can reach first, fires with lead aim whenever it has line of sight, and spends every special offensively (laser, rocket, shotgun, burst, mine, close-range missile). A 30-tick projectile-trajectory simulation picks each tick's move, so it can hunt without dying to ricochets.
function makeBot(info) {
  const M = info.maze, K = info.constants, walls = M.walls, cells = M.cells;
  const COLS = 15, ROWS = 10, C = 64, TR = 11, H = 30;
  const grid = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x0 = c * C - 24, x1 = (c + 1) * C + 24, y0 = r * C - 24, y1 = (r + 1) * C + 24;
    grid.push(walls.filter(w => w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0));
  }
  const cl = (v, a, b) => v < a ? a : v > b ? b : v;
  function near(x, y) {
    return grid[cl(Math.floor(y / C), 0, ROWS - 1) * COLS + cl(Math.floor(x / C), 0, COLS - 1)];
  }
  function hitWall(x, y, r) {
    const L = near(x, y);
    for (let i = 0; i < L.length; i++) {
      const w = L[i];
      const dx = x - cl(x, w.x, w.x + w.w), dy = y - cl(y, w.y, w.y + w.h);
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  function segHits(ax, ay, bx, by, w, r) {
    let t0 = 0, t1 = 1;
    const mn = [w.x - r, w.y - r], mx = [w.x + w.w + r, w.y + w.h + r];
    const a = [ax, ay], d = [bx - ax, by - ay];
    for (let k = 0; k < 2; k++) {
      if (Math.abs(d[k]) < 1e-9) { if (a[k] < mn[k] || a[k] > mx[k]) return false; }
      else {
        let u = (mn[k] - a[k]) / d[k], v = (mx[k] - a[k]) / d[k];
        if (u > v) { const t = u; u = v; v = t; }
        if (u > t0) t0 = u; if (v < t1) t1 = v;
        if (t0 > t1) return false;
      }
    }
    return true;
  }
  function los(ax, ay, bx, by, r) {
    for (let i = 0; i < walls.length; i++) if (segHits(ax, ay, bx, by, walls[i], r)) return false;
    return true;
  }
  const nd = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const ad = (a, b) => Math.abs(nd(a - b));
  const cellOf = (x, y) => cl(Math.floor(y / C), 0, ROWS - 1) * COLS + cl(Math.floor(x / C), 0, COLS - 1);
  const prev = {}, vel = {};

  function bfs(src, ring) {
    const dist = new Array(COLS * ROWS).fill(-1), par = new Array(COLS * ROWS).fill(-1);
    dist[src] = 0; const q = [src];
    for (let h = 0; h < q.length; h++) {
      const u = q[h], r = (u / COLS) | 0, c = u % COLS, cell = cells[r][c];
      const nb = [];
      if (!cell.n && r > 0) nb.push(u - COLS);
      if (!cell.s && r < ROWS - 1) nb.push(u + COLS);
      if (!cell.w && c > 0) nb.push(u - 1);
      if (!cell.e && c < COLS - 1) nb.push(u + 1);
      for (const v of nb) {
        if (dist[v] >= 0) continue;
        const vr = (v / COLS) | 0, vc = v % COLS;
        if (Math.min(vr, vc, ROWS - 1 - vr, COLS - 1 - vc) < ring) continue;
        dist[v] = dist[u] + 1; par[v] = u; q.push(v);
      }
    }
    return { dist, par };
  }

  function beamHits(x, y, a, enemies) {
    let vx = Math.cos(a) * 2, vy = Math.sin(a) * 2, bounces = 0, len = 0, hit = false, bad = false;
    x += Math.cos(a) * (TR + 3.5); y += Math.sin(a) * (TR + 3.5);
    while (len < 480) {
      let nx = x + vx;
      if (hitWall(nx, y, 0)) { vx = -vx; bounces++; } else x = nx;
      let ny = y + vy;
      if (hitWall(x, ny, 0)) { vy = -vy; bounces++; } else y = ny;
      if (bounces > 3) break;
      len += 2;
      for (const e of enemies) if ((e.x - x) ** 2 + (e.y - y) ** 2 < (TR - 1) ** 2) hit = true;
      if (hit) break;
    }
    return hit;
  }

  return {
    tick(obs) {
      const me = obs.self, idle = { move: 0, turn: 0, fire: false, special: false };
      if (me.frozen) return idle;
      const en = obs.enemies.filter(e => e.alive);
      for (const e of en) {
        const p = prev[e.id];
        if (p) { const vx = e.x - p.x, vy = e.y - p.y; const o = vel[e.id] || { x: 0, y: 0 }; vel[e.id] = { x: o.x * 0.6 + vx * 0.4, y: o.y * 0.6 + vy * 0.4 }; }
        prev[e.id] = { x: e.x, y: e.y };
      }
      const z = obs.zone, ring = z.ring;
      const mc = cellOf(me.x, me.y);
      const B = bfs(mc, ring);
      // trajectories
      const flat = []; for (let t = 0; t < H; t++) flat.push([]);
      for (const s of obs.shells) {
        let x = s.x, y = s.y, vx = s.vx, vy = s.vy;
        const r = (s.kind === 'pellet' ? 1.5 : s.kind === 'burst' ? 5 : 2.5) + (s.kind === 'burst' && s.ttl < 40 ? 25 : 0);
        for (let t = 0; t < H; t++) {
          if (s.ttl != null && t >= s.ttl) break;
          for (let h = 0; h < 2; h++) {
            if (hitWall(x + vx / 2, y, 2.5)) vx = -vx; else x += vx / 2;
            if (hitWall(x, y + vy / 2, 2.5)) vy = -vy; else y += vy / 2;
          }
          if (s.owner === me.id && s.age + t + 1 < 7) continue;
          flat[t].push([x, y, r]);
        }
      }
      for (const m of obs.missiles) for (let t = 0; t < H; t++) {
        if (m.owner === me.id && m.age + t < 45) continue;
        flat[t].push([m.x + m.vx * (t + 1), m.y + m.vy * (t + 1), 6]);
      }
      for (const m of obs.rockets) for (let t = 0; t < H; t++) {
        if (m.owner === me.id && m.age + t < 9) continue;
        flat[t].push([m.x + m.vx * (t + 1), m.y + m.vy * (t + 1), 3]);
      }
      for (const f of obs.fragments) for (let t = 0; t < H; t++) {
        if (t >= f.ttl) break;
        flat[t].push([f.x + f.vx * (t + 1), f.y + f.vy * (t + 1), 1.5]);
      }
      for (const mn of obs.mines) for (let t = 0; t < H; t++) {
        if (mn.armsIn <= t + 1) flat[t].push([mn.x, mn.y, 22]);
      }

      // choose goal
      let goal = null, tgtE = null, bestD = 1e9;
      for (const e of en) {
        const d = B.dist[cellOf(e.x, e.y)];
        const dd = d < 0 ? 999 : d;
        if (dd < bestD) { bestD = dd; tgtE = e; }
      }
      if (!tgtE && en.length) tgtE = en[0];
      let goalXY = tgtE ? { x: tgtE.x, y: tgtE.y } : { x: 480, y: 320 };
      if (!me.weapon && obs.pickups.length) {
        const eb = en.map(e => bfs(cellOf(e.x, e.y), ring).dist);
        let bp = null, bpd = 1e9;
        for (const p of obs.pickups) {
          const pc = cellOf(p.x, p.y), d = B.dist[pc];
          if (d < 0 || d > 9) continue;
          let ok = true;
          for (const ed of eb) if (ed[pc] >= 0 && ed[pc] < d) ok = false;
          if (ok && d < bpd) { bpd = d; bp = p; }
        }
        if (bp) goalXY = { x: bp.x, y: bp.y };
      }
      const sa = z.safe, ns = z.nextSafe;
      const outside = (s, x, y, m) => x < s.x0 + m || x > s.x1 - m || y < s.y0 + m || y > s.y1 - m;
      if (outside(sa, me.x, me.y, 14) || (z.ticksToNext != null && z.ticksToNext < 500 && outside(ns, me.x, me.y, 14))) {
        const s = z.ticksToNext != null && z.ticksToNext < 500 ? ns : sa;
        goalXY = { x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 };
      }
      let wp = goalXY;
      const gc = cellOf(goalXY.x, goalXY.y);
      if (gc !== mc && B.dist[gc] > 0) {
        let c = gc; while (B.par[c] !== mc && B.par[c] >= 0) c = B.par[c];
        wp = { x: (c % COLS) * C + 32, y: ((c / COLS) | 0) * C + 32 };
      }
      const navAng = Math.atan2(wp.y - me.y, wp.x - me.x);

      // aim target
      let aimE = null, aimD = 1e9, aimPhi = 0;
      const W = me.weapon;
      for (const e of en) {
        const d = Math.hypot(e.x - me.x, e.y - me.y);
        if (d >= aimD) continue;
        const rk = W === 'rocket' && d < 320;
        if (rk || (d < 450 && los(me.x, me.y, e.x, e.y, 3))) { aimD = d; aimE = e; }
      }
      if (aimE) {
        const v = vel[aimE.id] || { x: 0, y: 0 };
        const sp = W === 'rocket' ? 5 : 3.2;
        const t = Math.min(50, aimD / sp);
        aimPhi = Math.atan2(aimE.y + v.y * t - me.y, aimE.x + v.x * t - me.x);
      }
      const phi = aimE ? aimPhi : navAng;

      // evaluate candidates
      let best = null, bc = 1e18;
      for (const mv of [1, 0, -1]) for (const tn of [-1, 0, 1]) {
        let x = me.x, y = me.y, a = me.angle, cost = 0, a6 = a, px = x, py = y;
        const spd = mv > 0 ? 1.6 * mv : 1.0 * mv;
        let dead = false;
        for (let t = 0; t < H; t++) {
          a += tn * 0.065;
          const nx = x + Math.cos(a) * spd, ny = y + Math.sin(a) * spd;
          if (!hitWall(nx, ny, TR)) { x = nx; y = ny; }
          else if (!hitWall(nx, y, TR)) x = nx;
          else if (!hitWall(x, ny, TR)) y = ny;
          if (t === 5) a6 = a;
          if (t === 13) { px = x; py = y; }
          if (!dead) {
            const L = flat[t];
            for (let i = 0; i < L.length; i++) {
              const q = L[i], rr = TR + q[2] + 1.5, dx = x - q[0], dy = y - q[1], d2 = dx * dx + dy * dy;
              if (d2 < rr * rr) { cost += 1000 * (1 + (H - t) / H); dead = true; break; }
              if (d2 < (rr + 8) * (rr + 8)) cost += 15;
            }
          }
        }
        if (outside(sa, x, y, 4)) cost += 600;
        if (z.ticksToNext != null && z.ticksToNext < H + 40 && outside(ns, x, y, 4)) cost += 300;
        if (aimE) {
          const e = ad(a6, phi);
          cost += e * 80 + Math.abs(mv) * 1.5;
          if (aimD > 180 && e < 0.3) cost -= mv * 4;
        } else {
          cost += Math.hypot(px - wp.x, py - wp.y) + (mv < 0 ? 6 : 0);
        }
        if (cost < bc) { bc = cost; best = { move: mv, turn: tn }; }
      }
      const a1 = me.angle + best.turn * 0.065;
      let fire = false, special = false;
      if (aimE && me.cooldown === 0 && me.shellsLive < 4) {
        const tol = Math.max(0.035, Math.atan2(11, aimD));
        if (W !== 'rocket' && ad(a1, aimPhi) < tol && aimD > 30) fire = true;
        else if (W === 'rocket' && ad(a1, aimPhi) < 0.1 && aimD < 150 && los(me.x, me.y, aimE.x, aimE.y, 3)) fire = true;
      }
      if (W) {
        if (W === 'laser') {
          if (beamHits(me.x, me.y, a1, en)) special = true;
        } else if (W === 'rocket') {
          if (aimE && aimD * Math.sin(Math.min(1.5, ad(a1, aimPhi))) < 8 && ad(a1, aimPhi) < 0.6) special = true;
        } else if (W === 'shotgun') {
          if (aimE && aimD < 230 && ad(a1, aimPhi) < 0.22) special = true;
        } else if (W === 'burst') {
          if (aimE && aimD > 110 && aimD < 300 && ad(a1, aimPhi) < 0.06) special = true;
        } else if (W === 'mine') {
          for (const e of en) {
            const d = Math.hypot(e.x - me.x, e.y - me.y);
            if (d < 170) { special = true; break; }
          }
        } else if (W === 'missile') {
          if (bestD >= 2 && bestD <= 5 && !(z.ticksToNext != null && z.ticksToNext < 300)) {
            let safe = true;
            for (const s of obs.shells) if (s.owner !== me.id && Math.hypot(s.x - me.x, s.y - me.y) < 150) safe = false;
            for (const r of obs.rockets) if (r.owner !== me.id && Math.hypot(r.x - me.x, r.y - me.y) < 150) safe = false;
            for (const e of en) if (e.weapon === 'laser' && Math.hypot(e.x - me.x, e.y - me.y) < 300) safe = false;
            if (safe) special = true;
          }
        }
      }
      return { move: best.move, turn: best.turn, fire, special };
    },
  };
}
