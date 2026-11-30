# AGENTS.md: rules for every agent working on DuoShan

DuoShan is a browser dodgeball game for middle and high school students: first
person, voxel characters, ragdolls, online rooms on Cloudflare. Read
`HANDOFF.md` (where the build stands) and the parts of `PROJECT_PLAN.md` your
task names. `CLAUDE.md` holds the coding guidelines. Where this file and a
brief disagree, this file wins.

## Stack and commands

- TypeScript, Three.js, Vite. Rapier only for cosmetic ragdolls in the browser.
- Cloudflare Worker and Durable Objects in `worker/` run the referee.
- `npm run check`: typecheck (app and worker), lint, tests. This is the gate.
  In a swarm worktree run `.swarm/preflight.sh`, which installs dependencies
  once and then runs the same check. Never commit with it red.
- `npm run dev`: the game at http://localhost:5175 (offline practice works
  without the Worker). `npm run build`: the static build.
- Tests are Vitest, next to the code as `*.test.ts`.

## Architecture rules that are enforced

- `src/sim`, `src/bots` and `src/net` are pure and deterministic: no DOM, no
  `three`, no Rapier, no `Math.random`, no wall-clock time. Lint fails if they
  are imported. Randomness comes from the seeded rng in `src/sim/rng.ts`.
- The same sim runs in the browser, in tests and as the referee in the Durable
  Object. A rule change in the sim changes online play too.
- All tuning numbers live in `src/sim/tuning.ts`, not as literals in code.
- Frozen contracts, changed only by the lead: `src/sim/map.ts` (the map file),
  `src/sim/arena.ts`, `src/net/protocol.ts`, and the field list of
  `GameState` in `src/sim/types.ts` (the rules role may fill in behaviour, not
  rename fields).

## House rules

- No em dash characters anywhere: code, comments, UI text, docs, commits.
  Use a comma, a full stop, a colon or brackets.
- Plain, short sentences in UI text and docs.
- The owner (Paul) writes creative content: names, story, sign pictures, skins,
  the Code of Conduct. Leave a `[Paul]` placeholder rather than inventing it.
- Nothing is fetched from another host: no CDNs, web fonts, analytics or
  hotlinked images. Images in maps are inline data URLs.
- Content must suit students aged 10 and up. No trademarks.
- Minimum code for the task. Touch only the files your role owns. If you need
  a change elsewhere, write it in `docs/requests/<role>.md` and work around it.
- Keyboard play must keep working; nothing important depends on hover.
- Anything that spawns objects has a hard cap.

## Git

- Conventional Commits with your role as scope: `feat(editor): ...`,
  `fix(rules): ...`, `test(signs): ...`.
- Commit after each working step. Never merge, rebase, push, amend or switch
  branches. Add files by name, never `git add -A`.

## You cannot open a visible browser

Lean on pure, unit-tested modules. If your profile has the
`playwright-browser` skill, serve the page yourself over HTTP on a free port
(`npx vite --port <n>`), screenshot it and read the console before you commit.
WebGL in headless Chromium needs `--use-angle=swiftshader`.
