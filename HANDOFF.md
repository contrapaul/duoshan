# DuoShan: Session Handoff

*Status as of 2026-10-21 (Phase 0 and 1 complete; Phase 2 next). Read this first, then `PROJECT_PLAN.md` (the source of truth for design and architecture) and `CLAUDE.md` (coding guidelines).*

## 2026-12-16 (night): the new modes and builder maps play online

- **Asked:** make Ultimate and Capture the Flag playable online.
- **How:** Create Room sends the open map and the picked mode. `roomSetup` (`src/net/protocol.ts`) checks them, the `GameRoom` object stores them in its own storage (no change to the directory's tables), and `welcome` hands `mode` and `arena` to everyone who joins.
- **Snapshot format changed:** flags, last stand, and player score in two bytes (it stopped at 255, in Classic too). Deploy page and Worker together, and reload open tabs.
- **Chosen here:** signs and pictures do not go online (size, and strangers' pictures). Requests over 200,000 characters are refused.
- **Also:** PLAY AGAIN now shows after an online match and joins the next one, which the referee was already starting.
- **Checked:** 245 tests. Local Worker: room-check, and net-check in `classic`, `ffa` and `ctf` (its player took the flag and scored; p90 fix under 1 cm). Two browsers made and joined a room in both modes. A 400-box map costs about 0.1 ms per tick on a Mac.
- **Not checked:** two people on two machines; a full online match to its real end (the end message was injected); the live site.
- **Open:** taking over a bot's place in Ultimate also takes its score. Joining during the last stand can mean waiting for the next match. Stored maps are never deleted.

## 2026-12-16 (later): Ultimate (free-for-all) and Capture the Flag

- **Asked:** rules for two modes on open arenas, offline practice first. Classic must play exactly as before.
- **Decided by the owner:** Ultimate is 8:00 of brawl with 6 s respawns, then a 2:00 last stand (+500 to the last one standing). In Capture the Flag the carrier's hands are full, a touch or 15 s returns a dropped flag, and it is first to 3 with your own flag home. Full rules: `PROJECT_PLAN.md` §5.3 and §5.6.
- **Who is an opponent:** `hostile()` and `harmless()` in `src/sim/game.ts`. In Ultimate `Player.team` means nothing, so new code must ask these, never compare teams.
- **Mode:** `createGame({ mode })`, default `classic`. `modesFor(arena)` says what a map can play. Numbers are in `FFA`, `CTF`, `RULES` and `SCORE` in `src/sim/tuning.ts`.
- **Picking a mode:** Play in the builder now opens the menu for an open map. A court still starts at once.
- **Bots:** every second player on a team goes for the flag, the nearest one returns a dropped flag, and the thief is the first target. They still do not find routes.
- **Chosen here, easy to change:** 200 points for a capture; an untouched ball goes back to its start after 20 s; a draw when score and knockouts are equal.
- **Also:** with no bleachers on the map, the camera follows someone still in once you are out. The clock no longer says OVERTIME on open arenas, where nothing shrinks.
- **Checked:** 240 tests. Full bot matches on 2 arenas, plus one opened up, give identical events and positions before and after (6 matches of 700 s). 48 bot matches of the new modes on 4 layouts all ended. Blue and Red won 204 and 196 of 400 Capture the Flag matches. In a browser: built a map, picked each mode, carried the flag with key and mouse events, saw both end screens.
- **Not checked:** played by a person at full speed (the browser pane was hidden, so frames were stepped by script); flags on platforms with bots; sounds by ear.
- **Not built here:** online play of these modes (done in the entry above).

## 2026-12-16: map builder starts on bare ground; arenas without a centre line

- **Asked:** the builder always loads the existing map; it should load ground to build on. Review dart's builder, which is far more robust. Arenas without centre lines must be possible (free for all, capture the flag).
- **Cause:** `newMap()` copied Full Court, and `buildGym` drew the gym's roof, stripes, banners and court lines on every map.
- **Map format:** optional `open`, `bare`, `ballSpawns`, `flags`, box `colour`, spawn `y` and spawn team 2 (anyone). Old maps load unchanged.
- **Rules:** open arenas have no line knockouts and no overtime shrink. The ground's edge stops players and balls where there is no wall. Jumping into the underside of a platform stops you instead of pushing you out sideways.
- **Bots on open arenas:** hold a distance and circle; give up on a ball they cannot get nearer to for 1.5 s. Longest spell without a throw over 64 bot matches on four arena shapes: 276 s before that, 16 s after. They do not find routes.
- **Builder:** rewritten around tools and selections (`docs/editor.md`). Also fixed: Cmd keys did nothing on a Mac, the wheel zoomed the wrong way, spawn arrows pointed the mirrored way, signs snapped to end walls faced into the wall.
- **Checked:** 214 tests. A headless browser drove the builder with real mouse and keys, then played the map. Full Court before and after: identical picture, identical play over 1022 ticks. Local Worker: room-check and net-check OK.
- **Not built:** free-for-all and Capture the Flag rules (open arenas play as two teams; flags are drawn only), custom maps online, ramps.
- **Not checked:** building by hand on a real screen; speed with several hundred boxes.

## 2026-12-10 (evening): faster charge, walk-over pickup, smoother camera

- **Asked:** charge shots twice as fast; pick up a ball by walking over it with hands free; a smoother camera. The new movement is approved. The map builder is at https://duoshan.contrapaul.com/editor.
- **Charge:** full charge 0.6 s (was 1.2) and every wind-up halved, so tap throws are quicker too. Bots hold for half as long, to match.
- **Walk-over pickup:** `ballUnderfoot`, `HANDLING.walkPickupRange`. Works facing any way and at a sprint, not while diving or in the air. Online it is predicted. Two prediction faults fixed with it: a snapshot during a pickup lost track of which ball, and a ball thrown before the referee answered could be picked up again.
- **Camera:** the bob ran at about twice the step rate; it now follows the stride, is smaller, and is off in third person. The third-person camera trails slightly (`FOLLOW_K`). FOV eases. Online, your position is drawn between ticks (it stepped at 60 Hz). Same inputs, old to new, third person: vertical jolt 21 to 2.6 mm per frame, sideways dash jolt 201 to 66 mm.
- **Bot stalls fixed (own commit, not asked):** bots never crossed the back line, so balls resting behind it ended play. Over a minute without a throw: 24 of 32 bot matches before, 1 of 32 after; all 32 now end on round wins (9 before).
- **Open:** a resting heavy ball has never tripped anyone, though §4.5 says it should: resting balls skip the check. Left for the owner. In overtime, balls behind the shrunk line cannot be reached by anyone.
- **Not yet checked:** the feel on a real screen, and online between two machines.

## 2026-12-10 (later): the menu scrolls

- **Asked:** the menu is taller than the screen and cannot be scrolled.
- **Cause and fix (`src/app/style.css`):** the page turns scrolling off for the game and `.overlay` never turned it back on; centring also cut off the top. All overlays (menu, pause, end of match) now scroll when they are too tall. The key list is in two columns (one on narrow screens), so the menu is 1128 px tall instead of 1302.
- **Checked:** headless with the mouse wheel at 1280x600, 1440x780, 1920x1080 and 390x700: the title shows at the top and the last link is reachable.

## 2026-12-10: movement rework and the tumble dodge

- **Asked:** movement is robotic, limbs stay too close together, no sense of velocity or of tucking into a sprint; the tumble dodge was still missing. Done by the lead directly, no swarm.
- **Cause of the close limbs:** a sign error in the old run. Both thighs always swung forward, so the trailing leg never went behind the body.
- **Motion (`src/anim/gait.ts`, `clips.ts` rewritten):** foot positions come first and the joint angles are solved from them, so planted feet stay put. The stride lengthens with speed and has a flight phase; feet roll onto the toes. Hips turn toward the travel direction while the chest keeps the aim. Running backward has its own cycle. The body leans into acceleration, with a deep tuck at the launch of a sprint that rises into a steady lean. Changes of state fade over 0.16 s.
- **Speed:** sprint now builds from 5 to 7 m/s over about 0.25 s (`PLAYER.sprintAccel`). The third-person view now widens with speed (it was first person only). The camera eases down for crouch, slide and dive instead of cutting.
- **Tumble dodge:** rules in `PROJECT_PLAN.md` §4.2, numbers in `PLAYER.dive*`. Uses input flag 64 and snapshot flag 64; the time left shares the trip timer's slot, so packets are no bigger. Predicted like the other moves. Client and Worker must be deployed together.
- **Tests changed:** the old strafe and arm-angle tests described the old shuffle and were replaced by tests for foot slip, leg split, sprint lean and the roll staying above the floor. The per-frame limit is still 0.35 rad, 0.45 for knees.
- **Checked:** 184 tests; contact sheets for both builds; the real offline game stepped headless with real key presses; local Worker: room-check OK, net-check fix p90 0.5 cm (net-check does not dodge; a predictor test covers that).
- **Not yet checked:** how it feels at full frame rate, the first-person view of the dodge, and a dodge between two real online players. Bots do not use the dodge.

## 2026-12-02: play-test 3 (charge, pickup, ragdolls, latency)

- **Asked:** charging a throw is not smooth; picking up a ball lags; other players go straight to the bench without a ragdoll (yours ragdolls); each player saw about 400 ms visual lag and 300 ms input lag; a 5 s ragdoll before the bench in Classic (other modes will respawn).
- **Latency, measured from the owner's Mac against the live server:** the server is healthy (60 ticks a second, no timer gap over 16 ms). The network is not: traffic leaves through the US (Cloudflare sees country US, edge LAX, so rooms are created in LAX); round trip p50 about 300 ms, p90 about 630 ms; snapshots arrive in bursts with gaps up to 0.8 s. net-check live: inputs applied (ack 1059 of 1088), fix p90 0.7 cm, input lag p50 467 ms. The extra ~170 ms over the round trip is the command queue covering the bursts. Tried letting repeated ticks stand in for late commands to cut it: corrections went from 0.5 to 7 to 10 cm in the fake-network test, so it was reverted. The real fix is the route (see "Not yet checked").
- **Ragdolls for others (`fix(online)`):** events were played when the interpolated tick reached them, while the applied snapshot could still show the player standing; the view then dropped the new ragdoll. Now `EventQueue` in `src/net/interp.ts` releases them only once the applied snapshot reaches their tick. A bot-match test through the buffer fails with the old rule.
- **5 s ragdoll (`feat(rules)`):** `RULES.koRagdollSeconds = 5` (was a 3 s view constant). It is view-only: the sim already marks the player out at once and the bench seat is drawn by the view.
- **Charge and pickup (`feat(online)`):** `stepOwnPlayer` (was `stepOwnMovement`) also runs the sim's `updateActions` for your player, on a scratch copy of the balls and random stream, so the referee keeps owning the balls. Your charge, block, catch and pickup now start at once and advance every tick, exactly in step with the referee (ticks are matched since `bcfbdc8`). A predicted pickup puts the ball in your hand at the same tick the referee will; if the referee disagrees, the next snapshot takes it back. After you release a throw, the final aim is held with the ball in hand until the referee's throw arrives, so the arm does not drop first.
- **Not done:** the thrown ball itself still leaves your hand when the referee's throw arrives (a round trip plus the view delay later). Predicting the thrown ball needs a decision on how hits are judged (see the open question in the chat of 2026-12-02).
- **Not yet checked:** a play-test with the VPN off or with duoshan.contrapaul.com routed direct, to see which Cloudflare colo and round trip a Shenzhen player gets without the US exit; the predicted charge and the 5 s ragdoll on a real screen (the test pane was not visible: 26 frames in 16 s).

## 2026-12-01 (later): online skating, root cause and fix

- **Asked (owner play-test 2):** online latency is unplayable; your own player "skates", sliding toward where the server has you and back. Find how to test it and the root cause, then fix it and add an on-screen readout. Movement still feels robotic; that waits until this is fixed.
- **Root cause 1 (the big one):** the referee applied no player input at all. Binary WebSocket frames reach the GameRoom as a `Blob`; `decodeInput` threw on every packet and the error was only logged. Live server, measured with the new `tools/net-check.ts`: 858 commands sent, newest ack 0, corrections p50 33 cm, max 107 cm. Fixed in its own commit (Blob read with `arrayBuffer()`, decode via `ArrayBuffer.isView`). `room-check` passed before because it never checked that inputs were applied; it does now.
- **Root cause 2:** the referee ran movement on its own clock with whatever input arrived last, while the client predicted by its frame clock, so the two disagreed by a few ticks of movement on every snapshot (fake-network test: 9 to 29 cm on a jittery link, 5 to 9 cm on a LAN). Fixed with `src/net/commands.ts`: the client sends exactly one command per sim tick (`CommandClock`), the referee queues them and applies one per tick (`CommandQueue`). The queue grows to cover jitter, sheds one spare command a second once calm (keeps one), caps at 8, and after 6 starved ticks stops moving you (a stalled tab no longer keeps running). Presses from dropped commands carry into the next.
- **Tests:** `src/net/netsim.test.ts` runs client prediction against the referee's tick loop over a fake network (LAN 30/50/60/120 fps; 180 ms ping with 40 ms jitter; late referee timer). Every case now p90 0.5 cm, max 0.6 cm (the floor is snapshot rounding), queue 0.2 to 1.9 commands. `src/net/commands.test.ts` covers the clock and the queue.
- **Readout:** bottom left in an online match: `fix` (largest correction in the last half second), `input lag` (command sent to the referee's answer), `view delay` (how far in the past others are drawn).
- **Real-connection check:** `npx vite-node tools/net-check.ts [base] [seconds]` plays as one strafing player with the game's client code and prints fix, input lag and snapshot gaps; fails if no input is applied or the p90 fix is 2 cm or more. Local Worker: fix p90 0.5 cm, input lag p50 24 ms. Live (old code): FAIL, numbers above.
- **Not yet checked:** the live server after `npm run deploy` (run net-check against it, then play from two machines); whether live frames are also Blobs (the live ack 0 says decoding failed there too, the type is inferred); the in-browser readout with a visible window (the test pane was hidden, which throttles frames).

## 2026-12-01: play-test 1 fixes (online smoothness, movement feel, strafe)

- **Asked (owner play-test of the pushed build):** strafing leads with the hip; movement still robotic and feels slower; ragdoll hits good; check left click picks up with empty hands; multiplayer is a slideshow (positions snap 2 to 3 times a second); remove the play instructions shown in a match; 2 per side online for testing; use the Spark and V100s.
- **Measured:** the live server sends about 28 snapshots a second, but 1 in 10 arrives over 70 ms late and the worst was 290 ms. The old client drew each snapshot as it landed (freeze, then jump), and predicted your own player only 0.1 s ahead of the last snapshot, so you snapped back every snapshot.
- **Built (lead), `778f051`:** `src/net/interp.ts` snapshot buffer (others and balls drawn in the past by an adaptive 50 to 300 ms delay; drawn time never skips; events wait for it); `src/net/predict.ts` client prediction through the sim's own `stepOwnMovement`, with an input ack per human in each snapshot and replay of unacknowledged inputs, corrections faded out; the referee holds a click that starts and ends between ticks for one tick, so no click is lost; the client now sets ball holders; online rooms are 2 per side (`ONLINE_TEAM_SIZE`, directory default 2); HUD instruction text removed (empty-hands hint, view hint, long knocked-out line). `room-check` updated and OK on a local Worker.
- **Left click pickup:** already worked in the sim (new test); online clicks could be lost between ticks, fixed by the latching above.
- **Movement feel:** new `feel` role (Spark) built `src/render/camfeel.ts` (distance-based step bob, sprint FOV +8 and dip, speed FOV, landing dip with spring, strafe and dash roll, slide), wired into the camera by the lead (roll sign fixed in the view). Its tuning proposal applied in `a41be77`: run 5.0 m/s (was 4.5), acceleration 60 (was 40), separate stop 70.
- **Strafe:** cause in `clips.ts`: the hips slid 22 cm to the travel side, the chest leaned away, and the legs swung on the forward axis. Anim pass 4 (Spark, notes in `.swarm/notes/anim-4.md`) rebuilt it as a side-step shuffle with the hips under the shoulders; the builder hit its 60 min cap uncommitted with only half the step cycle working, the lead finished it (two steps per cycle, knee bend alternating) and merged it (`5c7ecb4`). New filmstrip presets `strafe-right` and `diagonal`.
- **V100 review of the netcode:** its one BLOCKER (events never released) is wrong: events are tagged newest tick + 1 and the drawn tick reaches it one delay later as newer snapshots arrive; the local match showed the kill feed, OUT! and DODGE! firing. Worth doing later: drop or fast-forward queued events after a long hidden tab, and a test for event release timing.
- **Found, not fixed:** 5v5 bot rounds on Full Court fail to end within 4 minutes for about 1 seed in 4, with the old tuning as well. The guard test now checks ten seeds.
- **Not yet checked:** smoothness from Shenzhen against the deployed Worker (needs `npm run deploy` and two machines); the camera feel on a real screen (pointer lock blocks the test browser, so movement was driven by a faked lock).

## 2026-11-30 (night): motion round (models, animation, ragdoll hits)

- **Asked:** better player models, animations and ragdolls with constrained joints, built in looping passes with directed feedback; a feminine and a masculine build, both androgynous, same hitbox; exaggerated physics hits for every ball (fold on a chest hit, feet swept on a shin hit, bigger for speed and heavy); animations cut short by the ragdoll on a hit; cosmetics later.
- **Merged on the base branch:** round 1 (rules: match clock, overtime, sudden death; ui: end screen, HUD clock, field of view, key bindings; signs; editor: map builder page) and the 2c fix. Map builder Play opens `/?map=local:<id>` in practice with the map's spawns and signs.
- **Lead built:** `src/anim/skeleton.ts` (two builds, sockets for cosmetics), `src/anim/pose.ts` (pure pose contract, conventions pinned by tests), `src/render/impact.ts` + `RagdollWorld.spawnHit` (per-part hit contract), knockout events carry the ball velocity so standard balls throw bodies too, the view poses through `src/anim`. **Motion Lab** `lab.html` (dev only) and `tools/filmstrip.mjs`: PNG contact sheets of clips, both builds and hits by ball type and body part, headless. THROW_ANIM_S = 0.45.
- **The loop:** builders (Spark) make a pass and look at their own sheets; the lead (and a V100 critic, which proved slow: about 30 min per critique) judges the sheets; the pass is merged; the worktree is reset onto the base; the builder's saved session is resumed with numbered notes (`.swarm/notes/<role>-<pass>.md`).
- **Pass 1 merged** for anim, model and ragdoll. Pass 2 running with notes on: the overarm wind-up and follow-through, a real run cycle; readable but subtle builds, a neck, a nose; decisive fly-back on chest hits and no zombie sit-up.
- **2026-12-01, passes 2 and 3 merged.** ragdoll: the chest hit is a jackknife (body folds into a "<" around the ball, head, arms and feet thrown toward the thrower, about 1 m of travel), head hits flip backward, shin hits sweep the feet, heavy and speed clearly bigger, no zombie sit-up, seeded variety. anim: overarm throw with a stepped, loaded wind-up and an over-the-top whip, a run with knee lift and arm pump, dash leans into its side, catch and block bend the knees. model: two readable but androgynous builds, neck, softer brows, bigger eyes. Base green at 134 tests. A headless offline match ran a full minute with no errors and showed ragdolled players on the court.
- **Still weak:** the throw's follow-through bow is too faint; the feminine waist taper barely shows; trips still use the old spawn path (not spawnHit); the V100 critics take about 20 to 30 min each and partly reviewed stale code, so the lead wrote most notes.
- **Not yet checked:** the feel of a hit on a real screen (needs a play-test); the sign seen in a live match (pointer lock blocks turning in the test browser); hits in a real match after pass 2; online maps (rooms still use Classic Gym).
- **Open owner questions:** Q-M2 (dive rules), Q-M3 (skin format). The load test is paused: it exhausted this Mac's connections.

## 2026-11-30 (later): swarm round 1 launched

- **Asked:** "proceed to direct the build". Owner chose a slim map builder reusing dart's editor modules (Q-M1).
- **Built by the lead, all on `claude/vigilant-goodall-60nmx3`, not pushed:** `f08b0f1` fixes slice 2c (online inputs were never sent; see the plan's "Round 1 as run"); `c7e9a79` adds the map format `src/sim/map.ts` and map spawn points; `eadb5bf` adds `AGENTS.md`, `.swarm/preflight.sh`, `.swarm/ownership`, the new match fields and the sign stubs. `npm run check`: 66 tests green. `room-check` OK against a local Worker.
- **Running:** five Inkling builders on the Spark in worktrees `../duoshan-<role>`: editor, rules, ui, signs, loadtest. Briefs in `.swarm/briefs/` (not committed). `swarm status` shows progress.
- **Unverified:** online movement on screen (the browser check showed inputs flowing at about 30 a second, but the bots knocked the test player out before movement could be seen).
- **Next:** check builders at 20 minutes (`swarm check <role>`), V100 review per branch, merge in order rules, signs, editor, ui, loadtest, then wire `?map=local:<id>` and the signs into the game (lead).

## 2026-11-30: new requests and a swarm build (plan only, no code)

- **Asked:** review the repo and outline next steps for a swarm build on the DGX Spark and two V100s (method in `~/Documents/INKLING.md`). Then the owner added: a map builder (like dart's) where the owner sets spawn points and places images on wall signs, with arenas built there instead of by the development work; a dive with tumble recovery; a player model upgrade; a skin painter, with skins students unlock through play; and an experimental "publish map" feature for logged-in students.
- **Done:** written into `PROJECT_PLAN.md`: the v0.7 status note, the dive row in §4.2, change notes in §7, §11.3 and Phase 5, the 2c status in Phase 2, the new "Plan change 2026-11-30" section in §15.2 (lead prep, swarm round 1, lead-owned work, post-accounts work), and questions Q-M1 to Q-M6 in §17.5.
- **Decided:** the owner approved all V100 use. Q-M1 answered by the owner: a slim DuoShan editor reusing dart's editor modules, with a map format in `src/sim` that the referee also loads. Netcode, the dive and the snapshot format stay with the lead. Publishing waits for accounts and needs an approval queue.
- **Found:** slice 2c's code appears to be in commit `f05c90e` ("Tuning", 2026-10-23), but nothing records it as verified. The phase table below still describes 2c as next.
- **Not done:** no code, no checks run, nothing committed. No `AGENTS.md` or `.swarm/` yet. The owner has more personal tasks to add.
- **Next:** owner answers Q-M2 and Q-M3; lead verifies 2c and does the prep in §15.2 step 1.

## 1. What this is

DuoShan is a browser-based multiplayer dodgeball game (first person, voxel characters, ragdolls). It is being built for middle and high school students at the owner's school in Shenzhen, and should also be playable worldwide. It is an unofficial project, but school leadership has approved it. Most players use M1+ MacBook Airs.

- **Repo:** `contrapaul/duoshan`. Work on branch `claude/vigilant-goodall-60nmx3`.
- **Domain:** `duoshan.contrapaul.com`, which is reachable from mainland China.
- **Hosting:** Cloudflare Workers Paid ($5/mo, already paid). No dedicated game servers.
- **Original brief:** `plans.md`. The expanded plan is `PROJECT_PLAN.md`.

## 2. Standing rules for any session

- Commit and push only to `claude/vigilant-goodall-60nmx3` (`git push -u origin claude/vigilant-goodall-60nmx3`).
- **Do not open a pull request** unless the owner asks for one.
- Never commit secrets (`TICKET_SECRET`, `RESEND_API_KEY`). Never put model identifiers in commits or code.
- Follow `CLAUDE.md`: simplest solution, surgical diffs, and verify each goal.
- Update `PROJECT_PLAN.md` whenever the owner changes the design. The owner's usual flow is to describe changes, have them added to the plan, then say "build".
- Run `npm run check` (typecheck + lint + tests) before every push.

## 3. Decisions already made (don't relitigate)

| Topic | Decision |
|---|---|
| Stack | TypeScript, Three.js (WebGL2), Vite. Rapier3D runs **client-only**, for cosmetic ragdolls, and is lazy-loaded. |
| Backend | Cloudflare Workers + Durable Objects (SQLite-backed, `locationHint: apac`) + D1, laid out like the owner's other projects (Tome of Secrets, Flashstone, make/bloodbowl). |
| Auth | Port the auth code verbatim from tomeofsecrets `worker/lib` (PBKDF2 100k, hashed sessions). Email goes through Resend. |
| Simulation | A pure, deterministic TS sim in `src/sim` that runs identically as the server referee (in the DO), in the browser, and in tests. An ESLint boundary forbids DOM, three, rapier and `Math.random` in `src/sim`, `src/bots` and `src/net`. |
| Netcode plan | The server-authoritative DO runs at 60 Hz. Clients use prediction and reconciliation. Balls are forward-predicted. Catches are defender-favoured, with up to 200 ms of rewind. Binary snapshots are ~300 B at 8v8, about 9 KB/s per client. |
| Voice chat | Scrapped. |
| Possession clock | Removed. Players can hold a ball indefinitely. Anti-stall is handled by the planned **round overtime** (Phase 3). |
| Latency rule (§13.10) | Median RTT from Shenzhen to Cloudflare decides the netcode path:<br>• ≤100 ms: proceed as planned.<br>• 100–180 ms: also build **Local Host mode** (P2P WebRTC running the same sim).<br>• >180 ms: Local Host mode becomes the default.<br>**Measured 2026-10-19: 68 ms median (edge and room in KIX/Osaka) → proceed as planned; Local Host mode is not built.** |

## 4. Progress by phase (§15)

| Phase | Status |
|---|---|
| 0 Foundations | ✅ Done (2026-10-21). S1 fps passed on M1 Air (owner: "perfectly acceptable"), S2 latency passed (68 ms median from Shenzhen). |
| 1 Offline feel prototype | ✅ Done (2026-10-21). Well beyond the plan (two playtest rounds incorporated); students enjoy it and ask to play again; exit criterion met. |
| 2 Networked core (GameRoom DO, prediction, room codes, Quick Play, reconnect, join-in-progress) | 🔨 **In progress.** Slices 2a (GameRoom DO referee + Directory room codes, verified e2e) and 2b (client join flow: create/join by code, share links `/r/CODE`, snapshot-authoritative online rendering) are done and checked. Next: 2c netcode feel (input smoothing, defender-favoured catch window ≈200 ms rewind), then 2d reconnect (60 s slot hold) + join-in-progress. Quick Play deferred. |
| 3 Alpha (round overtime/shrinking court, sudden death, match clock, tutorial, art pass) | ⬜ Not started |
| 4 Accounts, chat, moderation, admin (D1 not yet created) | ⬜ Not started |
| 5 Arenas: Hypergym, Neighborhood, City Block, Ultimate | ⬜ Not started |
| 6 Lobby, shop, banners | ⬜ Not started |
| 7 Real audio, launch | ⬜ Not started |

That puts the project at roughly week 1 of a ~37-week part-time plan, and ahead on gameplay.

## 5. What the build does today (offline vs bots)

**Controls**

| Input | Action |
|---|---|
| WASD | Move |
| Shift | Sprint. The body leans forward and the head-locked camera drops. |
| C | Crouch |
| Space | Jump |
| A/D + Space | Sidestep dash |
| F (+ direction) | Tumble dodge: dive, then roll to your feet |
| Slide | Triggered from a sprint |
| E | Pick up or catch. With a ball, press and hold E to raise it as a shield. |
| Left click / Q | Throw. Q exists for trackpad players. |
| Right click | Block stance: no stamina drain, no sprint, walk speed |
| Tab | Scoreboard |

**Balls** (`src/sim/tuning.ts`)

| Ball | Behaviour |
|---|---|
| Standard | Baseline ball |
| Speed | Faster throw |
| Heavy | +50% range, slow windup. Breaks shields: the hit knocks the blocker back and knocks the ball from their hands. |
| Bounce | Lime green. Stays live for 2 bounces (counts as a "bank shot"). |

Balls keep their colour on the ground and glow in their own colour while live. Blocking is physics-only: a held shield ball deflects incoming balls.

**Arenas** (`src/sim/arena.ts`)
- **Full Court** is the default: 30×18 court with basketball markings and a straight line. Its id is still `arena.offset_court` so saved settings keep working. Stepped-centerline support remains in the engine.
- **Classic Gym** is 18×9.

**Slow motion (§4.7)**
- A "Big oof" (head hit) has a 50% chance to trigger 8 s of slow motion.
- A target appears every 90 s. Hitting it gives 12 s of slow motion and +100 Dodgecoins. Dodgecoins are currency, not score.
- During slow motion the screen desaturates to 80%.
- A "Full slow motion" setup toggle slows the whole match.

**Feedback and spectating**
- Top-right knockout feed (`Player [icon] Player`, with icons for ball, Big oof, catch and line). Entries fade in and out.
- "Dodge" flashes only when a live ball near-misses the player.
- Trips show a hurt vignette and a recovery bar, with the camera locked to the head.
- Knockout: a 3 s third-person kill cam, then the player is seated in the bleachers. They can look around but not move, in first or third person.

**Rendering**
- First-person arms with posed hands.
- Voxel character rig.
- Rapier ragdolls tuned so players don't flip off walls or loop through repeated trips (realistic masses, welded hands and feet, clamped velocities, spawn clearance, trip immunity after getting up).

**Bots**
- Utility AI that produces the same `PlayerInput` as humans: ballistic aim, reaction delay, dash dodges, wall avoidance.
- Menu team sizes: 3v3, 5v5 (the default), and an 8v8 stress test.

**Menu settings**
- Arena, team size, difficulty, quality, ball mix (mixed/standard/chaos/bounce), slow motion, sensitivity.
- Settings are saved, and restored only on page load.

**Known gaps**
- Practice runs on the main thread, not in a Web Worker.
- No match clock or overtime, so rounds can stall.
- Sounds are synthesized placeholders.

## 6. Latency result and owner follow-ups

**Spike S2, done 2026-10-19** (owner, Shenzhen, Firefox on Mac; full table in `PROJECT_PLAN.md` §13.10):
- **Routing:** edge KIX (Osaka) → room KIX.
- **WebSocket RTT:** median 68 ms, p95 101 ms, max 364 ms, jitter 9 ms, 0% loss.
- **Snapshots:** 30/s at 8.7 KB/s down, 1.0 KB/s up.
- **Room (DO):** 60 ticks/s, worst timer gap 16 ms.
- **Verdict:** proceed as designed. Phase 2 is unblocked.

**Owner follow-ups:**
1. ~~Spike S1, fps~~ ✅ Done 2026-10-21: acceptable on M1 Air.
2. **Repeat the latency test** from the other Shenzhen location (school vs home) at a busy hour, to confirm the median stays ≤ 100 ms. (Non-blocking.)

**Note for Phase 2:** the 364 ms max shows occasional spikes. Interpolation and reconnect logic should ride out isolated ~400 ms spikes without dropping the player.

## 7. Code map

| Path | Purpose |
|---|---|
| `src/sim/game.ts` | `createGame`, `resetRound`, and `step()`, which handles movement, dash, trips, centre line, actions (pickup, catch, shield, aim, throw), ball physics, catches, shield collisions, target, near-miss/dodge, knockouts and scoring, revive, and round/match end |
| `src/sim/types.ts` | `PlayerInput`, `Player`, `Ball`, the `SimEvent` union, and `GameState` (`dt = DT × timeScale` for slow motion) |
| `src/sim/tuning.ts` | All tunable numbers: PLAYER, HANDLING, BALLS, RULES, SCORE, SLOWMO |
| `src/sim/arena.ts` | Arena defs, `centerlineX`, `pushClear`, `spectatorSeats`, `ARENAS` |
| `src/bots/bot.ts` | Bot brains; `aimAt` (ballistic aim) is exported |
| `src/net/snapshot.ts`, `probe.ts` | Binary snapshot codec (pinned little-endian; the 2b HUD fields: round, phase/slow timers, time scale, target, per-player velocity/stamina/action timers/stats) and the latency-probe protocol |
| `src/net/protocol.ts` | Room-code alphabet, code generation, guest names, and the 12-byte binary input codec (`encodeInput`/`decodeInput`) |
| `src/render/` | `scene.ts` (court, lights), `character.ts` (rig, poses, first-person arms), `ragdoll.ts` (Rapier), `view.ts` (GameView: balls, glow, trails, cameras, kill cam, bleachers) |
| `src/app/` | `main.ts` (menu, settings, fixed-step loop, online join flow), `online.ts` (WS session: hello/welcome, snapshots → client state, 30 Hz input send), `input.ts`, `hud.ts` (feed, scoreboard, flashes), `audio.ts`, `latency.ts` (latency page), `style.css` |
| `worker/index.ts` | Routes `/api/ping`, `/api/rooms` (create/status), `/rt/room` (GameRoom WS), `/rt/probe` (a new `ProbeRoom` DO per test), and `/r/CODE` (share links serve the app, which auto-joins); serves assets for everything else |
| `worker/GameRoom.ts` | The referee DO: 60 Hz tick, 30 Hz binary snapshots, JSON events (welcome/joined/left/full/events), bot fill on leave, heartbeats to the Directory, location-hinted |
| `worker/RoomDirectory.ts` | DO + Durable Object SQLite: room codes, status rows, heartbeats |
| `worker/ProbeRoom.ts` | Runs the real sim with 16 bots at 60 Hz, sends snapshots at 30 Hz, stops after 90 s. Latency spike only. |
| `tools/bench.ts` | Referee benchmark (`npm run bench`). 8v8 costs about 0.075 ms per tick. |
| `tools/room-check.mjs` | End-to-end room test against a running `wrangler dev`: `node tools/room-check.mjs http://127.0.0.1:8788` (create, 2 players, snapshots/events, layout, leave, directory) |
| `wrangler.jsonc` | Worker config: assets `./dist`, `run_worker_first` for `/api/*` and `/rt/*`, DOs `PROBE`, `GAMEROOM`, `DIRECTORY`, custom domain |

## 8. Commands and verification

```
npm run dev        # Vite client
npm run dev:api    # wrangler dev --port 8788 --local (Vite proxies /api and /rt to it)
npm run check      # typecheck + lint + vitest (52 tests passing)
npm run build      # multi-page build: index.html, latency.html
npm run bench      # referee benchmark
node tools/room-check.mjs http://127.0.0.1:8788   # e2e room test (needs npm run dev:api running)
npm run deploy     # build + wrangler deploy (owner runs this)
```

**Headless-browser smoke (2b):** Microsoft Edge headless with `--use-angle=swiftshader` (WebGL is otherwise disabled in the sandboxed profile) driven over CDP; synthetic clicks cannot acquire pointer lock, so tests must not require it.

**Visual checks:**
- Use Playwright with the preinstalled Chromium (`/opt/pw-browsers`) and swiftshader.
- Mock pointer lock with `addInitScript`.
- Wait for the game to load with `waitForFunction` before driving input.
- Every feature so far has been checked with screenshots this way.

CI (`.github/workflows/check.yml`) runs the same checks.

## 9. Recent history

```
b0a9cb8 Client join flow and room codes: create/join by code, share links, snapshot-authoritative online play (slice 2b)
b218290 Multiplayer room referee: GameRoom DO + Directory room codes + e2e check (slice 2a)
149da4c Docs: record Phase 0 and 1 completion, set Phase 2 first milestone
3d260db Remove the possession clock: players can hold a ball indefinitely
76bffe1 Straight line on Full Court, E-hold shield, Q throw, sprint lean, trip head-cam
cb6df95 Add bounce ball, Full Court default arena, and bleacher spectating
44363da Fix menu ignoring new choices: restore saved settings only on page load
b09f082 Fix wall flipping and trip loops; enlarge Offset Court
```

Playtest feedback logs are in `PROJECT_PLAN.md` §4.8 and §4.9. Open and answered owner questions are in §17.
