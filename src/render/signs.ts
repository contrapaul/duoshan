/**
 * Wall signs from a map file (render only). Owned by the `signs` role; the
 * game scene and the map builder both call `buildSigns`.
 */
import * as THREE from 'three';
import type { MapDoc, SignDef } from '../sim/map';
import { MAP_LIMITS } from '../sim/map';

const GREY = new THREE.Color(0x9a9a9a);

function buildSign(sign: SignDef, images: Record<string, string>): THREE.Mesh | null {
  const url = images[sign.image];
  if (typeof url !== 'string') return null;
  const geo = new THREE.PlaneGeometry(sign.width, sign.height);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.FrontSide });
  if (typeof Image !== 'undefined') {
    const tex = new THREE.Texture(new Image());
    tex.colorSpace = THREE.SRGBColorSpace;
    const img = tex.image as HTMLImageElement;
    img.onload = () => {
      tex.needsUpdate = true;
      mat.map = tex;
      mat.color = new THREE.Color(0xffffff);
      mat.needsUpdate = true;
    };
    img.src = url;
    mat.color = GREY;
  } else {
    mat.color = GREY;
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(sign.x, sign.y, sign.z);
  mesh.rotation.y = sign.yaw + Math.PI / 2;
  mesh.name = `sign:${sign.id}`;
  return mesh;
}

/** One mesh per sign, textured with its image, placed and turned as the map says. */
export function buildSigns(map: Pick<MapDoc, 'signs' | 'images'>): THREE.Group {
  const group = new THREE.Group();
  group.name = 'signs';
  for (const s of map.signs.slice(0, MAP_LIMITS.signs)) {
    const mesh = buildSign(s, map.images);
    if (mesh) group.add(mesh);
  }
  return group;
}
