import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type AppConfig, ConfigSchema } from '../server/config.js';
import { openDb } from '../server/db.js';
import { computeLibraryStats } from '../server/stats.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('empty DB stats', () => {
  it('returns 0 (never null) for all numeric fields on an empty database', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-empty-stats-'));
    tempDirs.push(base);
    const parsed = ConfigSchema.parse({});
    const config: AppConfig = {
      ...parsed,
      libraryRoot: path.join(base, 'library'),
      trashDir: path.join(base, 'trash'),
      dataDir: path.join(base, 'data'),
      configPath: path.join(base, 'config.json'),
      baseDir: base,
      resolvedLibraryRoot: path.join(base, 'library'),
      resolvedTrashDir: path.join(base, 'trash'),
      resolvedDataDir: path.join(base, 'data'),
    };

    const db = openDb(config.resolvedDataDir);
    try {
      const stats = computeLibraryStats(db, config, false);
      expect(stats.totalMedia).toBe(0);
      expect(stats.totalPhotos).toBe(0);
      expect(stats.totalVideos).toBe(0);
      expect(stats.totalBytes).toBe(0);
      expect(stats.analyzedCount).toBe(0);
      expect(stats.pendingAnalyzeCount).toBe(0);
      expect(stats.unreviewedCount).toBe(0);
      expect(stats.duplicateGroups).toBe(0);
      expect(stats.duplicateExtraFiles).toBe(0);
      expect(stats.duplicateReclaimableBytes).toBe(0);
      expect(stats.similarGroups).toBe(0);
      expect(stats.similarDiscardCount).toBe(0);
      expect(stats.screenshotsCount).toBe(0);
      expect(stats.lowQualityCount).toBe(0);
      expect(stats.recommendedCount).toBe(0);
      expect(stats.trashCount).toBe(0);
      expect(stats.trashBytes).toBe(0);
      expect(stats.albumsCount).toBe(0);
      expect(stats.undoAvailable).toBe(false);
      expect(stats.folders).toEqual([]);
    } finally {
      db.close();
    }
  });
});
