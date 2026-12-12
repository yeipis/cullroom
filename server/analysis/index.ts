import type { AppConfig } from '../config.js';
import type { Db, MediaRow } from '../db.js';
import { runMediaAnalysis } from '../imaging/index.js';
import type { JobContext } from '../jobs.js';
import { rebuildAlbumSuggestions } from './albums.js';
import { computeLowQualityFlags } from './lowQuality.js';
import { computeScreenshotScore } from './screenshots.js';
import { rebuildSimilarGroupsAndFlags } from './similar.js';

export interface AnalyzeSummary {
  processedMedia: number;
  failedMedia: number;
  screenshots: number;
  lowQuality: number;
  similarGroups: number;
  albumsCount: number;
}

export function recomputeRuleFlags(db: Db, config: AppConfig): { screenshots: number; lowQuality: number } {
  const rows = db.prepare(`SELECT * FROM media WHERE status = 'active'`).all() as MediaRow[];
  const upd = db.prepare(`UPDATE media SET screenshot_score = ?, flags = ? WHERE id = ?`);

  let screenshots = 0;
  let lowQuality = 0;

  const tx = db.transaction(() => {
    for (const row of rows) {
      const sScore = computeScreenshotScore(row);
      const isShot = sScore >= config.thresholds.screenshotScoreMin;
      const lqFlags = computeLowQualityFlags(row, config.thresholds, isShot);

      // Preserve existing 'similar' / 'duplicate' flags until similar/dup step updates them
      const prevFlags = JSON.parse(row.flags || '[]') as string[];
      const next = new Set<string>(
        prevFlags.filter((f) => f === 'similar' || f === 'duplicate'),
      );
      if (isShot) {
        next.add('screenshot');
        screenshots++;
      }
      for (const f of lqFlags) {
        next.add(f);
      }
      if (lqFlags.length > 0) {
        lowQuality++;
      }

      upd.run(sScore, JSON.stringify([...next]), row.id);
    }
  });
  tx();

  return { screenshots, lowQuality };
}

export async function runFullAnalysis(
  db: Db,
  config: AppConfig,
  ctx?: JobContext,
): Promise<AnalyzeSummary> {
  const mediaRes = await runMediaAnalysis(db, config, ctx);

  ctx?.setPhase('Detectando capturas y baja calidad', 1);
  const { screenshots, lowQuality } = recomputeRuleFlags(db, config);
  ctx?.setProgress(1, 1);

  ctx?.setPhase('Agrupando ráfagas y fotos similares', 1);
  const { similarGroups } = rebuildSimilarGroupsAndFlags(db, config);
  ctx?.setProgress(1, 1);

  ctx?.setPhase('Agrupando álbumes por fecha y ubicación', 1);
  const { albumsCount } = await rebuildAlbumSuggestions(db, config);
  ctx?.setProgress(1, 1);

  return {
    processedMedia: mediaRes.processed,
    failedMedia: mediaRes.failed,
    screenshots,
    lowQuality,
    similarGroups,
    albumsCount,
  };
}
