/**
 * Wall signs from a map file (render only). Owned by the `signs` role; the
 * game scene and the map builder both call `buildSigns`.
 *
 * Stub from the lead: returns an empty group. The signs role replaces the body
 * and keeps the signature.
 */
import * as THREE from 'three';
import type { MapDoc } from '../sim/map';

/** One mesh per sign, textured with its image, placed and turned as the map says. */
export function buildSigns(map: Pick<MapDoc, 'signs' | 'images'>): THREE.Group {
  const group = new THREE.Group();
  group.name = 'signs';
  void map;
  return group;
}
