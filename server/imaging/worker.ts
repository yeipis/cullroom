import fs from 'node:fs/promises';
import { decodeImageToSharp } from './decode.js';
import { computeDHashFromSharp } from './phash.js';
import { computeQualityFromSharp } from './quality.js';
import { generateThumbnailFromSharp, generateVideoThumbnail } from './thumbs.js';

export interface WorkerInput {
  id: number;
  absPath: string;
  ext: string;
  kind: 'photo' | 'video';
  thumbPath: string;
  skipThumb?: boolean;
}

export interface WorkerOutput {
  id: number;
  width: number | null;
  height: number | null;
  phash: string | null;
  sharpness: number | null;
  brightness: number | null;
  thumbOk: boolean;
  error?: string;
}

export default async function processMediaWorker(input: WorkerInput): Promise<WorkerOutput> {
  try {
    let thumbExists = false;
    if (!input.skipThumb) {
      try {
        await fs.access(input.thumbPath);
        thumbExists = true;
      } catch {
        thumbExists = false;
      }
    }

    if (input.kind === 'video') {
      if (!input.skipThumb && !thumbExists) {
        await generateVideoThumbnail(input.absPath, input.thumbPath);
      }
      return {
        id: input.id,
        width: null,
        height: null,
        phash: null,
        sharpness: null,
        brightness: null,
        thumbOk: true,
      };
    }

    const { pipeline, width, height } = await decodeImageToSharp(input.absPath, input.ext);
    const [phash, quality] = await Promise.all([
      computeDHashFromSharp(pipeline),
      computeQualityFromSharp(pipeline),
      !input.skipThumb && !thumbExists
        ? generateThumbnailFromSharp(pipeline, input.thumbPath)
        : Promise.resolve(),
    ]);

    return {
      id: input.id,
      width: width || null,
      height: height || null,
      phash,
      sharpness: quality.sharpness,
      brightness: quality.brightness,
      thumbOk: true,
    };
  } catch (err: unknown) {
    return {
      id: input.id,
      width: null,
      height: null,
      phash: null,
      sharpness: null,
      brightness: null,
      thumbOk: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
