# Ricochet Arena bot API

Ricochet Arena is a top-down free-for-all between 9 tanks in a random maze.
Every shell ricochets off walls. A tank dies the moment any shell touches it,
including its own. The last tank alive wins the round. After 90 seconds the
round ends and every survivor shares first place.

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
| `SELF_GRACE` | 6 | a new shell cannot hit its owner for its first 6 ticks; after that it can |
| `MAX_TICKS` | 5400 | round length (90 s); survivors at the end share first place |

Each tick:

1. Every living bot receives an observation and returns an action at the same time.
2. Tanks turn (`angle += turn * TURN_RATE`), then move along their heading
   (`x += cos(angle) * speed`, `y += sin(angle) * speed`). Tanks slide along
   walls and push each other apart; they never pass through walls.
3. If `fire` is true, the cooldown is 0, and fewer than 5 of your shells are
   live, a shell leaves the muzzle (`TANK_R + SHELL_R + 1` px ahead) moving
   along your heading at `SHELL_SPEED`. If the muzzle is inside a wall, the
   shell starts at the tank centre instead and will bounce straight back.
4. Shells move in two half-steps per tick. For each half-step the x and y
   movements are applied separately; if either puts the shell into a wall,
   that movement is undone and that velocity component is negated (a perfect
   mirror bounce off axis-aligned walls).
5. A shell whose centre comes within `TANK_R + SHELL_R` of a living tank
   destroys it and disappears. The shell's owner is credited with the kill
   (unless it hit its owner). Destroyed tanks are removed from the arena; their
   shells already in flight keep bouncing until they expire.
6. The round ends when one tank or none is left, or at `MAX_TICKS`.

Angles are radians in `(-π, π]`. Angle 0 points right (+x) and positive
angles turn clockwise on screen, because y grows downward.

## Your code

Write plain JavaScript (no `import`, `require`, `process`, network, or file
access). Define a global function `makeBot(info)` that returns an object with a
`tick(obs)` method:

```js
function makeBot(info) {
  // one-time set-up: precompute paths, wall lists, etc.
  return {
    tick(obs) {
      return { move: 1, turn: 0, fire: false };
    },
  };
}
```

`makeBot` is called once per round. `tick` is called once per tick and may
keep state in closures between calls.

### `info`

```js
{
  constants: { COLS, ROWS, CELL, WALL, TANK_R, TANK_SPEED, TANK_REVERSE, TURN_RATE,
               SHELL_R, SHELL_SPEED, SHELL_LIFE, MAX_SHELLS, FIRE_COOLDOWN,
               SELF_GRACE, MAX_TICKS, TICKS_PER_SECOND },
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

### `obs`

```js
{
  tick: 1,            // 1 .. 5400
  ticksLeft: 5399,
  self:    { id, x, y, angle, cooldown, shellsLive },
  enemies: [{ id, x, y, angle }, ...],  // every other living tank (up to 8)
  enemy:   { id, x, y, angle } | null,  // convenience: the nearest living enemy
  shells: [           // every shell in the arena, from every tank
    { x, y, vx, vy, owner: 3, mine: false, age: 10, ttl: 530 },
  ],
}
```

Full information: you always see every tank and every shell, through walls.
Tank ids are 0-8 and stay fixed for the round.

### Action

```js
{ move: -1..1, turn: -1..1, fire: true | false }
```

Values outside `[-1, 1]` are clamped; anything missing or invalid counts as 0
or false. `move` and `turn` are proportional, so `move: 0.5` moves at half
speed.

## Limits

- Each `tick` call must return within 20 ms. Nine bots share every tick and
  the tournament runs many rounds, so aim for under 2 ms on average. A call
  that throws or times out counts as an idle action
  (`{ move: 0, turn: 0, fire: false }`).
- `Math.random()` works and is seeded per round, so results are reproducible.
- Keep the whole bot in one file, under about 400 lines.

## Tournament

Every round is a free-for-all between all 9 bots: 3 from each of several
Claude models, possibly including other bots from your own model. Spawn
points are random cells spread out across the maze. Over many rounds, bots
are ranked by average placement points (last standing earns the most) and
kills.
