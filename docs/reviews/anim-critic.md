# Motion critic notes: anim

Honesty: this session's read tool cannot display images, so the sheets could
not be looked at directly. Notes below are from numeric sampling of
computePose plus the test/lint output. A human sheet pass is still needed.

1. throw-masc / throw-fem (all 12 frames): the sheet never shows the whip.
   Preset and acceptance test both start at throwT=0.25, t = 1 - 0.25/0.45 =
   0.44, mid follow-through. Only the easing 2.0 to 0.0 shows. The whip (arm
   -2.4 to +2.5 over 0.08 s, the one beat the owner calls most important) is
   invisible and unverified. Fix: start the sheet and test at
   throwT = THROW_ANIM_S (0.45).
2. Same sheet: the whip lasts 0.144 s (t<0.32 over 0.45 s), not 0.08 s. Fix:
   threshold 0.08/0.45 = 0.178. Heavy balls lean further back but throw at
   the same speed. Fix: scale the throw window ~1.3x for heavy balls.
3. aim-windup: the right hand is below the head pivot. At armR=-2.4, foreR=1.6
   the hand lands 0.12 m under the head pivot; the "hand above head" test
   fails (1.30 vs 1.54). Fix: upperArmR -2.75 to -2.9, foreArmR 1.2 to 1.4.
4. dash-right-masc/fem (every frame): torso leans the wrong way. pelvisZ
   shifts +0.2 toward the dash side, but torsoTiltX = -side*0.55*d means
   rotation.x = -0.55, tilting the torso toward the far side. Fix:
   torsoTiltX = +side*0.55*d. The right foot also floats 0.115 m.
5. catch-ready / block (frames 2+): pelvis drops to 0.858/0.85 with straight
   knees, feet sink ~0.03 m below the floor; the brief wants knees bent.
   Fix: thighR/L +0.55 to +0.7, shinR/L -1.0 to -1.1.
6. slide (all frames): foot floats 0.195 m (thigh 1.5, shin -0.15). Fix:
   thigh 1.2, shin -0.9, or crouch-walk pattern (1.05/-1.45, pelvisY 0.62).
7. jump (all 6 frames): frozen pose, no arc, no takeoff or landing. Fix:
   pelvisY over an arc (0.95 + 0.35*sin(pi*phase)), tuck changes per phase.
8. idle (all frames) and run sheets: frames identical, zero bob, dead still.
   Fix: breathing bob 0.02-0.03 m, arm sway 0.02 rad. Run and sprint otherwise
   look sound (counter-swing, symmetric, sprint leaned in).

Gate: typecheck passes; lint fails in clips.ts (58:7 prefer-const pelvisYaw,
126:5 no-useless-assignment bob); tests 12/13 with the wind-up geometry test
red. Not animation defects, but they block green preflight.

Verdict: One more pass. The core machinery (run, crouch-walk, sit, catch dip,
follow-through) is sound and finite, but the release is invisible, the wind-up
geometry is broken, and the dash folds the wrong way. All are small fixes; no
rework.
