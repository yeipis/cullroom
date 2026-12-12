import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import exifr from 'exifr';
import ffprobeStatic from 'ffprobe-static';

const execFileAsync = promisify(execFile);

export interface ExtractedMetadata {
  takenAt: number;
  hasExifDate: boolean;
  lat: number | null;
  lon: number | null;
  width: number | null;
  height: number | null;
  make: string | null;
  model: string | null;
  duration: number | null;
  orientation: number;
}

export async function withFileRetry<T>(fn: () => Promise<T>, retries = 3): Promise<T> {
  const delays = [100, 250, 600];
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if ((code === 'EBUSY' || code === 'EPERM') && i < retries) {
        await new Promise((r) => setTimeout(r, delays[i] ?? 500));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function parseDateVal(val: unknown): number | null {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.getTime();
  }
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

function parseOrientation(val: unknown): number {
  if (typeof val === 'number' && val >= 1 && val <= 8) return val;
  return 1;
}

export async function extractPhotoMetadata(
  absPath: string,
  fallbackMtime: number,
): Promise<ExtractedMetadata> {
  try {
    const data = await withFileRetry(() =>
      exifr.parse(absPath, {
        tiff: true,
        exif: true,
        gps: true,
        translateKeys: true,
        translateValues: false,
      }),
    );

    if (!data || typeof data !== 'object') {
      return {
        takenAt: fallbackMtime,
        hasExifDate: false,
        lat: null,
        lon: null,
        width: null,
        height: null,
        make: null,
        model: null,
        duration: null,
        orientation: 1,
      };
    }

    const exifDate =
      parseDateVal(data.DateTimeOriginal) ??
      parseDateVal(data.CreateDate) ??
      parseDateVal(data.MediaCreateDate);

    const orientation = parseOrientation(data.Orientation);
    let width =
      typeof data.ExifImageWidth === 'number'
        ? data.ExifImageWidth
        : typeof data.ImageWidth === 'number'
          ? data.ImageWidth
          : null;
    let height =
      typeof data.ExifImageHeight === 'number'
        ? data.ExifImageHeight
        : typeof data.ImageHeight === 'number'
          ? data.ImageHeight
          : null;

    if (orientation >= 5 && orientation <= 8 && width && height) {
      [width, height] = [height, width];
    }

    const lat = typeof data.latitude === 'number' && Number.isFinite(data.latitude) ? data.latitude : null;
    const lon = typeof data.longitude === 'number' && Number.isFinite(data.longitude) ? data.longitude : null;

    return {
      takenAt: exifDate ?? fallbackMtime,
      hasExifDate: exifDate !== null,
      lat,
      lon,
      width,
      height,
      make: typeof data.Make === 'string' ? data.Make.trim() || null : null,
      model: typeof data.Model === 'string' ? data.Model.trim() || null : null,
      duration: null,
      orientation,
    };
  } catch {
    return {
      takenAt: fallbackMtime,
      hasExifDate: false,
      lat: null,
      lon: null,
      width: null,
      height: null,
      make: null,
      model: null,
      duration: null,
      orientation: 1,
    };
  }
}

function parseIso6709(tag: string | undefined): { lat: number; lon: number } | null {
  if (!tag) return null;
  const m = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(tag.trim());
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat === 0 && lon === 0) return null;
  return { lat, lon };
}

export async function extractVideoMetadata(
  absPath: string,
  fallbackMtime: number,
): Promise<ExtractedMetadata> {
  try {
    await withFileRetry(() => fs.access(absPath));
    const { stdout } = await execFileAsync(
      ffprobeStatic.path,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', absPath],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 },
    );
    const info = JSON.parse(stdout) as {
      format?: { duration?: string; tags?: Record<string, string> };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        tags?: Record<string, string>;
        side_data_list?: Array<{ rotation?: number }>;
      }>;
    };

    const videoStream = info.streams?.find((s) => s.codec_type === 'video');
    let width = typeof videoStream?.width === 'number' ? videoStream.width : null;
    let height = typeof videoStream?.height === 'number' ? videoStream.height : null;

    const rot =
      Number(videoStream?.tags?.rotate ?? 0) ||
      Number(videoStream?.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation ?? 0);
    if (Math.abs(rot) % 180 === 90 && width && height) {
      [width, height] = [height, width];
    }

    const durNum = info.format?.duration ? Number(info.format.duration) : NaN;
    const duration = Number.isFinite(durNum) ? durNum : null;

    const creationStr =
      info.format?.tags?.creation_time ??
      videoStream?.tags?.creation_time;
    const creationMs = parseDateVal(creationStr);

    const loc = parseIso6709(info.format?.tags?.['com.apple.quicktime.location.ISO6709']);

    return {
      takenAt: creationMs ?? fallbackMtime,
      hasExifDate: creationMs !== null,
      lat: loc?.lat ?? null,
      lon: loc?.lon ?? null,
      width,
      height,
      make: info.format?.tags?.['com.apple.quicktime.make'] ?? null,
      model: info.format?.tags?.['com.apple.quicktime.model'] ?? null,
      duration,
      orientation: 1,
    };
  } catch {
    return {
      takenAt: fallbackMtime,
      hasExifDate: false,
      lat: null,
      lon: null,
      width: null,
      height: null,
      make: null,
      model: null,
      duration: null,
      orientation: 1,
    };
  }
}
