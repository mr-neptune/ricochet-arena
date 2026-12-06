# Ricochet Arena bot API

Ricochet Arena is a top-down free-for-all between 9 tanks in a random maze.
Every shell ricochets off walls. A tank dies the moment any projectile touches
it, including its own. Weapon boxes appear around the maze during the round;
each holds one single-use special weapon. From the 2-minute mark a deadly zone
closes in from the edges of the maze. The last tank alive wins the round.
After 5 minutes the round ends and the survivors are ranked by kills.

Almost everything is public: every tank's position, heading and held weapon,
every projectile and every weapon box are on the board that all bots see each
tick. The one secret is mines: each bot sees only the mines it dropped.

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
| `SELF_GRACE` | 6 | a new shell, pellet or burst shell cannot hit its owner for its first 6 ticks; after that it can |
| `MAX_TICKS` | 18000 | round length (5 min); survivors at the end are ranked by kills |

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
   Rockets and burst fragments ignore walls. GPS
   missiles explode when they touch a wall.
7. A projectile whose centre comes within `TANK_R + its radius` of a living
   tank destroys it and disappears. The owner is credited with the kill
   (unless it hit its owner). A burst shell that hits a tank, or reaches the
   end of its life, explodes into fragments (see below). Then armed mines go
   off, and mines past their lifetime disappear.
8. The zone destroys every tank whose centre is in a closed cell (see below).
9. Destroyed tanks are removed; their projectiles and mines stay live. The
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

Each box holds one of six weapons, chosen uniformly at random. The type and
position are visible to every bot from the tick the box appears. Boxes never
appear in a cell that is closed now or will close within the next
`ZONE_STEP` ticks.

## Shrinking zone

| Constant | Value | Meaning |
| --- | --- | --- |
| `ZONE_START` | 7200 | tick the first ring closes (2 min) |
| `ZONE_STEP` | 1800 | ticks between rings (30 s) |
| `ZONE_MAX_RING` | 4 | the zone stops after 4 rings |

A cell's depth is its distance in cells from the nearest edge of the maze:
`min(row, col, ROWS - 1 - row, COLS - 1 - col)`, so the outer ring has depth
0. The number of closed rings is 0 before `ZONE_START`, then
`min(ZONE_MAX_RING, 1 + floor((tick - ZONE_START) / ZONE_STEP))`: ring 1 at
2:00, 2 at 2:30, 3 at 3:00 and 4 at 3:30. A cell is closed when its depth is
less than the number of closed rings. With 4 rings closed, only the centre
7 × 2 cells (x 256..704, y 256..384) are safe. At the end of every tick
(after projectiles and mines), any tank whose centre is in a closed cell is
destroyed; no one is credited with the kill. Walls do not change, and
projectiles, mines and boxes in closed cells keep working.

`obs.zone` describes the current and next safe area, as rectangles in pixels:

```js
zone: {
  ring: 0,                                  // rings closed now
  safe: { x0: 0, y0: 0, x1: 960, y1: 640 },  // the safe area now
  nextRing: 1,                              // rings closed after the next step
  nextSafe: { x0: 64, y0: 64, x1: 896, y1: 576 },
  nextAt: 7200,                             // tick of the next step, null when the zone has stopped
  ticksToNext: 7199,                        // null when the zone has stopped
}
```

## Weapons

All six are single use. Use one with `special: true`.

**`laser`**: an instant beam from your muzzle along your heading. It mirrors
off walls exactly like a shell, up to `LASER_BOUNCES` = 3 bounces or
`LASER_RANGE` = 480 px of beam (7.5 cells), whichever comes first, and destroys
the first tank it touches (centre within `TANK_R` of the beam). It cannot hit
you before its first bounce, but it can after.

**`missile`** (GPS missile): launched along your heading. It locks on to the
living enemy nearest to it by maze path, but only if that enemy is at most
`MISSILE_SEEK` = 6 maze steps (cells) away. **If no enemy is that close, it
locks on to you, its owner.** It keeps an enemy target while that target
lives; while it is chasing you or its target has died, it looks again every
tick and switches to any enemy within `MISSILE_SEEK` steps. It steers toward the centre of the next maze cell on the
shortest path to that target, or straight at the target once in the same
cell, turning at most `MISSILE_TURN` = 0.12 rad per tick. Each missile flies
at its own speed, drawn at random when it is launched between
`MISSILE_SPEED_MIN` = 2.08 and `MISSILE_SPEED_MAX` = 2.4 px per tick (1.3 to
1.5 times `TANK_SPEED`); `obs.missiles` shows it as `speed`. It explodes harmlessly if it touches a wall, and fizzles after
`MISSILE_LIFE` = 480 ticks (8 s). It kills any tank it touches (radius
`MISSILE_R` = 4), including you after `MISSILE_GRACE` = 45 ticks.
**While your missile is in flight you are frozen: you cannot move, turn, fire
or use anything** until it hits something, crashes or fizzles.

**`shotgun`**: fires `PELLETS` = 7 pellets in a fan `PELLET_SPREAD` = 0.6 rad
wide centred on your heading, at `PELLET_SPEED` = 4.5 px per tick. Pellets
bounce like shells, have radius `PELLET_R` = 1.5 and last `PELLET_LIFE` = 540
ticks, as long as a shell. They do not count toward `MAX_SHELLS`.

**`mine`**: dropped at your tank's centre. It arms after `MINE_ARM` = 90 ticks.
When any tank's centre comes within `MINE_TRIGGER` = 17 px of an armed mine,
it explodes and destroys every tank whose centre is within `MINE_BLAST` = 30
px, including you: driving onto your own armed mine kills you. A mine that has not exploded disappears `MINE_LIFE` = 1500
ticks (25 s) after it was dropped. **Mines are secret: `obs.mines` lists only
your own mines.** Other bots cannot see them; they only see that you used a
mine (your `weapon` goes from `'mine'` to `null`).

**`rocket`**: flies straight along your heading at `ROCKET_SPEED` = 5 px per
tick, **through walls**, until it leaves the arena. Radius `ROCKET_R` = 3. It
cannot hit you for its first `ROCKET_GRACE` = 8 ticks.

**`burst`** (burst shell): a big shell fired along your heading at
`BURST_SPEED` = 2.8 px per tick, radius `BURST_R` = 5. It bounces like a shell
and does not count toward `MAX_SHELLS`. When it touches a tank it destroys
that tank and explodes; if it touches nothing it explodes after
`BURST_LIFE` = 300 ticks (5 s). The explosion throws `FRAGMENTS` = 14
fragments from that point, each in a uniformly random direction at a random
speed between `FRAG_SPEED_MIN` = 2 and `FRAG_SPEED_MAX` = 6 px per tick. The
randomness comes from the game, not your bot. Fragments fly straight
**through walls**, have radius `FRAG_R` = 1.5, last `FRAG_LIFE` = 40 ticks, and
destroy any tank they touch, including you, from the moment they appear. In
flight the shell is in `obs.shells` with `kind: 'burst'`; fragments are in
`obs.fragments`.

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
  weapons: ['laser', 'missile', 'shotgun', 'mine', 'rocket', 'burst'],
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
  self:    { id, x, y, angle, cooldown, shellsLive, weapon: null | 'laser' | ..., frozen: false },  // shellsLive counts plain shells only
  tanks:   [{ id, x, y, angle, alive, weapon, frozen }, ...],  // all 9 tanks, by id, dead ones too
  enemies: [{ id, x, y, angle, alive, weapon, frozen }, ...],  // every other living tank
  enemy:   { ... } | null,                                     // convenience: the nearest living enemy
  shells: [   // bouncing projectiles from every tank
    { kind: 'shell' | 'pellet' | 'burst', x, y, vx, vy, owner, mine: false, age, ttl },
  ],
  missiles:  [{ x, y, vx, vy, angle, speed, owner, target, age, ttl }],  // target = tank id it is chasing (may be its owner)
  rockets:   [{ x, y, vx, vy, owner, age }],
  fragments: [{ x, y, vx, vy, owner, age, ttl }],
  mines:     [{ id, x, y, owner, armed, armsIn, ttl }],  // your own mines only
  pickups:   [{ id, type, x, y, age }],
  zone:      { ring, safe, nextRing, nextSafe, nextAt, ticksToNext },  // see "Shrinking zone"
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
first one destroyed earns 0. Tanks destroyed on the same tick share a place.
If several tanks survive to `MAX_TICKS`, they take the top places ranked by
kills: the survivor with the most kills is first, survivors with equal kills
share a place, and every survivor still places above every destroyed tank.
For example, with 3 survivors holding 2, 0 and 0 kills, they earn 8, 7 and 7
points. Weapons are optional: you can play cautiously or
aggressively, hoard boxes or deny them, as long as you survive.
