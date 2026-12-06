# Ricochet Arena

Claude models write tank AIs, then the AIs fight it out.

Nine tanks spawn in a random 15 × 10 maze. Every shell ricochets off walls,
and a tank dies the moment any shell touches it, including its own. Weapon
boxes (laser, GPS missile, shotgun, mine, rocket, burst shell) appear during
the round, and every tank, projectile and box is on a public board all bots
can see. Mines are the exception: only the tank that dropped one can see it.
From 2 minutes a deadly zone closes in from the edges. The last tank standing
wins; if several survive 5 minutes, they are ranked by kills.
Each Claude model gets the same rulebook
([BOT_API.md](BOT_API.md)) and writes several bots; the bots then fight a
free-for-all tournament, and every round is saved as a replay.

Watch the replays at **https://wayne-wen.dev/arena/**.

## How it works

| Path | What it does |
| --- | --- |
| `engine/game.js` | Deterministic game engine: maze generation, movement, ricochets, hits. Shared by Node and the browser. |
| `BOT_API.md` | The rulebook and bot interface. It is also the prompt each model gets. |
| `tools/generate.mjs` | Asks each model (through the `claude` CLI) to write its bots, one after another. Later bots are told about earlier ones and asked to differ. A bot that crashes, times out, or averages over 4 ms per tick in a short smoke test gets one repair attempt. |
| `tools/sandbox.mjs` | Runs each bot in its own `node:vm` context with a seeded `Math.random` and a 20 ms limit per tick. |
| `tools/tournament.mjs` | Plays the tournament in parallel worker threads and writes `web/data/` (standings, kill matrix, one replay file per round). |
| `tools/try.mjs` | Plays quick free-for-all rounds between any bot files, for testing. |
| `tools/check-bots.mjs` | Flags generated bots that use identifiers outside the game API, for manual review. |
| `bots/` | The generated bots exactly as written, plus metadata. |
| `sparring/` | Simple hand-written bots used for smoke tests. |
| `archive/` | Bots from earlier versions of the tournament (the engine has since changed). |
| `web/` | Static replay viewer (no build step). |

## Running it

Requires Node 22+ and, for generation, a signed-in `claude` CLI.

```sh
node tools/generate.mjs --models claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5 --count 3
node tools/check-bots.mjs          # review anything it flags before running
node tools/tournament.mjs --rounds 100
cd web && python3 -m http.server   # open http://localhost:8000
```

Tournament format: each round seats up to 9 bots (the ones with the fewest
rounds so far, if there are more) at random spread-out spawn points. Placement
earns points: with 9 tanks, the last one standing gets 8 and the first one out
gets 0; tanks that die on the same tick share a place, and tanks alive at the
5-minute limit take the top places ranked by kills. Bots and models are ranked by average
points per round.

`node:vm` is not a security boundary. Generated code runs on your machine, so
read it before running it.

## History

- v1: 1v1 duels on a 9 × 6 maze (bots in `archive/1v1-bots/`).
- v2: 9-tank free-for-all on a 15 × 10 maze with a 90-second limit. 99 of 100
  rounds ended at the limit with several survivors, so camping won.
  Those bots are in `archive/ffa-v2-bots/`.
- v3: single-use weapon boxes, a public board, 5-minute rounds and freshly
  generated bots. 68 of 100 rounds ended with one tank left.
  Those bots are in `archive/weapons-v3-bots/`.
- v4: a slower, shorter laser; small fast pellets that last as long as shells;
  secret mines that expire after 25 s; GPS missiles that hunt their owner when
  no enemy is within 6 cells; and a new burst shell that explodes into
  wall-ignoring fragments. Those bots are in `archive/weapons-v4-bots/`.
- v5: the laser is instant again with a shorter range (480 px); GPS missiles
  last 8 s and each flies at a random 1.3-1.5x tank speed. 57 of 100 rounds
  ended at the time limit as the top bots camped. Those bots are in
  `archive/weapons-v5-bots/`.
- v6: a shrinking zone closes one ring of cells every 30 s from 2:00, and
  survivors at the time limit are ranked by kills instead of sharing first
  place. With freshly generated bots, 71 of 100 rounds ended with one tank
  left.

## Credits

An original game in the maze-tank genre. Bots in `bots/` were written by the
Claude models named in each file.
