/**
 * Turning a picture file into a sign image for a map (browser only). Owned by
 * the `signs` role; the map builder calls it from its sign inspector.
 *
 * Stub from the lead: reads the file as-is. The signs role replaces the body
 * (scale down to SIGN_MAX_PX on the longer side, re-encode, enforce
 * MAP_LIMITS.imageChars) and keeps the signatures.
 */

/** Longest side of a sign picture after scaling, in pixels. */
export const SIGN_MAX_PX = 1024;

/** A png, jpeg or webp data URL that `validateMap` accepts, or an Error saying why not. */
export async function imageFileToDataUrl(file: File): Promise<string> {
  return await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('could not read the file'));
    r.readAsDataURL(file);
  });
}
