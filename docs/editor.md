# Map builder

`editor.html` (live at /editor) is where the owner, and later students, build
arenas. See PROJECT_PLAN.md §15.2 for the plan. The Help button lists the keys.

## What it does

- **Starts on bare ground**, 40 by 28 m, with nothing on it. Full Court and Classic Gym are under Open, as copies.
- **Arena type.** Open: no centre line, anyone goes anywhere, overtime does not shrink it. Court: two halves with a centre line, for Classic.
- **Build:** Wall, Block, Platform, Stairs, Bleachers. Drag on the ground or on top of something; a click makes a standard size.
- **Players and game:** Blue, Red and Anyone spawns, ball starts, one flag per team. All can stand on top of boxes.
- **Signs:** pick a picture, then click the wall it hangs on.
- **Change:** move with arrows, pull a box's faces, nudge, quarter turns, copy, paste, duplicate, colour, on one thing or many.
- **Problems** lists what will play badly, such as a spawn inside a box.
- Saves in the browser by itself 1 s after a change; Export and Import move a map as a file. Play opens it in practice; for an open map, the menu asks for the mode first.

## Rules a builder should know

- The edge of the ground (yellow strip) stops players and balls even with no wall.
- Players walk up steps of 0.35 m or less and can jump onto things up to 0.9 m high. The Stairs tool climbs 0.25 m a step.
- Boxes cannot be tilted: the referee only knows upright boxes (`src/sim/arena.ts`). So no ramps or round shapes.
- Team spawns are used first. Anyone spawns are for a team with none, in open arenas only.
- Bots walk straight at things. They give up on a ball they cannot reach, but they do not find routes. Put flags where a bot can walk to them.

## Modes

A court plays Classic. An open map plays as two teams, as Ultimate (free-for-all,
§5.3), or as Capture the Flag (§5.6) once it has both flags. Ultimate uses every
spawn on the map, so give it at least 8. Maps play in practice and online: press Play, pick
a mode, then Create Room. Signs are not shown online.

## Files

- `src/editor/doc.ts`: the pure document (`MapEditor`), every command, undo and redo.
- `src/editor/draw.ts`: what a drag makes. `problems.ts`: the Problems list. `nudge.ts`: arrow keys.
- `src/editor/camera.ts`, and the ideas in `nudge.ts`, `problems.ts` and the face handles, come from the dart repo.
- `src/editor/store.ts`: saves under `duoshan.map.<id>`. `files.ts`: export and import.
- `src/editor/main.ts`, `view.ts`, `editor.css`: the page.

## Left out of dart's builder on purpose

Enemies, pickups, doors, triggers, hazards, breakables, physics objects,
lights, terrain, models, texture painting, blueprints, saved assets, weapon
tuning. DuoShan has nothing that would use them.
