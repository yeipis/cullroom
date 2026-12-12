import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';
import sharp, { type Sharp } from 'sharp';
import { decodeImageToSharp } from './decode.js';

function runFfmpegFrame(absPath: string, seekSeconds: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ffmpegPath = ffmpegStatic as unknown as string;
    if (!ffmpegPath) {
      reject(new Error('ffmpeg-static path unavailable'));
      return;
    }
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(seekSeconds),
      '-i',
      absPath,
      '-frames:v',
      '1',
      '-vf',
      'scale=320:-2',
      '-f',
      'image2pipe',
      '-vcodec',
      'png',
      '-',
    ];
    const child = execFile(
      ffmpegPath,
      args,
      { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: 15000 },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        if (!stdout || stdout.length === 0) {
          reject(new Error('Empty video frame output'));
          return;
        }
        resolve(stdout);
      },
    );
    child.stdin?.end();
  });
}

export async function generateThumbnailFromSharp(
  pipeline: Sharp,
  thumbPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(thumbPath), { recursive: true });
  await pipeline
    .clone()
    .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toFile(thumbPath);
}

export async function generatePreview(
  absPath: string,
  ext: string,
  previewPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(previewPath), { recursive: true });
  const { pipeline } = await decodeImageToSharp(absPath, ext);
  const tmpPath = `${previewPath}.${process.pid}.${Date.now()}.tmp`;
  await pipeline
    .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(tmpPath);
  await fs.rename(tmpPath, previewPath);
}

export async function generateVideoThumbnail(absPath: string, thumbPath: string): Promise<void> {
  await fs.mkdir(path.dirname(thumbPath), { recursive: true });
  let frameBuf: Buffer;
  try {
    frameBuf = await runFfmpegFrame(absPath, 0.5);
  } catch {
    frameBuf = await runFfmpegFrame(absPath, 0);
  }
  await sharp(frameBuf)
    .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toFile(thumbPath);
}
