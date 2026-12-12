import fs from 'node:fs/promises';
import exifr from 'exifr';
import heicDecodeMod from 'heic-decode';
import sharp, { type Sharp } from 'sharp';
import { withFileRetry } from '../scanner/metadata.js';

const heicDecode =
  (heicDecodeMod as unknown as { default?: typeof heicDecodeMod }).default ?? heicDecodeMod;

export function applyExifOrientation(pipeline: Sharp, orientation: number): Sharp {
  switch (orientation) {
    case 2:
      return pipeline.flop();
    case 3:
      return pipeline.rotate(180);
    case 4:
      return pipeline.flip();
    case 5:
      return pipeline.rotate(90).flop();
    case 6:
      return pipeline.rotate(90);
    case 7:
      return pipeline.rotate(270).flop();
    case 8:
      return pipeline.rotate(270);
    default:
      return pipeline;
  }
}

export interface DecodedImage {
  pipeline: Sharp;
  width: number;
  height: number;
}

export async function decodeImageToSharp(absPath: string, ext: string): Promise<DecodedImage> {
  const lower = ext.toLowerCase();
  const buf = await withFileRetry(() => fs.readFile(absPath));

  if (lower === '.heic' || lower === '.heif') {
    const orientation = (await exifr.orientation(buf).catch(() => 1)) ?? 1;
    const decoded = await heicDecode({ buffer: buf });
    const rawBuf = Buffer.from(
      decoded.data.buffer,
      decoded.data.byteOffset,
      decoded.data.byteLength,
    );
    let pipeline = sharp(rawBuf, {
      raw: {
        width: decoded.width,
        height: decoded.height,
        channels: 4,
      },
    });
    pipeline = applyExifOrientation(pipeline, orientation);
    const swapped = orientation >= 5 && orientation <= 8;
    return {
      pipeline,
      width: swapped ? decoded.height : decoded.width,
      height: swapped ? decoded.width : decoded.height,
    };
  }

  const base = sharp(buf, { failOn: 'none' });
  const meta = await base.metadata();
  const orientation = meta.orientation ?? 1;
  const swapped = orientation >= 5 && orientation <= 8;
  const rawW = meta.width ?? 0;
  const rawH = meta.height ?? 0;
  return {
    pipeline: sharp(buf, { failOn: 'none' }).rotate(),
    width: swapped ? rawH : rawW,
    height: swapped ? rawW : rawH,
  };
}
