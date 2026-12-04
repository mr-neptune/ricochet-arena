// Sparring bot: drives through the maze to the nearest weapon box, then turns to the
// nearest enemy and uses the weapon once roughly aimed. Shoots plain shells on a clear line.
function makeBot(info) {
  const { cells, cell, cols, rows, walls } = info.maze;
  const cellOf = (x, y) => [Math.min(rows - 1, Math.max(0, Math.floor(y / cell))), Math.min(cols - 1, Math.max(0, Math.floor(x / cell)))];
  function bfs(r0, c0) {
    const prev = cells.map((row) => row.map(() => null));
    const seen = cells.map((row) => row.map(() => false));
    seen[r0][c0] = true;
    const q = [[r0, c0]];
    for (let h = 0; h < q.length; h++) {
      const [r, c] = q[h];
      const k = cells[r][c];
      for (const [ok, nr, nc] of [[!k.n, r - 1, c], [!k.s, r + 1, c], [!k.w, r, c - 1], [!k.e, r, c + 1]]) {
        if (ok && !seen[nr][nc]) { seen[nr][nc] = true; prev[nr][nc] = [r, c]; q.push([nr, nc]); }
      }
    }
    return prev;
  }
  function clear(ax, ay, bx, by) {
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 4);
    for (let i = 1; i < steps; i++) {
      const x = ax + ((bx - ax) * i) / steps, y = ay + ((by - ay) * i) / steps;
      for (const w of walls) if (x > w.x - 3 && x < w.x + w.w + 3 && y > w.y - 3 && y < w.y + w.h + 3) return false;
    }
    return true;
  }
  const steer = (s, tx, ty) => {
    let d = Math.atan2(ty - s.y, tx - s.x) - s.angle;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };
  return {
    tick(obs) {
      const s = obs.self, e = obs.enemy;
      if (!e) return {};
      if (s.weapon) {
        const d = steer(s, e.x, e.y);
        return { move: 0, turn: Math.max(-1, Math.min(1, d * 4)), special: s.weapon === 'mine' || Math.abs(d) < 0.1 };
      }
      let target = null, best = Infinity;
      for (const p of obs.pickups) { const d = Math.hypot(p.x - s.x, p.y - s.y); if (d < best) { best = d; target = p; } }
      if (!target) {
        const d = steer(s, e.x, e.y);
        return { move: 0, turn: Math.max(-1, Math.min(1, d * 4)), fire: Math.abs(d) < 0.08 && clear(s.x, s.y, e.x, e.y) };
      }
      const [r0, c0] = cellOf(s.x, s.y);
      const [tr, tc] = cellOf(target.x, target.y);
      let goal = [target.x, target.y];
      if (r0 !== tr || c0 !== tc) {
        const prev = bfs(r0, c0);
        let cur = [tr, tc];
        while (prev[cur[0]][cur[1]] && (prev[cur[0]][cur[1]][0] !== r0 || prev[cur[0]][cur[1]][1] !== c0)) cur = prev[cur[0]][cur[1]];
        goal = [(cur[1] + 0.5) * cell, (cur[0] + 0.5) * cell];
      }
      const d = steer(s, goal[0], goal[1]);
      return { move: Math.abs(d) < 0.6 ? 1 : 0.2, turn: Math.max(-1, Math.min(1, d * 3)) };
    },
  };
}
