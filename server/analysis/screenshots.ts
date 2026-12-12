import type { MediaRow } from '../db.js';

const IPHONE_SCREEN_DIMS: Array<[number, number]> = [
  [640, 1136],
  [750, 1334],
  [828, 1792],
  [1080, 1920],
  [1125, 2436],
  [1170, 2532],
  [1179, 2556],
  [1206, 2622],
  [1242, 2208],
  [1242, 2688],
  [1284, 2778],
  [1290, 2796],
  [1320, 2868],
];

function isIphoneScreenSize(width: number | null, height: number | null): boolean {
  if (!width || !height) return false;
  const minDim = Math.min(width, height);
  const maxDim = Math.max(width, height);
  return IPHONE_SCREEN_DIMS.some(([w, h]) => w === minDim && h === maxDim);
}

export function computeScreenshotScore(
  item: Pick<MediaRow, 'dir' | 'name' | 'ext' | 'kind' | 'make' | 'model' | 'width' | 'height'>,
): number {
  let score = 0;
  const pathText = `${item.dir}/${item.name}`.toLowerCase();

  if (/captura|screenshot|grabaciones de pantalla|screen.?recording/i.test(pathText)) {
    score += 2;
  }

  if (item.kind === 'photo') {
    if (item.ext.toLowerCase() === '.png') {
      score += 1;
    }
    if (!item.make && !item.model) {
      score += 1;
    }
    if (isIphoneScreenSize(item.width, item.height)) {
      score += 2;
    }
  } else if (item.kind === 'video') {
    if (!item.make && !item.model && /grabaciones de pantalla|screen.?recording/i.test(pathText)) {
      score += 1;
    }
  }

  return score;
}
