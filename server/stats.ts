import { getDuplicateGroups } from './analysis/duplicates.js';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';

function parseFlags(flagsJson: string): string[] {
  try {
    return JSON.parse(flagsJson || '[]') as string[];
  } catch {
    return [];
  }
}

export interface LibraryStats {
  totalMedia: number;
  totalPhotos: number;
  totalVideos: number;
  totalBytes: number;
  analyzedCount: number;
  pendingAnalyzeCount: number;
  unreviewedCount: number;
  duplicateGroups: number;
  duplicateExtraFiles: number;
  duplicateReclaimableBytes: number;
  similarGroups: number;
  similarDiscardCount: number;
  screenshotsCount: number;
  lowQualityCount: number;
  recommendedCount: number;
  trashCount: number;
  trashBytes: number;
  albumsCount: number;
  undoAvailable: boolean;
  folders: Array<{ dir: string; count: number }>;
}

export function computeLibraryStats(
  db: Db,
  config: AppConfig,
  undoAvailable: boolean,
): LibraryStats {
  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS totalMedia,
         COALESCE(SUM(CASE WHEN kind = 'photo' THEN 1 ELSE 0 END), 0) AS totalPhotos,
         COALESCE(SUM(CASE WHEN kind = 'video' THEN 1 ELSE 0 END), 0) AS totalVideos,
         COALESCE(SUM(size), 0) AS totalBytes,
         COALESCE(SUM(CASE WHEN analyzed_version >= 1 THEN 1 ELSE 0 END), 0) AS analyzedCount,
         COALESCE(SUM(CASE WHEN analyzed_version < 1 THEN 1 ELSE 0 END), 0) AS pendingAnalyzeCount,
         COALESCE(SUM(CASE WHEN decision IS NULL THEN 1 ELSE 0 END), 0) AS unreviewedCount
       FROM media
       WHERE status = 'active'`,
    )
    .get() as Record<string, number | null>;

  const dupGroups = getDuplicateGroups(db, config.folderPriority);
  const duplicateExtraFiles = dupGroups.reduce((acc, g) => acc + (g.items.length - 1), 0);
  const duplicateReclaimableBytes = dupGroups.reduce((acc, g) => acc + g.reclaimableBytes, 0);

  const activeRows = db
    .prepare(`SELECT flags FROM media WHERE status = 'active'`)
    .all() as Array<{ flags: string }>;

  let screenshotsCount = 0;
  let lowQualityCount = 0;
  let similarDiscardCount = 0;
  let recommendedCount = 0;

  for (const r of activeRows) {
    const fl = parseFlags(r.flags);
    const isShot = fl.includes('screenshot');
    const isLq =
      fl.includes('blurry') ||
      fl.includes('dark') ||
      fl.includes('overexposed') ||
      fl.includes('low_res');
    const isSim = fl.includes('similar');
    if (isShot) screenshotsCount++;
    if (isLq) lowQualityCount++;
    if (isSim) similarDiscardCount++;
    if (isShot || isLq || isSim) recommendedCount++;
  }

  const simGroupRow = db
    .prepare(`SELECT COUNT(DISTINCT group_id) AS c FROM similar_groups`)
    .get() as { c: number | null };

  const trashStats = db
    .prepare(
      `SELECT COUNT(*) AS trashCount, COALESCE(SUM(m.size), 0) AS trashBytes
       FROM trash t
       JOIN media m ON m.id = t.media_id`,
    )
    .get() as { trashCount: number | null; trashBytes: number | null };

  const albumsRow = db
    .prepare(`SELECT COUNT(*) AS c FROM albums WHERE status != 'dismissed'`)
    .get() as { c: number | null };

  const folders = db
    .prepare(
      `SELECT dir, COUNT(*) AS count
       FROM media
       WHERE status = 'active'
       GROUP BY dir
       ORDER BY count DESC`,
    )
    .all() as Array<{ dir: string; count: number }>;

  return {
    totalMedia: Number(totals.totalMedia ?? 0),
    totalPhotos: Number(totals.totalPhotos ?? 0),
    totalVideos: Number(totals.totalVideos ?? 0),
    totalBytes: Number(totals.totalBytes ?? 0),
    analyzedCount: Number(totals.analyzedCount ?? 0),
    pendingAnalyzeCount: Number(totals.pendingAnalyzeCount ?? 0),
    unreviewedCount: Number(totals.unreviewedCount ?? 0),
    duplicateGroups: dupGroups.length,
    duplicateExtraFiles,
    duplicateReclaimableBytes,
    similarGroups: Number(simGroupRow.c ?? 0),
    similarDiscardCount,
    screenshotsCount,
    lowQualityCount,
    recommendedCount,
    trashCount: Number(trashStats.trashCount ?? 0),
    trashBytes: Number(trashStats.trashBytes ?? 0),
    albumsCount: Number(albumsRow.c ?? 0),
    undoAvailable,
    folders,
  };
}
