import type { Sharp } from 'sharp';

export interface QualityMetrics {
  sharpness: number;
  brightness: number;
}

/**
 * Computes mean brightness (0..255) and variance of the discrete 3x3 Laplacian
 * on a <=512px grayscale representation as a sharpness score.
 */
export async function computeQualityFromSharp(pipeline: Sharp): Promise<QualityMetrics> {
  const { data, info } = await pipeline
    .clone()
    .greyscale()
    .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const total = data.length;
  if (total === 0) {
    return { sharpness: 0, brightness: 0 };
  }

  let sumBrightness = 0;
  for (let i = 0; i < total; i++) {
    sumBrightness += data[i];
  }
  const brightness = sumBrightness / total;

  const w = info.width;
  const h = info.height;
  if (w < 3 || h < 3) {
    return { sharpness: 0, brightness };
  }

  let sumLap = 0;
  let sumLapSq = 0;
  let count = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const lap =
        data[idx - w] + data[idx + w] + data[idx - 1] + data[idx + 1] - 4 * data[idx];
      sumLap += lap;
      sumLapSq += lap * lap;
      count++;
    }
  }

  if (count === 0) {
    return { sharpness: 0, brightness };
  }

  const meanLap = sumLap / count;
  const variance = Math.max(0, sumLapSq / count - meanLap * meanLap);

  return {
    sharpness: Number(variance.toFixed(2)),
    brightness: Number(brightness.toFixed(2)),
  };
}
