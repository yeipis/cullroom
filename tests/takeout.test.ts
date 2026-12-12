import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigSchema, type AppConfig } from '../server/config.js';
import { openDb } from '../server/db.js';
import { findSidecarDateMs, runTakeoutImport, scanTakeout } from '../server/importTakeout.js';
import { computeFileSha256 } from '../server/scanner/hash.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('takeout importer', () => {
  it('matches normal, supplemental-metadata, and 46-char truncated sidecar JSONs, dedupes album copies, and sets mtime on import', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-takeout-'));
    tempDirs.push(base);
    const libraryRoot = path.join(base, 'library');
    const trashDir = path.join(base, 'trash');
    const dataDir = path.join(base, 'data');
    const takeoutDir = path.join(base, 'takeout');
    await fs.mkdir(libraryRoot, { recursive: true });
    await fs.mkdir(path.join(takeoutDir, 'Photos from 2021'), { recursive: true });
    await fs.mkdir(path.join(takeoutDir, 'Album Vacaciones'), { recursive: true });

    const existingImg = await sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .jpeg()
      .toBuffer();
    const newImg = await sharp({
      create: { width: 50, height: 50, channels: 3, background: { r: 220, g: 120, b: 10 } },
    })
      .jpeg()
      .toBuffer();

    // Existing photo in library
    const libPhotoPath = path.join(libraryRoot, 'already.jpg');
    await fs.writeFile(libPhotoPath, existingImg);
    const libSha = await computeFileSha256(libPhotoPath);

    // Takeout: exact copy + internal album duplicate of newImg + truncated filename sidecar
    await fs.writeFile(path.join(takeoutDir, 'Photos from 2021', 'already.jpg'), existingImg);

    const longName = 'IMG_VERY_LONG_FILENAME_FROM_GOOGLE_TAKEOUT_EXPORT_1234567890.jpg';
    const longMediaPath = path.join(takeoutDir, 'Photos from 2021', longName);
    await fs.writeFile(longMediaPath, newImg);
    // Truncated 46-char sidecar
    const truncJsonName = `${longName.slice(0, 46)}.json`;
    const takenEpochSec = Math.floor(Date.UTC(2021, 6, 15, 12, 0, 0) / 1000);
    await fs.writeFile(
      path.join(takeoutDir, 'Photos from 2021', truncJsonName),
      JSON.stringify({ photoTakenTime: { timestamp: String(takenEpochSec) } }),
    );

    // Same newImg repeated in an album folder inside Takeout
    await fs.writeFile(path.join(takeoutDir, 'Album Vacaciones', 'copy.jpg'), newImg);

    expect(await findSidecarDateMs(longMediaPath)).toBe(takenEpochSec * 1000);

    const parsed = ConfigSchema.parse({});
    const config: AppConfig = {
      ...parsed,
      libraryRoot,
      trashDir,
      dataDir,
      configPath: path.join(base, 'config.json'),
      baseDir: base,
      resolvedLibraryRoot: libraryRoot,
      resolvedTrashDir: trashDir,
      resolvedDataDir: dataDir,
    };

    const db = openDb(dataDir);
    try {
      db.prepare(
        `INSERT INTO media (rel_path, dir, name, stem, ext, kind, size, mtime, sha256, status)
         VALUES ('already.jpg', '.', 'already.jpg', 'already', '.jpg', 'photo', ?, 1000, ?, 'active')`,
      ).run(existingImg.length, libSha);

      const report = await scanTakeout(db, config, takeoutDir);
      expect(report.totalFiles).toBe(3);
      expect(report.internalDuplicatesSkipped).toBe(1);
      expect(report.exactMatches).toBe(1);
      expect(report.newFilesCount).toBe(1);

      const importRes = await runTakeoutImport(config);
      expect(importRes.imported).toBe(1);

      const destFile = path.join(libraryRoot, 'Google Fotos (Takeout)', '2021', longName);
      const destStat = await fs.stat(destFile);
      expect(Math.abs(destStat.mtimeMs - takenEpochSec * 1000)).toBeLessThan(2000);
    } finally {
      db.close();
    }
  });
});
