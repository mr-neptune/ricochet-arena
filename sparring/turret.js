// Sparring bot: wanders, turns toward the nearest enemy, fires when it has a clear straight shot.
function makeBot(info) {
  const walls = info.maze.walls;
  function clear(ax, ay, bx, by) {
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 4);
    for (let i = 1; i < steps; i++) {
      const x = ax + ((bx - ax) * i) / steps, y = ay + ((by - ay) * i) / steps;
      for (const w of walls) if (x > w.x - 3 && x < w.x + w.w + 3 && y > w.y - 3 && y < w.y + w.h + 3) return false;
    }
    return true;
  }
  let wander = 0;
  return {
    tick(obs) {
      const s = obs.self, e = obs.enemy;
      wander++;
      if (!e) return { move: 0, turn: 0, fire: false };
      const want = Math.atan2(e.y - s.y, e.x - s.x);
      let d = want - s.angle;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      if (clear(s.x, s.y, e.x, e.y)) return { move: 0, turn: Math.max(-1, Math.min(1, d * 4)), fire: Math.abs(d) < 0.08 };
      return { move: 1, turn: Math.sin(wander / 40), fire: false };
    },
  };
}
