/**
 * The character skeleton (PROJECT_PLAN.md §11.2): 15 rigid parts on pivots,
 * shared by the drawn model, the animation poses and the ragdoll. Pure data,
 * no three.js, so poses and proportions can be tested headless.
 *
 * Model space: feet at the origin, facing +x, right side at +z (the sim's yaw
 * convention). A part's pivot is its joint, in its parent's pivot space.
 *
 * Frozen contract (lead): part names, parents and the BodyType values. The
 * `model` role owns the numbers in BODY (proportions) and SOCKETS.
 */

export type PartName =
  | 'pelvis' | 'torso' | 'head'
  | 'upperArmR' | 'foreArmR' | 'handR' | 'upperArmL' | 'foreArmL' | 'handL'
  | 'thighR' | 'shinR' | 'footR' | 'thighL' | 'shinL' | 'footL';

/** Two builds, both leaning androgynous (owner, 2026-11-30). Gameplay hitboxes are the same for both. */
export type BodyType = 'fem' | 'masc';
export const BODY_TYPES: readonly BodyType[] = ['fem', 'masc'];

export type ColorKey = 'skin' | 'jersey' | 'shorts' | 'shoe';

export interface PartSpec {
  name: PartName;
  parent: PartName | null;
  /** Joint position in the parent's pivot space (metres). */
  pivot: [number, number, number];
  /** Box size (x forward, y up, z right). */
  size: [number, number, number];
  /** Box centre relative to its own pivot. */
  offset: [number, number, number];
  color: ColorKey;
}

export const PARENTS: Record<PartName, PartName | null> = {
  pelvis: null, torso: 'pelvis', head: 'torso',
  upperArmR: 'torso', foreArmR: 'upperArmR', handR: 'foreArmR',
  upperArmL: 'torso', foreArmL: 'upperArmL', handL: 'foreArmL',
  thighR: 'pelvis', shinR: 'thighR', footR: 'shinR',
  thighL: 'pelvis', shinL: 'thighL', footL: 'shinL',
};

export const PART_NAMES = Object.keys(PARENTS) as PartName[];

type Shape = Omit<PartSpec, 'name' | 'parent'>;

const MASC: Record<PartName, Shape> = {
  pelvis: { pivot: [0, 0.95, 0], size: [0.23, 0.2, 0.34], offset: [0, 0.05, 0], color: 'shorts' },
  torso: { pivot: [0, 0.12, 0], size: [0.25, 0.5, 0.44], offset: [0, 0.25, 0], color: 'jersey' },
  head: { pivot: [0, 0.52, 0], size: [0.26, 0.28, 0.25], offset: [0, 0.14, 0], color: 'skin' },
  upperArmR: { pivot: [0, 0.45, 0.28], size: [0.115, 0.3, 0.115], offset: [0, -0.15, 0], color: 'jersey' },
  foreArmR: { pivot: [0, -0.3, 0], size: [0.1, 0.27, 0.1], offset: [0, -0.135, 0], color: 'skin' },
  handR: { pivot: [0, -0.27, 0], size: [0.09, 0.09, 0.04], offset: [0, -0.045, 0], color: 'skin' },
  upperArmL: { pivot: [0, 0.45, -0.28], size: [0.115, 0.3, 0.115], offset: [0, -0.15, 0], color: 'jersey' },
  foreArmL: { pivot: [0, -0.3, 0], size: [0.1, 0.27, 0.1], offset: [0, -0.135, 0], color: 'skin' },
  handL: { pivot: [0, -0.27, 0], size: [0.09, 0.09, 0.04], offset: [0, -0.045, 0], color: 'skin' },
  thighR: { pivot: [0, -0.02, 0.1], size: [0.16, 0.44, 0.15], offset: [0, -0.22, 0], color: 'shorts' },
  shinR: { pivot: [0, -0.44, 0], size: [0.13, 0.42, 0.13], offset: [0, -0.21, 0], color: 'skin' },
  footR: { pivot: [0, -0.43, 0], size: [0.24, 0.08, 0.13], offset: [0.06, -0.02, 0], color: 'shoe' },
  thighL: { pivot: [0, -0.02, -0.1], size: [0.16, 0.44, 0.15], offset: [0, -0.22, 0], color: 'shorts' },
  shinL: { pivot: [0, -0.44, 0], size: [0.13, 0.42, 0.13], offset: [0, -0.21, 0], color: 'skin' },
  footL: { pivot: [0, -0.43, 0], size: [0.24, 0.08, 0.13], offset: [0.06, -0.02, 0], color: 'shoe' },
};

/** Starting point from the lead: the same frame, narrower shoulders, slightly wider hips. The model role refines it. */
const FEM: Record<PartName, Shape> = {
  ...MASC,
  pelvis: { ...MASC.pelvis, pivot: [0, 0.93, 0], size: [0.22, 0.2, 0.38] },
  torso: { ...MASC.torso, size: [0.23, 0.5, 0.39] },
  upperArmR: { ...MASC.upperArmR, pivot: [0, 0.45, 0.25], size: [0.1, 0.3, 0.1] },
  upperArmL: { ...MASC.upperArmL, pivot: [0, 0.45, -0.25], size: [0.1, 0.3, 0.1] },
  head: { ...MASC.head, size: [0.25, 0.28, 0.23] },
  thighR: { ...MASC.thighR, pivot: [0, -0.02, 0.11], size: [0.15, 0.44, 0.14] },
  thighL: { ...MASC.thighL, pivot: [0, -0.02, -0.11], size: [0.15, 0.44, 0.14] },
};

export const BODY: Record<BodyType, Record<PartName, Shape>> = { fem: FEM, masc: MASC };

/** Part specs in parent-first order (a parent always comes before its children). */
export function partSpecs(body: BodyType): PartSpec[] {
  return PART_NAMES.map((name) => ({ name, parent: PARENTS[name], ...BODY[body][name] }));
}

/**
 * Attachment points for cosmetic items (§6.3): which part an item hangs from
 * and where, in that part's pivot space. Items never change hitboxes.
 */
export type SocketName = 'headTop' | 'face' | 'back' | 'wristR' | 'wristL' | 'ankleR' | 'ankleL';
export interface Socket { part: PartName; pos: [number, number, number] }
export const SOCKETS: Record<BodyType, Record<SocketName, Socket>> = {
  masc: {
    headTop: { part: 'head', pos: [0, 0.28, 0] },
    face: { part: 'head', pos: [0.13, 0.14, 0] },
    back: { part: 'torso', pos: [-0.13, 0.3, 0] },
    wristR: { part: 'foreArmR', pos: [0, -0.25, 0] },
    wristL: { part: 'foreArmL', pos: [0, -0.25, 0] },
    ankleR: { part: 'shinR', pos: [0, -0.4, 0] },
    ankleL: { part: 'shinL', pos: [0, -0.4, 0] },
  },
  fem: {
    headTop: { part: 'head', pos: [0, 0.28, 0] },
    face: { part: 'head', pos: [0.13, 0.14, 0] },
    back: { part: 'torso', pos: [-0.125, 0.3, 0] },
    wristR: { part: 'foreArmR', pos: [0, -0.25, 0] },
    wristL: { part: 'foreArmL', pos: [0, -0.25, 0] },
    ankleR: { part: 'shinR', pos: [0, -0.4, 0] },
    ankleL: { part: 'shinL', pos: [0, -0.4, 0] },
  },
};
