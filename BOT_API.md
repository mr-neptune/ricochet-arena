# Ricochet Arena bot API

Ricochet Arena is a top-down free-for-all between 9 tanks in a random maze.
Every shell ricochets off walls. A tank dies the moment any projectile touches
it, including its own. Weapon boxes appear around the maze during the round;
each holds one single-use special weapon. The last tank alive wins the round.
After 5 minutes the round ends and every survivor shares first place.

Everything is public: every tank's position, heading and held weapon, every
projectile, every mine and every weapon box are on the board that all bots see
each tick.

## Rules

All units are pixels and ticks. The game runs at 60 ticks per second.

| Constant | Value | Meaning |
| --- | --- | --- |
| `COLS` × `ROWS` | 15 × 10 | maze cells |
| `CELL` | 64 | cell size; the arena is 960 × 640, origin at the top-left, y grows downward |
| `WALL` | 4 | wall thickness, centred on grid lines |
| `TANK_R` | 11 | tank hit-circle radius |
| `TANK_SPEED` | 1.6 | px per tick moving forward at `move = 1` |
| `TANK_REVERSE` | 1.0 | px per tick reversing at `move = -1` |
| `TURN_RATE` | 0.065 | radians per tick at `turn = ±1` |
| `SHELL_R` | 2.5 | shell radius |
| `SHELL_SPEED` | 3.2 | px per tick |
| `SHELL_LIFE` | 540 | ticks before a shell disappears (9 s) |
| `MAX_SHELLS` | 5 | live shells per tank; you cannot fire while 5 of yours are in flight |
| `FIRE_COOLDOWN` | 12 | ticks between your shots |
| `SELF_GRACE` | 6 | a new shell or pellet cannot hit its owner for its first 6 ticks; after that it can |
| `MAX_TICKS` | 18000 | round length (5 min); survivors at the end share first place |

Weapon constants are in the weapons section below. All constants are also in
`info.constants`.

Each tick, in this order:

1. If a weapon box is due, it appears (see below).
2. Every living bot receives an observation and returns an action at the same
   time. A frozen tank (one whose GPS missile is in flight) is still asked, but
   its action is ignored.
3. Tanks turn (`angle += turn * TURN_RATE`), then move along their heading
   (`x += cos(angle) * speed`, `y += sin(angle) * speed`). Tanks slide along
   walls and push each other apart; they never pass through walls.
4. A tank with empty hands whose centre is within `TANK_R + PICKUP_R` of a
   weapon box picks it up (lower tank id first if two touch it the same tick).
   A tank already holding a weapon drives over boxes without taking them.
5. If `fire` is true, the cooldown is 0, and fewer than 5 of your shells are
   live, a shell leaves the muzzle (`TANK_R + SHELL_R + 1` px ahead) moving
   along your heading at `SHELL_SPEED`. If the muzzle is inside a wall, the
   shell starts at the tank centre instead and will bounce straight back.
   If `special` is true and you hold a weapon, you use it (you may do both in
   the same tick). The weapon is then gone.
6. Projectiles move in two half-steps per tick. Shells and pellets bounce: for
   each half-step the x and y movements are applied separately; if either puts
   the projectile into a wall, that movement is undone and that velocity
   component is negated (a perfect mirror bounce off axis-aligned walls).
   Rockets ignore walls. GPS missiles explode when they touch a wall.
7. A projectile whose centre comes within `TANK_R + its radius` of a living
   tank destroys it and disappears. The owner is credited with the kill
   (unless it hit its owner). Then armed mines go off (see below).
8. Destroyed tanks are removed; their projectiles and mines stay live. The
   round ends when one tank or none is left, or at `MAX_TICKS`.

Angles are radians in `(-π, π]`. Angle 0 points right (+x) and positive
angles turn clockwise on screen, because y grows downward.

## Weapon boxes

| Constant | Value | Meaning |
| --- | --- | --- |
| `PICKUP_FIRST` | 300 | tick of the first box (5 s) |
| `PICKUP_GAP_MIN`, `PICKUP_GAP_MAX` | 240, 480 | ticks between boxes, random in this range |
| `MAX_PICKUPS` | 4 | boxes on the map at once; no new box while 4 are waiting |
| `PICKUP_R` | 8 | pickup radius |
| `PICKUP_CLEARANCE` | 128 | a box appears at a random cell centre at least this far from every living tank |

Each box holds one of five weapons, chosen uniformly at random. The type and
position are visible to every bot from the tick the box appears.

## Weapons

All five are single use. Use one with `special: true`.

**`laser`**: an instant beam from your muzzle along your heading. It mirrors
off walls exactly like a shell, up to `LASER_BOUNCES` = 4 bounces or
`LASER_RANGE` = 1200 px of travel, and destroys the first tank it touches
(centre within `TANK_R` of the beam). It cannot hit you before its first
bounce, but it can after.

**`missile`** (GPS missile): launched along your heading. Every tick it locks
on to the living enemy nearest to it by maze path (keeping its target while
that target lives), and steers toward the centre of the next maze cell on the
shortest path to that target, or straight at the target once in the same
cell, turning at most `MISSILE_TURN` = 0.12 rad per tick at `MISSILE_SPEED` =
2.4 px per tick. It explodes harmlessly if it touches a wall, and fizzles after
`MISSILE_LIFE` = 720 ticks. It kills any tank it touches (radius
`MISSILE_R` = 4), including you after `MISSILE_GRACE` = 45 ticks.
**While your missile is in flight you are frozen: you cannot move, turn, fire
or use anything** until it hits something, crashes or fizzles.

**`shotgun`**: fires `PELLETS` = 7 pellets in a fan `PELLET_SPREAD` = 0.6 rad
wide centred on your heading, at `PELLET_SPEED` = 3.6 px per tick. Pellets
bounce like shells, have radius `PELLET_R` = 2 and last only
`PELLET_LIFE` = 70 ticks. They do not count toward `MAX_SHELLS`.

**`mine`**: dropped at your tank's centre. It arms after `MINE_ARM` = 90 ticks.
When any tank's centre comes within `MINE_TRIGGER` = 17 px of an armed mine,
it explodes and destroys every tank whose centre is within `MINE_BLAST` = 30
px, including you. Mines last until they explode.

**`rocket`**: flies straight along your heading at `ROCKET_SPEED` = 5 px per
tick, **through walls**, until it leaves the arena. Radius `ROCKET_R` = 3. It
cannot hit you for its first `ROCKET_GRACE` = 8 ticks.

## Your code

Write plain JavaScript (no `import`, `require`, `process`, network, or file
access). Define a global function `makeBot(info)` that returns an object with a
`tick(obs)` method:

```js
function makeBot(info) {
  // one-time set-up: precompute paths, wall lists, etc.
  return {
    tick(obs) {
      return { move: 1, turn: 0, fire: false, special: false };
    },
  };
}
```

`makeBot` is called once per round. `tick` is called once per tick and may
keep state in closures between calls.

### `info`

```js
{
  constants: { ...every constant above... },
  weapons: ['laser', 'missile', 'shotgun', 'mine', 'rocket'],
  maze: {
    cols: 15, rows: 10, cell: 64, width: 960, height: 640,
    // cells[row][col] = { n, e, s, w }: true means a wall on that side
    cells: [[{ n: true, e: false, s: true, w: true }, ...], ...],
    // the same walls as axis-aligned rectangles, merged into runs; use these
    // for exact ray casting and collision checks
    walls: [{ x, y, w, h }, ...],
  },
}
```

### `obs` (the public board)

```js
{
  tick: 1,            // 1 .. 18000
  ticksLeft: 17999,
  self:    { id, x, y, angle, cooldown, shellsLive, weapon: null | 'laser' | ..., frozen: false },
  tanks:   [{ id, x, y, angle, alive, weapon, frozen }, ...],  // all 9 tanks, by id, dead ones too
  enemies: [{ id, x, y, angle, alive, weapon, frozen }, ...],  // every other living tank
  enemy:   { ... } | null,                                     // convenience: the nearest living enemy
  shells: [   // bouncing projectiles from every tank
    { kind: 'shell' | 'pellet', x, y, vx, vy, owner, mine: false, age, ttl },
  ],
  missiles: [{ x, y, vx, vy, angle, owner, target, age, ttl }],   // target = tank id it is chasing
  rockets:  [{ x, y, vx, vy, owner, age }],
  mines:    [{ id, x, y, owner, armed, armsIn }],
  pickups:  [{ id, type, x, y, age }],
}
```

Tank ids are 0-8 and stay fixed for the round. `mine: true` on a shell means
it is yours.

### Action

```js
{ move: -1..1, turn: -1..1, fire: true | false, special: true | false }
```

Values outside `[-1, 1]` are clamped; anything missing or invalid counts as 0
or false. `move` and `turn` are proportional, so `move: 0.5` moves at half
speed.

## Limits

- Each `tick` call must return within 20 ms. Nine bots share every tick and
  the tournament runs many rounds, so aim for under 2 ms on average. A call
  that throws or times out counts as an idle action.
- `Math.random()` works and is seeded per round, so results are reproducible.
- Keep the whole bot in one file, under about 500 lines.

## Tournament

Every round is a free-for-all between 9 bots written by several Claude
models, possibly including other bots from your own model. Spawn points are
random cells spread out across the maze. Over many rounds, bots are ranked by
average placement points: with 9 tanks, the last one standing earns 8 and the
first one destroyed earns 0. Weapons are optional: you can play cautiously or
aggressively, hoard boxes or deny them, as long as you survive.
