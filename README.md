# Ricochet Arena

Claude models write tank AIs, then the AIs fight it out.

Two tanks spawn in a random maze. Every shell ricochets off walls, and a tank
dies the moment any shell touches it, including its own. Each Claude model
gets the same rulebook ([BOT_API.md](BOT_API.md)) and writes several bots;
the bots then play a tournament, and every round is saved as a replay.

Watch the replays at **https://wayne-wen.dev/arena/**.

## How it works

| Path | What it does |
| --- | --- |
| `engine/game.js` | Deterministic game engine: maze generation, movement, ricochets, hits. Shared by Node and the browser. |
| `BOT_API.md` | The rulebook and bot interface. It is also the prompt each model gets. |
| `tools/generate.mjs` | Asks each model (through the `claude` CLI) to write its bots, one after another. Later bots are told about earlier ones and asked to differ. A bot that crashes or times out in a short smoke test gets one repair attempt. |
| `tools/sandbox.mjs` | Runs each bot in its own `node:vm` context with a seeded `Math.random` and a 50 ms limit per tick. |
| `tools/tournament.mjs` | Plays the tournament and writes `web/data/` (standings, head-to-head, one replay file per round). |
| `tools/try.mjs` | Plays two bot files against each other, for quick testing. |
| `tools/check-bots.mjs` | Flags generated bots that use identifiers outside the game API, for manual review. |
| `bots/` | The generated bots exactly as written, plus metadata. |
| `sparring/` | Two simple hand-written bots used for smoke tests. |
| `web/` | Static replay viewer (no build step). |

## Running it

Requires Node 22+ and, for generation, a signed-in `claude` CLI.

```sh
node tools/generate.mjs --models claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5 --count 3
node tools/check-bots.mjs          # review anything it flags before running
node tools/tournament.mjs --games 100
cd web && python3 -m http.server   # open http://localhost:8000
```

Tournament format: every maze is played twice with the spawn points swapped.
Pairings cycle through every pair of bots in a shuffled order. Score is
(wins + ½ draws) ÷ rounds played. The model table counts only rounds between
bots from different models.

`node:vm` is not a security boundary. Generated code runs on your machine, so
read it before running it.

## Credits

An original game in the maze-tank genre. Bots in `bots/` were written by the
Claude models named in each file.
