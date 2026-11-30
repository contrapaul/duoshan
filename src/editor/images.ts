/**
 * Turning a picture file into a sign image for a map (browser only). Owned by
 * the `signs` role; the map builder calls it from its sign inspector.
 */
import { MAP_LIMITS } from '../sim/map';

/** Longest side of a sign picture after scaling, in pixels. */
export const SIGN_MAX_PX = 1024;

/** Webp quality ladder, best first. Pure so tests can pin it. */
export function qualityLadder(): number[] {
  return [0.85, 0.7, 0.55, 0.4];
}

/** Scale (width, height) down so the longer side is at most maxPx. Pure. */
export function fitSize(width: number, height: number, maxPx: number): { width: number; height: number } {
  if (width <= 0 || height <= 0 || maxPx <= 0) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const scale = Math.min(1, maxPx / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A png, jpeg or webp data URL that `validateMap` accepts, or an Error saying why not. */
export async function imageFileToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('This is not a picture file.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = fitSize(bitmap.width, bitmap.height, SIGN_MAX_PX);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('could not draw the picture');
    ctx.drawImage(bitmap, 0, 0, width, height);
    // Safari cannot encode webp and silently returns png, which ignores quality: use jpeg there.
    const webp = canvas.toDataURL('image/webp', 0.85).startsWith('data:image/webp');
    const type = webp ? 'image/webp' : 'image/jpeg';
    for (const q of qualityLadder()) {
      const url = canvas.toDataURL(type, q);
      if (url.length <= MAP_LIMITS.imageChars) return url;
    }
    throw new Error('This picture is too big even after shrinking it.');
  } finally {
    bitmap.close();
  }
}
