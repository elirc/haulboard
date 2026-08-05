import { MAX_PROOF_FILE_BYTES } from '@haulboard/contracts';
import { RequestError } from '../../api/client';

/** Enough to read a house number or a label. */
const LONGEST_SIDE = 1600;

/** Smaller in the same shape, never larger. */
export function fitWithin(longest: number, width: number, height: number): [number, number] {
  const scale = Math.min(1, longest / Math.max(width, height));
  return [Math.round(width * scale), Math.round(height * scale)];
}

/**
 * Phones take photos of 3 to 12 MB, which is a lot over a weak connection. A smaller copy
 * also leaves out the location that phones save with a photo.
 */
export async function preparePhoto(photo: File): Promise<Blob> {
  const ready = (await shrink(photo)) ?? photo;
  if (ready.size <= MAX_PROOF_FILE_BYTES) return ready;
  throw new RequestError(
    'This photo is too large. Take another one, or ask for a signature.',
    413,
    'too_large',
  );
}

/** Null when this browser cannot do it. */
async function shrink(photo: File): Promise<Blob | null> {
  try {
    const picture = await createImageBitmap(photo);
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = fitWithin(LONGEST_SIDE, picture.width, picture.height);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  } catch {
    return null;
  }
}
