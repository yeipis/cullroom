import type { AppConfig } from '../config.js';
import type { MediaRow } from '../db.js';

export type MediaFlag =
  | 'duplicate'
  | 'similar'
  | 'screenshot'
  | 'blurry'
  | 'dark'
  | 'overexposed'
  | 'low_res';

export function computeLowQualityFlags(
  item: Pick<MediaRow, 'kind' | 'sharpness' | 'brightness' | 'width' | 'height'>,
  thresholds: AppConfig['thresholds'],
  isScreenshot: boolean,
): MediaFlag[] {
  if (item.kind !== 'photo' || isScreenshot) return [];

  const flags: MediaFlag[] = [];
  if (item.sharpness !== null && item.sharpness < thresholds.blurSharpness) {
    flags.push('blurry');
  }
  if (item.brightness !== null && item.brightness < thresholds.minBrightness) {
    flags.push('dark');
  }
  if (item.brightness !== null && item.brightness > thresholds.maxBrightness) {
    flags.push('overexposed');
  }
  if (
    item.width &&
    item.height &&
    item.width * item.height < thresholds.minMegapixels * 1_000_000
  ) {
    flags.push('low_res');
  }
  return flags;
}
