import type { Sharp } from 'sharp';

const NIBBLE_POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/**
 * Computes a 64-bit difference hash (dHash) over a 9x8 grayscale downsample.
 * Returns a 16-character lowercase hex string.
 */
export async function computeDHashFromSharp(pipeline: Sharp): Promise<string> {
  const { data } = await pipeline
    .clone()
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const bytes = Buffer.alloc(8);
  let bitIdx = 0;
  for (let y = 0; y < 8; y++) {
    const rowOffset = y * 9;
    for (let x = 0; x < 8; x++) {
      if (data[rowOffset + x] > data[rowOffset + x + 1]) {
        bytes[bitIdx >> 3] |= 1 << (7 - (bitIdx & 7));
      }
      bitIdx++;
    }
  }
  return bytes.toString('hex');
}

export function hammingDistance(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const na = Number.parseInt(a[i], 16);
    const nb = Number.parseInt(b[i], 16);
    if (Number.isNaN(na) || Number.isNaN(nb)) return 64;
    dist += NIBBLE_POPCOUNT[na ^ nb];
  }
  return dist;
}
