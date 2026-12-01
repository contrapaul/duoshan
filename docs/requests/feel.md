# Feel role proposal: sim feel tuning

Cosmetic camera work shipped in `src/render/camfeel.ts`. This is a proposal
for the lead to apply in `src/sim/tuning.ts` (not applied by feel).

- Split groundAccel into accel 60 and decel 60 for speeding up and stopping.
  One value of 40 makes the 0 to 4.5 snap feel artificial and slows stops;
  the instant snap is the worst feel offender. Honest numbers: run accel is
  the whole game. Keep low enough to feel weighty (~0.2 s to full speed).
- Run speed 4.5 to 5.0. Run feels slow next to sprint 7.0 (ratio 1.55, not
  1.25). +0.5 reads as "fast" without breaking slide trigger (6.0 trip
  threshold).
- Separate accel (e.g. 60) and decel (e.g. 70) so decelerating stops feel
  intentional, not instant. If one value must stay, raise it to 70.
- airControl 0.3 is fine; do not raise it, air time should stay short.

Deliberately NOT proposed: raising sprint speed. 7.0 is already a big jump
from run; feel should live in the camera, not in a bigger number.
