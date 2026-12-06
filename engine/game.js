// Ricochet Arena: a deterministic free-for-all tank battle in a maze with bouncing shells.
// Shared by the Node tournament runner and the browser viewer.

export const C = Object.freeze({
  COLS: 15,
  ROWS: 10,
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
  MAX_TICKS: 18000, // 5 min at 60 ticks/s, then every survivor shares the win
  TICKS_PER_SECOND: 60,
  // weapon boxes
  PICKUP_FIRST: 300, // tick of the first box
  PICKUP_GAP_MIN: 240, // ticks between boxes, uniform in [min, max]
  PICKUP_GAP_MAX: 480,
  MAX_PICKUPS: 4, // boxes on the map at once
  PICKUP_R: 8, // a tank collects a box when centres are within TANK_R + PICKUP_R
  PICKUP_CLEARANCE: 128, // boxes spawn at least this far from every living tank
  // laser: instant beam that mirrors off walls
  LASER_RANGE: 480, // px of beam
  LASER_BOUNCES: 3,
  // GPS missile: guided through the maze; its owner is frozen while it flies
  MISSILE_SPEED_MIN: 2.08, // each missile gets a random speed in [min, max]: 1.3-1.5x TANK_SPEED
  MISSILE_SPEED_MAX: 2.4,
  MISSILE_TURN: 0.12, // radians per tick
  MISSILE_LIFE: 480, // 8 s
  MISSILE_R: 4,
  MISSILE_GRACE: 45, // ticks before it can hit its owner
  MISSILE_SEEK: 6, // maze steps; with no enemy this close the missile hunts its owner
  // shotgun
  PELLETS: 7,
  PELLET_SPREAD: 0.6, // total fan angle in radians
  PELLET_SPEED: 4.5,
  PELLET_LIFE: 540,
  PELLET_R: 1.5,
  // mine
  MINE_ARM: 90, // ticks after dropping before it can trigger
  MINE_TRIGGER: 17, // a tank centre this close to an armed mine sets it off
  MINE_BLAST: 30, // every tank centre within this radius dies
  MINE_LIFE: 1500, // ticks after dropping before an unexploded mine disappears (25 s)
  // rocket: straight line, passes through walls
  ROCKET_SPEED: 5,
  ROCKET_R: 3,
  ROCKET_GRACE: 8,
  // burst shell: a big bouncing shell that explodes into fragments that ignore walls
  BURST_SPEED: 2.8,
  BURST_R: 5,
  BURST_LIFE: 300, // explodes when this runs out, or when it hits a tank
  FRAGMENTS: 14,
  FRAG_SPEED_MIN: 2,
  FRAG_SPEED_MAX: 6,
  FRAG_LIFE: 40,
  FRAG_R: 1.5,
  // shrinking zone: from ZONE_START, one more outer ring of cells closes every ZONE_STEP ticks;
  // a tank whose centre is in a closed cell is destroyed
  ZONE_START: 7200, // 2 min
  ZONE_STEP: 1800, // 30 s
  ZONE_MAX_RING: 4, // the centre (COLS - 8) x (ROWS - 8) cells never close
});

export const WEAPONS = Object.freeze(['laser', 'missile', 'shotgun', 'mine', 'rocket', 'burst']);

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

function mazeDistances(cells, sr, sc) {
  const d = cells.map((row) => row.map(() => -1));
  d[sr][sc] = 0;
  const q = [[sr, sc]];
  for (let h = 0; h < q.length; h++) {
    const [r, c] = q[h];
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
}

// n spawn cells, spread out: each at least `minDist` maze steps from the others
function pickSpawns(cells, n, rand) {
  const { COLS, ROWS, CELL } = C;
  for (let minDist = 7; minDist >= 1; minDist--) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const chosen = [];
      const dists = [];
      for (let tries = 0; tries < 400 && chosen.length < n; tries++) {
        const r = Math.floor(rand() * ROWS);
        const c = Math.floor(rand() * COLS);
        if (dists.every((d) => d[r][c] >= minDist)) {
          chosen.push([r, c]);
          dists.push(mazeDistances(cells, r, c));
        }
      }
      if (chosen.length === n) {
        const headings = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
        return chosen.map(([r, c]) => ({
          x: (c + 0.5) * CELL,
          y: (r + 0.5) * CELL,
          angle: headings[Math.floor(rand() * 4)],
        }));
      }
    }
  }
  throw new Error(`could not place ${n} tanks`);
}

// ---------- shrinking zone ----------

// number of closed outer rings at a tick (0 before ZONE_START)
export function zoneRing(tick) {
  if (tick < C.ZONE_START) return 0;
  return Math.min(C.ZONE_MAX_RING, 1 + Math.floor((tick - C.ZONE_START) / C.ZONE_STEP));
}

// how deep a cell is: 0 for the outer ring, 1 for the next, ...; closed when depth < ring
export function cellDepth(r, c) {
  return Math.min(r, c, C.ROWS - 1 - r, C.COLS - 1 - c);
}

// safe rectangle in px for a ring count
export function safeRect(ring) {
  return { x0: ring * C.CELL, y0: ring * C.CELL, x1: (C.COLS - ring) * C.CELL, y1: (C.ROWS - ring) * C.CELL };
}

// ---------- match ----------

// Build the arena for a seed with n spawn points.
export function setupArena(seed, n = 2) {
  const rand = rng(seed);
  const cells = makeMaze(rand);
  const walls = wallRects(cells);
  const spawns = pickSpawns(cells, n, rand);
  return { cells, walls, spawns, seed };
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

const KIND = { shell: 0, pellet: 1, missile: 2, rocket: 3, burst: 5, fragment: 6 }; // 4 was the travelling laser
const wrapAngle = (a) => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
};
const cellOf = (x, y) => [
  Math.max(0, Math.min(C.ROWS - 1, Math.floor(y / C.CELL))),
  Math.max(0, Math.min(C.COLS - 1, Math.floor(x / C.CELL))),
];

/**
 * Run one free-for-all round. controllers[i].act(obs) -> { move, turn, fire, special }
 * (may throw; treated as idle). The round ends when at most one tank is left
 * or time runs out.
 *
 * Returns { ticks, reason, frames, events, tanks: [{ diedAt, place, kills, killedBy, cause, selfKill, shots, specials, errors }] }.
 * place: 1 = sole survivor; survivors at the time limit are ranked above every
 * destroyed tank by kills (more kills = better place, equal kills share a place);
 * tanks that die on the same tick share a place.
 *
 * frames are recorded every `recordEvery` ticks and on every tick with a death:
 * [tick, (x*2, y*2, angle*100, alive, weaponCode, frozen) per tank,
 *  projectileCount, (id, owner, kind, x*2, y*2) per projectile]
 * weaponCode: 0 none, else 1 + index in WEAPONS.
 * kind: 0 shell, 1 pellet, 2 missile, 3 rocket, 5 burst shell, 6 fragment (4 is unused).
 * events carry spawns, pickups, lasers, mines and hits for the viewer.
 */
export function playRound(arena, controllers, { recordEvery = 3 } = {}) {
  const { walls, cells } = arena;
  const n = controllers.length;
  const rand = rng((arena.seed ?? 1) * 7919 + 17); // weapon-box schedule, independent of the bots
  const fxRand = rng((arena.seed ?? 1) * 104729 + 3); // burst fragments and missile speeds
  const tanks = arena.spawns.slice(0, n).map((s, i) => ({ id: i, x: s.x, y: s.y, angle: s.angle, cooldown: 0, alive: true, weapon: null }));
  const out = tanks.map(() => ({ diedAt: null, place: null, kills: 0, killedBy: null, cause: null, selfKill: false, shots: 0, pickups: 0, specials: 0, errors: 0 }));
  let projectiles = []; // shells, pellets, missiles, rockets
  let pickups = [];
  let mines = [];
  let nextId = 1;
  let nextPickupAt = C.PICKUP_FIRST;
  const frames = [];
  const events = [];
  let tick = 0;
  let reason = 'timeout';

  const frozen = (i) => projectiles.some((p) => p.kind === 'missile' && p.owner === i);
  const weaponCode = (w) => (w ? WEAPONS.indexOf(w) + 1 : 0);
  const record = () => {
    const f = [tick];
    for (const t of tanks) f.push(Math.round(t.x * 2), Math.round(t.y * 2), Math.round(t.angle * 100), t.alive ? 1 : 0, weaponCode(t.weapon), frozen(t.id) ? 1 : 0);
    f.push(projectiles.length);
    for (const p of projectiles) f.push(p.id, p.owner, KIND[p.kind], Math.round(p.x * 2), Math.round(p.y * 2));
    frames.push(f);
  };
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

  // deaths collected during a tick, applied at the end so same-tick deaths share a place
  let dead = [];
  const kill = (victim, by, cause) => {
    if (!tanks[victim].alive || dead.includes(victim)) return false;
    dead.push(victim);
    out[victim].killedBy = by;
    out[victim].cause = cause;
    if (by === victim) out[victim].selfKill = true;
    else if (by !== null) out[by].kills++;
    events.push({ tick, type: 'hit', tank: victim, by, cause });
    return true;
  };
  const living = () => tanks.filter((t) => t.alive && !dead.includes(t.id));

  function spawnPickup() {
    if (pickups.length >= C.MAX_PICKUPS) return;
    const ringSoon = zoneRing(tick + C.ZONE_STEP);
    for (let tries = 0; tries < 200; tries++) {
      const r = Math.floor(rand() * C.ROWS);
      const c = Math.floor(rand() * C.COLS);
      if (cellDepth(r, c) < ringSoon) continue;
      const x = (c + 0.5) * C.CELL;
      const y = (r + 0.5) * C.CELL;
      if (tanks.some((t) => t.alive && Math.hypot(t.x - x, t.y - y) < C.PICKUP_CLEARANCE)) continue;
      if (pickups.some((p) => Math.hypot(p.x - x, p.y - y) < 1)) continue;
      if (mines.some((m) => Math.hypot(m.x - x, m.y - y) < C.MINE_BLAST)) continue;
      const type = WEAPONS[Math.floor(rand() * WEAPONS.length)];
      const p = { id: nextId++, type, x, y, born: tick };
      pickups.push(p);
      events.push({ tick, type: 'spawn', id: p.id, weapon: type, x, y });
      return;
    }
  }

  // laser: march along the beam in 2 px steps, mirroring off walls like a shell
  function fireLaser(t, i) {
    let dx = Math.cos(t.angle);
    let dy = Math.sin(t.angle);
    let x = t.x + dx * (C.TANK_R + 2);
    let y = t.y + dy * (C.TANK_R + 2);
    if (hitsAnyWall(x, y, 0.5, walls)) {
      x = t.x;
      y = t.y;
    }
    const points = [[x, y]];
    let bounces = 0;
    const STEP = 2;
    for (let travelled = 0; travelled < C.LASER_RANGE; travelled += STEP) {
      x += dx * STEP;
      if (hitsAnyWall(x, y, 0.5, walls)) {
        x -= dx * STEP;
        dx = -dx;
        bounces++;
        points.push([x, y]);
      }
      y += dy * STEP;
      if (hitsAnyWall(x, y, 0.5, walls)) {
        y -= dy * STEP;
        dy = -dy;
        bounces++;
        points.push([x, y]);
      }
      if (bounces > C.LASER_BOUNCES) break;
      for (const o of tanks) {
        if (!o.alive || dead.includes(o.id)) continue;
        if (o.id === i && bounces === 0) continue;
        if (Math.hypot(o.x - x, o.y - y) < C.TANK_R) {
          points.push([x, y]);
          events.push({ tick, type: 'laser', owner: i, points: points.map(([a, b]) => [Math.round(a), Math.round(b)]) });
          kill(o.id, i, 'laser');
          return;
        }
      }
    }
    points.push([x, y]);
    events.push({ tick, type: 'laser', owner: i, points: points.map(([a, b]) => [Math.round(a), Math.round(b)]) });
  }

  // nearest living enemy of `owner` by maze steps from (x, y): { id, steps } or null
  function nearestByMaze(owner, x, y) {
    const [r, c] = cellOf(x, y);
    const d = mazeDistances(cells, r, c);
    let best = null;
    let bd = Infinity;
    for (const o of tanks) {
      if (!o.alive || o.id === owner) continue;
      const [or, oc] = cellOf(o.x, o.y);
      const k = d[or][oc] + Math.hypot(o.x - x, o.y - y) / 1000;
      if (k < bd) {
        bd = k;
        best = { id: o.id, steps: d[or][oc] };
      }
    }
    return best;
  }

  function pickMissileTarget(m) {
    const e = nearestByMaze(m.owner, m.x, m.y);
    if (e && e.steps <= C.MISSILE_SEEK) return e.id;
    return tanks[m.owner].alive ? m.owner : null;
  }

  function steerMissile(m) {
    // keep a live enemy target; otherwise look again, falling back to the owner
    if (m.target === null || m.target === m.owner || !tanks[m.target].alive) m.target = pickMissileTarget(m);
    if (m.target === null) return;
    const tg = tanks[m.target];
    const [mr, mc] = cellOf(m.x, m.y);
    const [tr, tc] = cellOf(tg.x, tg.y);
    let ax = tg.x;
    let ay = tg.y;
    if (mr !== tr || mc !== tc) {
      const d = mazeDistances(cells, tr, tc);
      const cell = cells[mr][mc];
      const options = [];
      if (!cell.n) options.push([mr - 1, mc]);
      if (!cell.s) options.push([mr + 1, mc]);
      if (!cell.w) options.push([mr, mc - 1]);
      if (!cell.e) options.push([mr, mc + 1]);
      let best = null;
      for (const [r, c] of options) if (!best || d[r][c] < d[best[0]][best[1]]) best = [r, c];
      if (best && (best[0] !== tr || best[1] !== tc)) {
        ax = (best[1] + 0.5) * C.CELL;
        ay = (best[0] + 0.5) * C.CELL;
      }
    }
    const want = Math.atan2(ay - m.y, ax - m.x);
    const diff = wrapAngle(want - m.angle);
    m.angle = wrapAngle(m.angle + Math.max(-C.MISSILE_TURN, Math.min(C.MISSILE_TURN, diff)));
    m.vx = Math.cos(m.angle) * m.speed;
    m.vy = Math.sin(m.angle) * m.speed;
  }

  function useSpecial(t, i) {
    const w = t.weapon;
    t.weapon = null;
    out[i].specials++;
    const dx = Math.cos(t.angle);
    const dy = Math.sin(t.angle);
    events.push({ tick, type: 'use', tank: i, weapon: w });
    if (w === 'laser') fireLaser(t, i);
    else if (w === 'burst') {
      let x = t.x + dx * (C.TANK_R + C.BURST_R + 1);
      let y = t.y + dy * (C.TANK_R + C.BURST_R + 1);
      if (hitsAnyWall(x, y, C.BURST_R, walls)) {
        x = t.x;
        y = t.y;
      }
      projectiles.push({ id: nextId++, kind: 'burst', owner: i, x, y, vx: dx * C.BURST_SPEED, vy: dy * C.BURST_SPEED, age: 0, r: C.BURST_R, life: C.BURST_LIFE, grace: C.SELF_GRACE });
    } else if (w === 'missile') {
      let x = t.x + dx * (C.TANK_R + C.MISSILE_R + 1);
      let y = t.y + dy * (C.TANK_R + C.MISSILE_R + 1);
      if (hitsAnyWall(x, y, C.MISSILE_R, walls)) {
        x = t.x;
        y = t.y;
      }
      const speed = C.MISSILE_SPEED_MIN + fxRand() * (C.MISSILE_SPEED_MAX - C.MISSILE_SPEED_MIN);
      const m = { id: nextId++, kind: 'missile', owner: i, x, y, angle: t.angle, speed, vx: dx * speed, vy: dy * speed, age: 0, r: C.MISSILE_R, life: C.MISSILE_LIFE, grace: C.MISSILE_GRACE };
      m.target = pickMissileTarget(m);
      projectiles.push(m);
    } else if (w === 'shotgun') {
      for (let k = 0; k < C.PELLETS; k++) {
        const a = t.angle - C.PELLET_SPREAD / 2 + (C.PELLET_SPREAD * k) / (C.PELLETS - 1);
        let x = t.x + Math.cos(a) * (C.TANK_R + C.PELLET_R + 1);
        let y = t.y + Math.sin(a) * (C.TANK_R + C.PELLET_R + 1);
        if (hitsAnyWall(x, y, C.PELLET_R, walls)) {
          x = t.x;
          y = t.y;
        }
        projectiles.push({ id: nextId++, kind: 'pellet', owner: i, x, y, vx: Math.cos(a) * C.PELLET_SPEED, vy: Math.sin(a) * C.PELLET_SPEED, age: 0, r: C.PELLET_R, life: C.PELLET_LIFE, grace: C.SELF_GRACE });
      }
    } else if (w === 'mine') {
      const m = { id: nextId++, owner: i, x: t.x, y: t.y, armAt: tick + C.MINE_ARM, expireAt: tick + C.MINE_LIFE };
      mines.push(m);
      events.push({ tick, type: 'mine', id: m.id, owner: i, x: Math.round(m.x), y: Math.round(m.y), armAt: m.armAt, expireAt: m.expireAt });
    } else if (w === 'rocket') {
      const x = t.x + dx * (C.TANK_R + C.ROCKET_R + 1);
      const y = t.y + dy * (C.TANK_R + C.ROCKET_R + 1);
      projectiles.push({ id: nextId++, kind: 'rocket', owner: i, x, y, vx: dx * C.ROCKET_SPEED, vy: dy * C.ROCKET_SPEED, age: 0, r: C.ROCKET_R, life: Infinity, grace: C.ROCKET_GRACE });
    }
  }

  function zoneView() {
    const ring = zoneRing(tick);
    let nextAt = null;
    if (ring < C.ZONE_MAX_RING) nextAt = ring === 0 ? C.ZONE_START : C.ZONE_START + ring * C.ZONE_STEP;
    const nextRing = nextAt === null ? ring : ring + 1;
    return { ring, safe: safeRect(ring), nextRing, nextSafe: safeRect(nextRing), nextAt, ticksToNext: nextAt === null ? null : nextAt - tick };
  }

  function observe(t, i) {
    const board = tanks.map((o) => ({ id: o.id, x: o.x, y: o.y, angle: o.angle, alive: o.alive, weapon: o.weapon, frozen: frozen(o.id) }));
    const enemies = board.filter((o) => o.alive && o.id !== i);
    let nearest = null;
    let best = Infinity;
    for (const e of enemies) {
      const d = Math.hypot(e.x - t.x, e.y - t.y);
      if (d < best) {
        best = d;
        nearest = e;
      }
    }
    const shellLike = projectiles.filter((p) => p.kind === 'shell' || p.kind === 'pellet' || p.kind === 'burst');
    return {
      tick,
      ticksLeft: C.MAX_TICKS - tick,
      self: { id: i, x: t.x, y: t.y, angle: t.angle, cooldown: t.cooldown, shellsLive: projectiles.filter((p) => p.kind === 'shell' && p.owner === i).length, weapon: t.weapon, frozen: frozen(i) },
      tanks: board,
      enemies,
      enemy: nearest ? { ...nearest } : null,
      shells: shellLike.map((p) => ({ kind: p.kind, x: p.x, y: p.y, vx: p.vx, vy: p.vy, owner: p.owner, mine: p.owner === i, age: p.age, ttl: p.life - p.age })),
      missiles: projectiles.filter((p) => p.kind === 'missile').map((p) => ({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, angle: p.angle, speed: p.speed, owner: p.owner, target: p.target, age: p.age, ttl: p.life - p.age })),
      rockets: projectiles.filter((p) => p.kind === 'rocket').map((p) => ({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, owner: p.owner, age: p.age })),
      fragments: projectiles.filter((p) => p.kind === 'fragment').map((p) => ({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, owner: p.owner, age: p.age, ttl: p.life - p.age })),
      // mines are secret: each bot sees only its own
      mines: mines.filter((m) => m.owner === i).map((m) => ({ id: m.id, x: m.x, y: m.y, owner: m.owner, armed: tick >= m.armAt, armsIn: Math.max(0, m.armAt - tick), ttl: m.expireAt - tick })),
      pickups: pickups.map((p) => ({ id: p.id, type: p.type, x: p.x, y: p.y, age: tick - p.born })),
      zone: zoneView(),
    };
  }

  record();
  for (tick = 1; tick <= C.MAX_TICKS; tick++) {
    dead = [];
    // 0. weapon boxes
    if (tick >= nextPickupAt) {
      spawnPickup();
      nextPickupAt = tick + C.PICKUP_GAP_MIN + Math.floor(rand() * (C.PICKUP_GAP_MAX - C.PICKUP_GAP_MIN + 1));
    }

    // 1. ask every living controller for an action (simultaneous moves).
    // Frozen tanks are still asked, so bots can track state, but their action is ignored.
    const actions = tanks.map((t, i) => {
      if (!t.alive) return null;
      let a;
      try {
        a = controllers[i].act(observe(t, i)) || {};
      } catch (err) {
        out[i].errors++;
        if (out[i].errors <= 3) events.push({ tick, type: 'error', tank: i, message: String(err && err.message ? err.message : err).slice(0, 200) });
        a = {};
      }
      if (frozen(i)) return { move: 0, turn: 0, fire: false, special: false };
      return { move: num(a.move), turn: num(a.turn), fire: a.fire === true, special: a.special === true };
    });

    // 2. move tanks
    tanks.forEach((t, i) => {
      if (!t.alive) return;
      const a = actions[i];
      t.angle = wrapAngle(t.angle + a.turn * C.TURN_RATE);
      const sp = a.move >= 0 ? a.move * C.TANK_SPEED : a.move * C.TANK_REVERSE;
      const p = { x: t.x + Math.cos(t.angle) * sp, y: t.y + Math.sin(t.angle) * sp };
      resolveCircle(p, C.TANK_R, walls);
      t.x = p.x;
      t.y = p.y;
      if (t.cooldown > 0) t.cooldown--;
    });
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = tanks[i];
        const b = tanks[j];
        if (!a.alive || !b.alive) continue;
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
          a.x = pa.x;
          a.y = pa.y;
          b.x = pb.x;
          b.y = pb.y;
        }
      }
    }

    // 3. collect weapon boxes (only with empty hands; lowest tank id wins a tie)
    for (const t of tanks) {
      if (!t.alive || t.weapon) continue;
      const k = pickups.findIndex((p) => Math.hypot(p.x - t.x, p.y - t.y) < C.TANK_R + C.PICKUP_R);
      if (k >= 0) {
        t.weapon = pickups[k].type;
        out[t.id].pickups++;
        events.push({ tick, type: 'pickup', id: pickups[k].id, tank: t.id, weapon: t.weapon });
        pickups.splice(k, 1);
      }
    }

    // 4. fire shells and weapons
    tanks.forEach((t, i) => {
      if (!t.alive) return;
      const a = actions[i];
      if (a.fire && t.cooldown === 0 && projectiles.filter((p) => p.kind === 'shell' && p.owner === i).length < C.MAX_SHELLS) {
        const dx = Math.cos(t.angle);
        const dy = Math.sin(t.angle);
        let x = t.x + dx * (C.TANK_R + C.SHELL_R + 1);
        let y = t.y + dy * (C.TANK_R + C.SHELL_R + 1);
        // muzzle pressed against a wall: the shell starts at the hull centre and ricochets
        if (hitsAnyWall(x, y, C.SHELL_R, walls)) {
          x = t.x;
          y = t.y;
        }
        projectiles.push({ id: nextId++, kind: 'shell', owner: i, x, y, vx: dx * C.SHELL_SPEED, vy: dy * C.SHELL_SPEED, age: 0, r: C.SHELL_R, life: C.SHELL_LIFE, grace: C.SELF_GRACE });
        t.cooldown = C.FIRE_COOLDOWN;
        out[i].shots++;
      }
      if (a.special && t.weapon) useSpecial(t, i);
    });

    // 5. move projectiles in two half-steps and check hits
    for (const m of projectiles) if (m.kind === 'missile') steerMissile(m);
    const SUB = 2;
    let spawned = [];
    // a burst shell explodes into fragments flying in random directions at random speeds
    const burst = (p) => {
      p.gone = true;
      events.push({ tick, type: 'burst', owner: p.owner, x: Math.round(p.x), y: Math.round(p.y) });
      for (let k = 0; k < C.FRAGMENTS; k++) {
        const a = fxRand() * 2 * Math.PI;
        const v = C.FRAG_SPEED_MIN + fxRand() * (C.FRAG_SPEED_MAX - C.FRAG_SPEED_MIN);
        spawned.push({ id: nextId++, kind: 'fragment', owner: p.owner, x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, r: C.FRAG_R, life: C.FRAG_LIFE, grace: 0 });
      }
    };
    for (let step = 0; step < SUB; step++) {
      for (const p of projectiles) {
        if (p.gone) continue;
        if (p.kind === 'rocket' || p.kind === 'fragment') {
          p.x += p.vx / SUB;
          p.y += p.vy / SUB;
          if (p.x < -20 || p.y < -20 || p.x > WIDTH + 20 || p.y > HEIGHT + 20) p.gone = true;
        } else if (p.kind === 'missile') {
          p.x += p.vx / SUB;
          p.y += p.vy / SUB;
          if (hitsAnyWall(p.x, p.y, p.r, walls)) {
            p.gone = true;
            events.push({ tick, type: 'crash', owner: p.owner, x: Math.round(p.x), y: Math.round(p.y) });
            continue;
          }
        } else {
          p.x += p.vx / SUB;
          if (hitsAnyWall(p.x, p.y, p.r, walls)) {
            p.x -= p.vx / SUB;
            p.vx = -p.vx;
          }
          p.y += p.vy / SUB;
          if (hitsAnyWall(p.x, p.y, p.r, walls)) {
            p.y -= p.vy / SUB;
            p.vy = -p.vy;
          }
        }
        if (p.gone) continue;
        for (const t of tanks) {
          if (!t.alive || dead.includes(t.id)) continue;
          if (t.id === p.owner && p.age < p.grace) continue;
          const r = C.TANK_R + p.r;
          const dx = p.x - t.x;
          const dy = p.y - t.y;
          if (dx * dx + dy * dy < r * r) {
            p.gone = true;
            kill(t.id, p.owner, p.kind);
            if (p.kind === 'burst') burst(p);
            break;
          }
        }
      }
      if (spawned.length) {
        projectiles.push(...spawned);
        spawned = [];
      }
    }
    for (const p of projectiles) p.age++;
    for (const p of projectiles) if (p.kind === 'burst' && !p.gone && p.age >= p.life) burst(p);
    projectiles.push(...spawned);
    spawned = [];
    projectiles = projectiles.filter((p) => !p.gone && p.age < p.life);

    // 6. mines
    for (const m of mines) {
      if (tick >= m.expireAt) {
        m.gone = true;
        continue;
      }
      if (tick < m.armAt) continue;
      if (!tanks.some((t) => t.alive && !dead.includes(t.id) && Math.hypot(t.x - m.x, t.y - m.y) < C.MINE_TRIGGER)) continue;
      m.gone = true;
      events.push({ tick, type: 'boom', id: m.id, x: Math.round(m.x), y: Math.round(m.y) });
      for (const t of tanks) if (t.alive && Math.hypot(t.x - m.x, t.y - m.y) < C.MINE_BLAST) kill(t.id, m.owner, 'mine');
    }
    mines = mines.filter((m) => !m.gone);

    // 7. the zone destroys tanks whose centre is in a closed cell
    const ring = zoneRing(tick);
    if (ring > 0) {
      for (const t of tanks) {
        if (!t.alive) continue;
        const [r, c] = cellOf(t.x, t.y);
        if (cellDepth(r, c) < ring) kill(t.id, null, 'zone');
      }
    }

    // 8. apply deaths
    if (dead.length) {
      const remaining = tanks.filter((t) => t.alive && !dead.includes(t.id)).length;
      for (const id of dead) {
        tanks[id].alive = false;
        tanks[id].weapon = null;
        out[id].diedAt = tick;
        out[id].place = remaining + 1; // everyone dying this tick shares this place
      }
    }

    if (tick % recordEvery === 0 || dead.length) record();
    const left = living();
    if (left.length <= 1) {
      reason = left.length === 1 ? 'last tank standing' : 'no survivors';
      break;
    }
  }
  // survivors at the time limit: ranked by kills
  const survivors = tanks.filter((t) => t.alive);
  for (const t of survivors) out[t.id].place = 1 + survivors.filter((o) => out[o.id].kills > out[t.id].kills).length;
  return { ticks: Math.min(tick, C.MAX_TICKS), reason, frames, events, tanks: out };
}
