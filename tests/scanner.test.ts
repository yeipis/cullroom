import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigSchema, type AppConfig } from '../server/config.js';
import { openDb } from '../server/db.js';
import { runScan } from '../server/scanner/index.js';
import { walkLibraryFiles } from '../server/scanner/walk.js';

const tempDirs: string[] = [];

async function makeTempEnv() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-scan-'));
  tempDirs.push(base);
  const libraryRoot = path.join(base, 'library');
  const trashDir = path.join(base, 'trash');
  const dataDir = path.join(base, 'data');
  await fs.mkdir(libraryRoot, { recursive: true });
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
  return { base, libraryRoot, dataDir, config };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('scanner', () => {
  it('filters hidden/system files, hashes only size-matching candidates, pairs Live Photos, and rescans incrementally', async () => {
    const { libraryRoot, dataDir, config } = await makeTempEnv();

    // Ignored files
    await fs.writeFile(path.join(libraryRoot, 'desktop.ini'), 'ignored');
    await fs.writeFile(path.join(libraryRoot, 'photo.jpg.tmp.drivedownload'), 'ignored');
    await fs.writeFile(path.join(libraryRoot, 'meta.json'), '{}');
    await fs.mkdir(path.join(libraryRoot, '.hidden'), { recursive: true });
    await fs.writeFile(path.join(libraryRoot, '.hidden', 'secret.jpg'), 'ignored');

    // Two identical JPGs of same size, one unique JPG of different size
    const imgBuf1 = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 30, b: 30 } },
    })
      .jpeg()
      .toBuffer();
    const imgBuf2 = await sharp({
      create: { width: 120, height: 90, channels: 3, background: { r: 20, g: 180, b: 90 } },
    })
      .jpeg()
      .toBuffer();

    await fs.mkdir(path.join(libraryRoot, 'iPhone', 'De mi cámara'), { recursive: true });
    await fs.mkdir(path.join(libraryRoot, 'iPhone', 'Recientes'), { recursive: true });
    await fs.mkdir(path.join(libraryRoot, 'iPhone', 'Live Photos'), { recursive: true });

    await fs.writeFile(path.join(libraryRoot, 'iPhone', 'De mi cámara', 'IMG_0001.JPG'), imgBuf1);
    await fs.writeFile(path.join(libraryRoot, 'iPhone', 'Recientes', 'IMG_0001.JPG'), imgBuf1);
    await fs.writeFile(path.join(libraryRoot, 'iPhone', 'Recientes', 'IMG_0002.JPG'), imgBuf2);

    // Live Photo pair in same directory with same stem
    await fs.writeFile(path.join(libraryRoot, 'iPhone', 'Live Photos', 'IMG_9000.JPG'), imgBuf2);
    await fs.writeFile(
      path.join(libraryRoot, 'iPhone', 'Live Photos', 'IMG_9000.MOV'),
      Buffer.from('fake-mov-data-different-size-12345'),
    );

    const walked = await walkLibraryFiles(libraryRoot);
    expect(walked).toHaveLength(5);

    const db = openDb(dataDir);
    try {
      const res1 = await runScan(db, config);
      expect(res1.totalSeen).toBe(5);
      expect(res1.added).toBe(5);
      expect(res1.livePairs).toBe(1);

      // Size-grouped sha256: unique MOV (34 bytes) should NOT be hashed
      const movRow = db
        .prepare(`SELECT sha256, live_pair_id FROM media WHERE name = 'IMG_9000.MOV'`)
        .get() as { sha256: string | null; live_pair_id: number | null };
      expect(movRow.sha256).toBeNull();
      expect(movRow.live_pair_id).not.toBeNull();

      const dupRows = db
        .prepare(`SELECT sha256 FROM media WHERE name = 'IMG_0001.JPG'`)
        .all() as Array<{ sha256: string | null }>;
      expect(dupRows).toHaveLength(2);
      expect(dupRows[0].sha256).toBeTruthy();
      expect(dupRows[0].sha256).toBe(dupRows[1].sha256);

      // Incremental rescan after deleting IMG_0002.JPG
      await fs.unlink(path.join(libraryRoot, 'iPhone', 'Recientes', 'IMG_0002.JPG'));
      const res2 = await runScan(db, config);
      expect(res2.unchanged).toBe(4);
      expect(res2.missing).toBe(1);
    } finally {
      db.close();
    }
  });
});
