// Ricochet Arena: a deterministic two-tank maze duel with bouncing shells.
// Shared by the Node tournament runner and the browser viewer.

export const C = Object.freeze({
  COLS: 9,
  ROWS: 6,
  CELL: 64,
  WALL: 4, // wall thickness, centred on grid lines
  TANK_R: 11,
  TANK_SPEED: 1.6, // px per tick at move = 1
  TANK_REVERSE: 1.0, // px per tick at move = -1
  TURN_RATE: 0.065, // radians per tick at turn = ±1
  SHELL_R: 2.5,
  SHELL_SPEED: 3.2, // px per tick
  SHELL_LIFE: 540, // ticks before a shell fizzles
  MAX_SHELLS: 5, // live shells per tank
  FIRE_COOLDOWN: 12, // ticks between shots
  SELF_GRACE: 6, // ticks after firing during which a shell cannot hit its owner
  MAX_TICKS: 3600, // 60 s at 60 ticks/s, then the round is a draw
  TICKS_PER_SECOND: 60,
});

export const WIDTH = C.COLS * C.CELL;
export const HEIGHT = C.ROWS * C.CELL;

// mulberry32: small, fast, deterministic PRNG
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- maze ----------

// cells[r][c] = { n, e, s, w } booleans (true = wall present)
export function makeMaze(rand) {
  const { COLS, ROWS } = C;
  const cells = [];
  for (let r = 0; r < ROWS; r++) {
    const row = [];
    for (let c = 0; c < COLS; c++) row.push({ n: true, e: true, s: true, w: true });
    cells.push(row);
  }
  const open = (r, c, dir) => {
    const opp = { n: 's', s: 'n', e: 'w', w: 'e' }[dir];
    const [dr, dc] = { n: [-1, 0], s: [1, 0], e: [0, 1], w: [0, -1] }[dir];
    cells[r][c][dir] = false;
    cells[r + dr][c + dc][opp] = false;
  };
  // randomised depth-first search gives a perfect maze
  const seen = cells.map((row) => row.map(() => false));
  const stack = [[Math.floor(rand() * ROWS), Math.floor(rand() * COLS)]];
  seen[stack[0][0]][stack[0][1]] = true;
  while (stack.length) {
    const [r, c] = stack[stack.length - 1];
    const options = [];
    if (r > 0 && !seen[r - 1][c]) options.push('n');
    if (r < ROWS - 1 && !seen[r + 1][c]) options.push('s');
    if (c > 0 && !seen[r][c - 1]) options.push('w');
    if (c < COLS - 1 && !seen[r][c + 1]) options.push('e');
    if (!options.length) {
      stack.pop();
      continue;
    }
    const dir = options[Math.floor(rand() * options.length)];
    open(r, c, dir);
    const [dr, dc] = { n: [-1, 0], s: [1, 0], e: [0, 1], w: [0, -1] }[dir];
    seen[r + dr][c + dc] = true;
    stack.push([r + dr, c + dc]);
  }
  // knock out extra walls so there are loops and open rooms
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (c < COLS - 1 && cells[r][c].e && rand() < 0.3) open(r, c, 'e');
      if (r < ROWS - 1 && cells[r][c].s && rand() < 0.3) open(r, c, 's');
    }
  }
  return cells;
}

// Axis-aligned wall rectangles {x, y, w, h}; long runs are merged.
export function wallRects(cells) {
  const { COLS, ROWS, CELL, WALL } = C;
  const h = WALL / 2;
  const rects = [];
  // horizontal walls on grid line y = r * CELL
  for (let r = 0; r <= ROWS; r++) {
    let start = -1;
    for (let c = 0; c <= COLS; c++) {
      const present =
        c < COLS && (r === 0 ? cells[0][c].n : r === ROWS ? cells[ROWS - 1][c].s : cells[r][c].n);
      if (present && start < 0) start = c;
      if (!present && start >= 0) {
        rects.push({ x: start * CELL - h, y: r * CELL - h, w: (c - start) * CELL + WALL, h: WALL });
        start = -1;
      }
    }
  }
  // vertical walls on grid line x = c * CELL
  for (let c = 0; c <= COLS; c++) {
    let start = -1;
    for (let r = 0; r <= ROWS; r++) {
      const present =
        r < ROWS && (c === 0 ? cells[r][0].w : c === COLS ? cells[r][COLS - 1].e : cells[r][c].w);
      if (present && start < 0) start = r;
      if (!present && start >= 0) {
        rects.push({ x: c * CELL - h, y: start * CELL - h, w: WALL, h: (r - start) * CELL + WALL });
        start = -1;
      }
    }
  }
  return rects;
}

function circleHitsRect(x, y, rad, rc) {
  const nx = Math.max(rc.x, Math.min(x, rc.x + rc.w));
  const ny = Math.max(rc.y, Math.min(y, rc.y + rc.h));
  const dx = x - nx;
  const dy = y - ny;
  return dx * dx + dy * dy < rad * rad;
}

function hitsAnyWall(x, y, rad, walls) {
  for (const w of walls) if (circleHitsRect(x, y, rad, w)) return true;
  return false;
}

// push a circle out of every wall it overlaps
function resolveCircle(p, rad, walls) {
  for (let iter = 0; iter < 4; iter++) {
    let moved = false;
    for (const w of walls) {
      const nx = Math.max(w.x, Math.min(p.x, w.x + w.w));
      const ny = Math.max(w.y, Math.min(p.y, w.y + w.h));
      let dx = p.x - nx;
      let dy = p.y - ny;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rad * rad) continue;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        p.x += (dx / d) * (rad - d);
        p.y += (dy / d) * (rad - d);
      } else {
        // centre inside the rectangle: push out along the shortest axis
        const left = p.x - w.x + rad;
        const right = w.x + w.w - p.x + rad;
        const up = p.y - w.y + rad;
        const down = w.y + w.h - p.y + rad;
        const m = Math.min(left, right, up, down);
        if (m === left) p.x -= left;
        else if (m === right) p.x += right;
        else if (m === up) p.y -= up;
        else p.y += down;
      }
      moved = true;
    }
    if (!moved) break;
  }
}

// cells at least `minDist` maze steps apart
function pickSpawns(cells, rand) {
  const { COLS, ROWS, CELL } = C;
  const dist = (sr, sc) => {
    const d = cells.map((row) => row.map(() => -1));
    d[sr][sc] = 0;
    const q = [[sr, sc]];
    while (q.length) {
      const [r, c] = q.shift();
      const cell = cells[r][c];
      const next = [];
      if (!cell.n) next.push([r - 1, c]);
      if (!cell.s) next.push([r + 1, c]);
      if (!cell.w) next.push([r, c - 1]);
      if (!cell.e) next.push([r, c + 1]);
      for (const [nr, nc] of next) {
        if (d[nr][nc] < 0) {
          d[nr][nc] = d[r][c] + 1;
          q.push([nr, nc]);
        }
      }
    }
    return d;
  };
  for (let tries = 0; ; tries++) {
    const a = [Math.floor(rand() * ROWS), Math.floor(rand() * COLS)];
    const b = [Math.floor(rand() * ROWS), Math.floor(rand() * COLS)];
    const d = dist(a[0], a[1])[b[0]][b[1]];
    const manhattan = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    if ((d >= 6 && manhattan >= 4) || tries > 500) {
      const toXY = ([r, c]) => ({ x: (c + 0.5) * CELL, y: (r + 0.5) * CELL });
      const angle = () => Math.floor(rand() * 4) * (Math.PI / 2);
      return [
        { ...toXY(a), angle: angle() },
        { ...toXY(b), angle: angle() },
      ];
    }
  }
}

// ---------- match ----------

// Build the arena for a seed. `swap` exchanges spawn points so both bots
// get to play each side of the same maze.
export function setupArena(seed, swap = false) {
  const rand = rng(seed);
  const cells = makeMaze(rand);
  const walls = wallRects(cells);
  const spawns = pickSpawns(cells, rand);
  if (swap) spawns.reverse();
  return { cells, walls, spawns };
}

// Public description of the maze handed to bots at start-up.
export function mazeInfo(arena) {
  return {
    cols: C.COLS,
    rows: C.ROWS,
    cell: C.CELL,
    width: WIDTH,
    height: HEIGHT,
    cells: arena.cells.map((row) => row.map((c) => ({ ...c }))),
    walls: arena.walls.map((w) => ({ ...w })),
  };
}

/**
 * Run one round between two controllers.
 * controllers[i].act(obs) -> { move, turn, fire } (may throw; treated as idle)
 * Returns { winner: 0 | 1 | null, reason, ticks, frames, events, stats }.
 * frames are recorded every `recordEvery` ticks for replays.
 */
export function playRound(arena, controllers, { recordEvery = 2 } = {}) {
  const { walls } = arena;
  const tanks = arena.spawns.map((s, i) => ({
    id: i,
    x: s.x,
    y: s.y,
    angle: s.angle,
    cooldown: 0,
    alive: true,
  }));
  let shells = [];
  let nextShellId = 1;
  const frames = [];
  const events = [];
  const stats = tanks.map(() => ({ shots: 0, bounces: 0, errors: 0, selfHit: false }));
  let winner = null;
  let reason = 'timeout';
  let tick = 0;

  const record = () => {
    const f = [tick];
    for (const t of tanks) f.push(Math.round(t.x * 10), Math.round(t.y * 10), Math.round(t.angle * 1000), t.alive ? 1 : 0);
    f.push(shells.length);
    for (const s of shells) f.push(s.id, s.owner, Math.round(s.x * 10), Math.round(s.y * 10));
    frames.push(f);
  };

  record();
  for (tick = 1; tick <= C.MAX_TICKS; tick++) {
    // 1. ask both controllers for actions (simultaneous moves)
    const actions = tanks.map((t, i) => {
      const enemy = tanks[1 - i];
      const obs = {
        tick,
        ticksLeft: C.MAX_TICKS - tick,
        self: {
          x: t.x,
          y: t.y,
          angle: t.angle,
          cooldown: t.cooldown,
          shellsLive: shells.filter((s) => s.owner === i).length,
        },
        enemy: { x: enemy.x, y: enemy.y, angle: enemy.angle },
        shells: shells.map((s) => ({
          x: s.x,
          y: s.y,
          vx: s.vx,
          vy: s.vy,
          mine: s.owner === i,
          age: s.age,
          ttl: C.SHELL_LIFE - s.age,
        })),
      };
      let a;
      try {
        a = controllers[i].act(obs) || {};
      } catch (err) {
        stats[i].errors++;
        if (stats[i].errors <= 3) events.push({ tick, type: 'error', tank: i, message: String(err && err.message ? err.message : err).slice(0, 200) });
        a = {};
      }
      const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
      return { move: num(a.move), turn: num(a.turn), fire: a.fire === true };
    });

    // 2. move tanks
    tanks.forEach((t, i) => {
      const a = actions[i];
      t.angle += a.turn * C.TURN_RATE;
      if (t.angle > Math.PI) t.angle -= 2 * Math.PI;
      if (t.angle < -Math.PI) t.angle += 2 * Math.PI;
      const sp = a.move >= 0 ? a.move * C.TANK_SPEED : a.move * C.TANK_REVERSE;
      const p = { x: t.x + Math.cos(t.angle) * sp, y: t.y + Math.sin(t.angle) * sp };
      resolveCircle(p, C.TANK_R, walls);
      t.x = p.x;
      t.y = p.y;
      if (t.cooldown > 0) t.cooldown--;
    });
    // tanks push each other apart
    {
      const [a, b] = tanks;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = C.TANK_R * 2;
      if (d < min && d > 1e-6) {
        const push = (min - d) / 2;
        const pa = { x: a.x - (dx / d) * push, y: a.y - (dy / d) * push };
        const pb = { x: b.x + (dx / d) * push, y: b.y + (dy / d) * push };
        resolveCircle(pa, C.TANK_R, walls);
        resolveCircle(pb, C.TANK_R, walls);
        Object.assign(a, pa);
        Object.assign(b, pb);
      }
    }

    // 3. fire
    tanks.forEach((t, i) => {
      if (!actions[i].fire || t.cooldown > 0) return;
      if (shells.filter((s) => s.owner === i).length >= C.MAX_SHELLS) return;
      const dx = Math.cos(t.angle);
      const dy = Math.sin(t.angle);
      let x = t.x + dx * (C.TANK_R + C.SHELL_R + 1);
      let y = t.y + dy * (C.TANK_R + C.SHELL_R + 1);
      // muzzle pressed against a wall: the shell starts at the hull centre and ricochets
      if (hitsAnyWall(x, y, C.SHELL_R, walls)) {
        x = t.x;
        y = t.y;
      }
      shells.push({ id: nextShellId++, owner: i, x, y, vx: dx * C.SHELL_SPEED, vy: dy * C.SHELL_SPEED, age: 0 });
      t.cooldown = C.FIRE_COOLDOWN;
      stats[i].shots++;
    });

    // 4. move shells in two half-steps, bouncing per axis, and check hits
    const dead = new Set();
    const SUB = 2;
    for (let step = 0; step < SUB; step++) {
      for (const s of shells) {
        if (s.gone) continue;
        s.x += s.vx / SUB;
        if (hitsAnyWall(s.x, s.y, C.SHELL_R, walls)) {
          s.x -= s.vx / SUB;
          s.vx = -s.vx;
          stats[s.owner].bounces++;
        }
        s.y += s.vy / SUB;
        if (hitsAnyWall(s.x, s.y, C.SHELL_R, walls)) {
          s.y -= s.vy / SUB;
          s.vy = -s.vy;
          stats[s.owner].bounces++;
        }
        for (const t of tanks) {
          if (!t.alive) continue;
          if (t.id === s.owner && s.age < C.SELF_GRACE) continue;
          const dx = s.x - t.x;
          const dy = s.y - t.y;
          const r = C.TANK_R + C.SHELL_R;
          if (dx * dx + dy * dy < r * r) {
            dead.add(t.id);
            s.gone = true;
            events.push({ tick, type: 'hit', tank: t.id, by: s.owner, shell: s.id });
            if (t.id === s.owner) stats[t.id].selfHit = true;
            break;
          }
        }
      }
    }
    for (const s of shells) s.age++;
    shells = shells.filter((s) => !s.gone && s.age < C.SHELL_LIFE);
    for (const id of dead) tanks[id].alive = false;

    if (tick % recordEvery === 0 || dead.size) record();

    if (dead.size) {
      if (dead.size === 2) {
        winner = null;
        reason = 'both destroyed';
      } else {
        const loser = [...dead][0];
        winner = 1 - loser;
        const ev = events.findLast((e) => e.type === 'hit' && e.tank === loser);
        reason = ev && ev.by === loser ? 'self-destruct' : 'shot';
      }
      break;
    }
  }
  return { winner, reason, ticks: Math.min(tick, C.MAX_TICKS), frames, events, stats };
}
