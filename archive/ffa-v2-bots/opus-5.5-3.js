// Bank Hunter by claude-opus-5-5
// An aggressive predator that hunts the nearest enemy by maze path distance. It scans 96 headings for direct or ricochet shots that reach an enemy (leading its movement) and never return to itself, then stops, turns, and fires along the best one. A two-stage lookahead against every simulated shell overrides any move that would get it hit.
function makeBot(info) {
  const C = info.constants, M = info.maze;
  const W = M.width, HH = M.height, CELL = M.cell, COLS = M.cols, ROWS = M.rows;
  const TR = C.TANK_R, SR = C.SHELL_R, SS = C.SHELL_SPEED, RATE = C.TURN_RATE;
  const HIT = TR + SR, GRACE = C.SELF_GRACE;
  const BS = 32, BW = Math.ceil(W / BS), BH = Math.ceil(HH / BS);
  const buckets = [];
  for (let i = 0; i < BW * BH; i++) buckets.push([]);
  for (const r of M.walls) {
    const x0 = Math.max(0, Math.floor((r.x - 14) / BS)), x1 = Math.min(BW - 1, Math.floor((r.x + r.w + 14) / BS));
    const y0 = Math.max(0, Math.floor((r.y - 14) / BS)), y1 = Math.min(BH - 1, Math.floor((r.y + r.h + 14) / BS));
    for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) buckets[by * BW + bx].push(r);
  }
  function inWall(x, y, r) {
    if (x < r || y < r || x > W - r || y > HH - r) return true;
    let bx = x / BS | 0, by = y / BS | 0;
    if (bx >= BW) bx = BW - 1; if (by >= BH) by = BH - 1;
    const b = buckets[by * BW + bx];
    for (let i = 0; i < b.length; i++) {
      const w = b[i];
      const cx = x < w.x ? w.x : (x > w.x + w.w ? w.x + w.w : x);
      const cy = y < w.y ? w.y : (y > w.y + w.h ? w.y + w.h : y);
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  function stepShell(s) {
    for (let h = 0; h < 2; h++) {
      s.x += s.vx / 2; if (inWall(s.x, s.y, SR)) { s.x -= s.vx / 2; s.vx = -s.vx; }
      s.y += s.vy / 2; if (inWall(s.x, s.y, SR)) { s.y -= s.vy / 2; s.vy = -s.vy; }
    }
  }
  const norm = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a <= -Math.PI) a += 2 * Math.PI; return a; };
  const clamp = (v, lo, hi) => v < lo ? lo : (v > hi ? hi : v);
  const cellOf = (x, y) => [clamp(Math.floor(x / CELL), 0, COLS - 1), clamp(Math.floor(y / CELL), 0, ROWS - 1)];

  function bfs(c0, r0) {
    const dist = new Array(COLS * ROWS).fill(-1), par = new Array(COLS * ROWS).fill(-1);
    const q = [r0 * COLS + c0]; dist[q[0]] = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const id = q[qi], c = id % COLS, r = (id / COLS) | 0, cl = M.cells[r][c];
      const nb = [];
      if (!cl.n && r > 0) nb.push(id - COLS);
      if (!cl.s && r < ROWS - 1) nb.push(id + COLS);
      if (!cl.w && c > 0) nb.push(id - 1);
      if (!cl.e && c < COLS - 1) nb.push(id + 1);
      for (const n of nb) if (dist[n] < 0) { dist[n] = dist[id] + 1; par[n] = id; q.push(n); }
    }
    return { dist, par };
  }

  // Simulate a shot from (ox,oy) at angle ang. Returns hit tick on an enemy or -1.
  function simShot(ox, oy, ang, maxT, ens, selfX, selfY) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    let mx = ox + ca * (TR + SR + 1), my = oy + sa * (TR + SR + 1);
    if (inWall(mx, my, SR)) { mx = ox; my = oy; }
    const s = { x: mx, y: my, vx: ca * SS, vy: sa * SS };
    let hitT = -1, end = maxT;
    const sm = (HIT + 6) * (HIT + 6), em = (HIT - 1) * (HIT - 1);
    for (let t = 1; t <= end; t++) {
      stepShell(s);
      if (t >= GRACE) {
        const dx = s.x - selfX, dy = s.y - selfY;
        if (dx * dx + dy * dy < sm) return -1;
      }
      if (hitT < 0) {
        const tt = t < 20 ? t : 20;
        for (let i = 0; i < ens.length; i++) {
          const e = ens[i];
          const dx = s.x - (e.x + e.vx * tt), dy = s.y - (e.y + e.vy * tt);
          if (dx * dx + dy * dy < em) { hitT = t; end = Math.min(maxT + 30, t + 30); break; }
        }
      }
    }
    return hitT;
  }

  let prev = {}, aim = null, lastPos = null, stuck = 0, stuckTurn = 1;
  const H = 36, K1 = 8;
  const ACTS = [[1, 0], [1, 1], [1, -1], [0, 1], [0, -1], [0, 0], [-1, 0], [-1, 1], [-1, -1]];
  let paths = [];
  let rx, ry, ra, rhit, rclr;
  function roll(x, y, a, mv, tr, t0, t1, clr) {
    const sp = mv > 0 ? mv * C.TANK_SPEED : mv * C.TANK_REVERSE;
    let hit = 999;
    for (let t = t0; t < t1; t++) {
      a += tr * RATE;
      const nx = x + Math.cos(a) * sp; if (!inWall(nx, y, TR)) x = nx;
      const ny = y + Math.sin(a) * sp; if (!inWall(x, ny, TR)) y = ny;
      for (let k = 0; k < paths.length; k++) {
        const p = paths[k];
        if (t >= p.n || t < p.minT) continue;
        const dx = p.xs[t] - x, dy = p.ys[t] - y;
        const d = Math.sqrt(dx * dx + dy * dy) - HIT;
        if (d < clr) clr = d;
        if (d < 1.5) { hit = t; break; }
      }
      if (hit < 999) break;
    }
    rx = x; ry = y; ra = a; rhit = hit; rclr = clr;
  }

  return {
    tick(obs) {
      const me = obs.self;
      const ens = obs.enemies.map(e => {
        const p = prev[e.id]; let vx = 0, vy = 0;
        if (p) {
          vx = e.x - p.x; vy = e.y - p.y;
          const m = Math.hypot(vx, vy);
          if (m > 1.7) { vx *= 1.6 / m; vy *= 1.6 / m; }
        }
        return { id: e.id, x: e.x, y: e.y, vx, vy };
      });
      prev = {};
      for (const e of obs.enemies) prev[e.id] = { x: e.x, y: e.y };

      // ---- aim scan ----
      if (ens.length && (obs.tick % 2 === 1 || !aim)) {
        aim = null; let best = 1e9;
        const N = 96;
        for (let i = 0; i < N; i++) {
          const ang = -Math.PI + (i + 0.5) * 2 * Math.PI / N;
          const d = Math.abs(norm(ang - me.angle));
          const ub = best - d / RATE * 0.8;
          if (ub <= 1) continue;
          const t = simShot(me.x, me.y, ang, Math.min(110, Math.floor(ub)), ens, me.x, me.y);
          if (t < 0) continue;
          const cost = t + d / RATE * 0.8;
          if (cost < best) { best = cost; aim = { ang, t }; }
        }
      }
      if (!ens.length) aim = null;

      // ---- intent ----
      let mv0 = 0, tr0 = 0;
      const steer = (px, py) => {
        const ang = Math.atan2(py - me.y, px - me.x);
        const d = norm(ang - me.angle);
        if (Math.abs(d) > 2.4) {
          const d2 = norm(ang + Math.PI - me.angle);
          tr0 = clamp(d2 / RATE, -1, 1); mv0 = Math.abs(d2) < 0.5 ? -1 : 0;
        } else {
          tr0 = clamp(d / RATE, -1, 1);
          mv0 = Math.abs(d) < 0.4 ? 1 : (Math.abs(d) < 1 ? 0.4 : 0);
        }
      };
      if (lastPos === null || obs.tick % 30 === 0) {
        if (lastPos && !aim && Math.hypot(me.x - lastPos.x, me.y - lastPos.y) < 4 && ens.length) {
          stuck = 25; stuckTurn = Math.random() < 0.5 ? -1 : 1;
        }
        lastPos = { x: me.x, y: me.y };
      }
      if (stuck > 0) { stuck--; mv0 = -1; tr0 = stuckTurn; }
      else if (aim) {
        tr0 = clamp(norm(aim.ang - me.angle) / RATE, -1, 1); mv0 = 0;
      } else if (ens.length) {
        const [mc, mr] = cellOf(me.x, me.y);
        const g = bfs(mc, mr);
        let tgt = null, bd = 1e9;
        for (const e of ens) {
          const [ec, er] = cellOf(e.x, e.y);
          const d = g.dist[er * COLS + ec];
          const dd = (d < 0 ? 999 : d) + Math.hypot(e.x - me.x, e.y - me.y) / 1000;
          if (dd < bd) { bd = dd; tgt = { e, id: er * COLS + ec }; }
        }
        const myId = mr * COLS + mc;
        if (tgt && tgt.id !== myId && g.dist[tgt.id] > 0) {
          let id = tgt.id;
          while (g.par[id] !== myId && g.par[id] >= 0) id = g.par[id];
          const nc = id % COLS, nr = (id / COLS) | 0;
          const ccx = (mc + 0.5) * CELL, ccy = (mr + 0.5) * CELL;
          let px = (nc + 0.5) * CELL, py = (nr + 0.5) * CELL;
          if (nc !== mc && Math.abs(me.y - ccy) > 14) { px = ccx; py = ccy; }
          if (nr !== mr && Math.abs(me.x - ccx) > 14) { px = ccx; py = ccy; }
          steer(px, py);
        } else if (tgt) steer(tgt.e.x, tgt.e.y);
      }

      // ---- shell paths for dodging ----
      paths = [];
      for (const s of obs.shells) {
        const dx = s.x - me.x, dy = s.y - me.y;
        if (dx * dx + dy * dy > 270 * 270) continue;
        const n = Math.min(H, s.ttl);
        const xs = new Float64Array(H), ys = new Float64Array(H);
        const sh = { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
        for (let t = 0; t < n; t++) { stepShell(sh); xs[t] = sh.x; ys[t] = sh.y; }
        const minT = s.mine ? Math.max(0, GRACE - s.age - 1) : 0;
        paths.push({ xs, ys, n, minT });
      }

      // ---- choose action ----
      let mv = mv0, tr = tr0;
      if (paths.length) {
        const cands = ACTS.slice(); cands.push([mv0, tr0]);
        const res = [];
        for (const A of cands) {
          roll(me.x, me.y, me.angle, A[0], A[1], 0, K1, 1e9);
          let bh = rhit, bc = rclr;
          if (rhit === 999) {
            const sx = rx, sy = ry, sa = ra, sc = rclr;
            bh = -1; bc = -1e9;
            for (const B of ACTS) {
              roll(sx, sy, sa, B[0], B[1], K1, H, sc);
              if (rhit > bh || (rhit === bh && rclr > bc)) { bh = rhit; bc = rclr; }
              if (bh === 999 && bc > 25) break;
            }
          }
          const goal = -(Math.abs(A[0] - mv0) + 1.2 * Math.abs(A[1] - tr0));
          res.push({ A, hit: bh, clr: bc, goal });
        }
        let pick = null, pv = -1e18;
        for (const r of res) {
          let v;
          if (r.hit === 999) v = 1e6 + (r.clr >= 6 ? 1000 : r.clr * 50) + r.goal * 10 + Math.min(r.clr, 40) * 0.05;
          else v = r.hit * 1000 + Math.min(r.clr, 40);
          if (v > pv) { pv = v; pick = r; }
        }
        mv = pick.A[0]; tr = pick.A[1];
      }

      // ---- fire check with post-action pose ----
      let fire = false;
      if (ens.length && me.cooldown === 0 && me.shellsLive < C.MAX_SHELLS) {
        const na = me.angle + clamp(tr, -1, 1) * RATE;
        const sp = mv > 0 ? mv * C.TANK_SPEED : mv * C.TANK_REVERSE;
        let nx = me.x + Math.cos(na) * sp, ny = me.y;
        if (inWall(nx, ny, TR)) nx = me.x;
        ny = me.y + Math.sin(na) * sp;
        if (inWall(nx, ny, TR)) ny = me.y;
        const t = simShot(nx, ny, na, 110, ens, nx, ny);
        if (t > 0) fire = true;
      }
      return { move: mv, turn: tr, fire };
    },
  };
}
