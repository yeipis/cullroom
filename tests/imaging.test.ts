import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { computeDHashFromSharp, hammingDistance } from '../server/imaging/phash.js';
import { computeQualityFromSharp } from '../server/imaging/quality.js';

async function makePatternBuffer(kind: 'gradient' | 'checker' | 'inverted'): Promise<Buffer> {
  const w = 128;
  const h = 128;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 3;
      let v = 0;
      if (kind === 'gradient') {
        v = Math.floor((x / w) * 240);
      } else if (kind === 'inverted') {
        v = 255 - Math.floor((x / w) * 240);
      } else {
        v = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0 ? 240 : 15);
      }
      raw[idx] = v;
      raw[idx + 1] = v;
      raw[idx + 2] = v;
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

describe('imaging metrics', () => {
  it('computes hammingDistance accurately', () => {
    expect(hammingDistance('0000000000000000', '0000000000000000')).toBe(0);
    expect(hammingDistance('0000000000000000', '000000000000000f')).toBe(4);
    expect(hammingDistance('ffffffffffffffff', '0000000000000000')).toBe(64);
  });

  it('produces identical dHash for resized copy and distinct dHash for inverted image', async () => {
    const gradBuf = await makePatternBuffer('gradient');
    const resizedBuf = await sharp(gradBuf).resize(64, 64).toBuffer();
    const invBuf = await makePatternBuffer('inverted');

    const h1 = await computeDHashFromSharp(sharp(gradBuf));
    const h2 = await computeDHashFromSharp(sharp(resizedBuf));
    const h3 = await computeDHashFromSharp(sharp(invBuf));

    expect(h1).toBe(h2);
    expect(hammingDistance(h1, h3)).toBeGreaterThan(20);
  });

  it('gives higher Laplacian sharpness to sharp checkerboard than blurred copy', async () => {
    const sharpBuf = await makePatternBuffer('checker');
    const blurredBuf = await sharp(sharpBuf).blur(4).toBuffer();

    const qSharp = await computeQualityFromSharp(sharp(sharpBuf));
    const qBlur = await computeQualityFromSharp(sharp(blurredBuf));

    expect(qSharp.sharpness).toBeGreaterThan(qBlur.sharpness * 3);
  });
});
