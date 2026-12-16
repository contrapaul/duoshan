# Map builder

`editor.html` is the page where the owner (and later students) builds arenas.
See PROJECT_PLAN.md §15.2 for the plan.

## What it can do

- New, Open (stored maps plus the built-in Full Court and Classic Gym as copies), Save (also autosave 1 s after a change), Export, Import, Play, Help.
- Palette: Box (wall, obstacle, bleacher, stage), Blue spawn, Red spawn, Sign.
- Click a box, spawn point or sign to select it; the yellow arrows drag it (snapped to the 0.25 m grid).
- Inspector: number fields for the selection; name, court size and bounds for a map.
- Signs: pick a picture file (scaled through `imageFileToDataUrl` and stored in the map's `images`), place it with x, y, z, yaw, width and height, and snap it to the nearest wall face with the Snap to wall button.
- Counts against `MAP_LIMITS` in the top bar.

## Keys

- Right mouse drag: look around. WASD: move. Shift faster, Q/E up/down.
- Delete: remove the selection. Ctrl+Z: undo. Ctrl+Shift+Z: redo. Escape: deselect.

## Files

- `src/editor/doc.ts`: the pure document (`MapEditor`) and every command with undo/redo.
- `src/editor/store.ts`: local save, list (newest first), load and delete in localStorage under `duoshan.map.<id>`.
- `src/editor/files.ts`: export (`<name>.duoshan-map.json`) and import (`validateMap`, every error shown).
- `src/editor/main.ts`, `view.ts`, `editor.css`: the page.

