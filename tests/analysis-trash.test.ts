import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clusterAlbumEvents } from '../server/analysis/albums.js';
import { chooseKeeper } from '../server/analysis/duplicates.js';
import { computeScreenshotScore } from '../server/analysis/screenshots.js';
import { buildSimilarGroups } from '../server/analysis/similar.js';
import { ConfigSchema, type AppConfig } from '../server/config.js';
import { openDb, type MediaRow } from '../server/db.js';
import { moveToTrash, restoreFromTrash } from '../server/trash.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function fakeRow(overrides: Partial<MediaRow>): MediaRow {
  return {
    id: 1,
    rel_path: 'dir/file.jpg',
    dir: 'dir',
    name: 'file.jpg',
    stem: 'file',
    ext: '.jpg',
    kind: 'photo',
    size: 1000,
    mtime: 1000,
    sha256: null,
    taken_at: 1000,
    lat: null,
    lon: null,
    width: 4032,
    height: 3024,
    make: 'Apple',
    model: 'iPhone 15',
    duration: null,
    live_pair_id: null,
    phash: null,
    sharpness: 100,
    brightness: 120,
    screenshot_score: 0,
    flags: '[]',
    status: 'active',
    decision: null,
    reviewed_at: null,
    analyzed_version: 1,
    ...overrides,
  };
}

describe('analysis and two-stage trash', () => {
  it('chooses keeper prioritizing event folders > De mi cámara > Grabaciones de pantalla > Vídeos > Recientes', () => {
    const priority = ConfigSchema.parse({}).folderPriority;

    const inRecientes = fakeRow({ id: 1, dir: 'iPhone/Recientes', rel_path: 'iPhone/Recientes/IMG_1.JPG' });
    const inCamera = fakeRow({ id: 2, dir: 'iPhone/De mi cámara', rel_path: 'iPhone/De mi cámara/IMG_1.JPG' });
    const inEvent = fakeRow({ id: 3, dir: 'Viajes/Verano 2026', rel_path: 'Viajes/Verano 2026/IMG_1.JPG' });
    const inVideos = fakeRow({ id: 4, kind: 'video', dir: 'iPhone/Vídeos', rel_path: 'iPhone/Vídeos/IMG_2.MOV' });
    const inScreenRec = fakeRow({ id: 5, kind: 'video', dir: 'iPhone/Grabaciones de pantalla', rel_path: 'iPhone/Grabaciones de pantalla/IMG_2.MOV' });
    const camVideo = fakeRow({ id: 6, kind: 'video', dir: 'iPhone/De mi cámara', rel_path: 'iPhone/De mi cámara/IMG_2.MOV' });

    expect(chooseKeeper([inRecientes, inCamera], priority).id).toBe(2);
    expect(chooseKeeper([inRecientes, inCamera, inEvent], priority).id).toBe(3);
    expect(chooseKeeper([inVideos, inScreenRec], priority).id).toBe(5);
    expect(chooseKeeper([inVideos, camVideo], priority).id).toBe(6);
  });

  it('groups similar bursts by union-find and picks sharpest best item', () => {
    const a = fakeRow({ id: 1, taken_at: 1000, phash: '0000000000000000', sharpness: 40 });
    const b = fakeRow({ id: 2, taken_at: 5000, phash: '0000000000000003', sharpness: 180 });
    const c = fakeRow({ id: 3, taken_at: 999_000_000, phash: 'ffffffffffffffff', sharpness: 90 });

    const groups = buildSimilarGroups([a, b, c], {
      burstWindowSeconds: 120,
      burstHammingMax: 10,
      globalSimilarHammingMax: 4,
    });

    expect(groups).toHaveLength(1);
    expect(groups[0].bestId).toBe(2);
    expect(groups[0].items.map((x) => x.id).sort()).toEqual([1, 2]);
  });

  it('scores iPhone screenshots accurately without flagging normal camera photos', () => {
    const shot = fakeRow({
      dir: 'iPhone/Capturas',
      name: 'IMG_100.PNG',
      ext: '.png',
      make: null,
      model: null,
      width: 1179,
      height: 2556,
    });
    const camera = fakeRow({
      dir: 'iPhone/De mi cámara',
      name: 'IMG_101.HEIC',
      ext: '.heic',
      make: 'Apple',
      model: 'iPhone 15 Pro',
      width: 4032,
      height: 3024,
    });

    expect(computeScreenshotScore(shot)).toBeGreaterThanOrEqual(3);
    expect(computeScreenshotScore(camera)).toBeLessThan(3);
  });

  it('moves and restores Live Photo pairs atomically in two-stage trash', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-trash-'));
    tempDirs.push(base);
    const libraryRoot = path.join(base, 'library');
    const trashDir = path.join(base, 'trash');
    const dataDir = path.join(base, 'data');
    await fs.mkdir(path.join(libraryRoot, 'Live Photos'), { recursive: true });

    const heicPath = path.join(libraryRoot, 'Live Photos', 'IMG_55.HEIC');
    const movPath = path.join(libraryRoot, 'Live Photos', 'IMG_55.MOV');
    await fs.writeFile(heicPath, 'heic-bytes');
    await fs.writeFile(movPath, 'mov-bytes');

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
        `INSERT INTO media (id, rel_path, dir, name, stem, ext, kind, size, mtime, live_pair_id, status)
         VALUES (1, 'Live Photos/IMG_55.HEIC', 'Live Photos', 'IMG_55.HEIC', 'IMG_55', '.heic', 'photo', 10, 1000, 2, 'active'),
                (2, 'Live Photos/IMG_55.MOV', 'Live Photos', 'IMG_55.MOV', 'IMG_55', '.mov', 'video', 9, 1000, 1, 'active')`,
      ).run();

      const moved = await moveToTrash(db, config, [1], 'swipe');
      expect(moved.trashedIds.sort()).toEqual([1, 2]);
      await expect(fs.access(heicPath)).rejects.toThrow();
      await expect(fs.access(movPath)).rejects.toThrow();
      await expect(fs.access(path.join(trashDir, 'Live Photos', 'IMG_55.HEIC'))).resolves.toBeUndefined();
      await expect(fs.access(path.join(trashDir, 'Live Photos', 'IMG_55.MOV'))).resolves.toBeUndefined();

      const restored = await restoreFromTrash(db, [1]);
      expect(restored.restoredIds.sort()).toEqual([1, 2]);
      await expect(fs.access(heicPath)).resolves.toBeUndefined();
      await expect(fs.access(movPath)).resolves.toBeUndefined();
    } finally {
      db.close();
    }
  });

  it('clusters albums splitting on 6h gap or 50km jump and drops clusters < 15', () => {
    const t0 = Date.UTC(2025, 7, 10, 10, 0, 0);
    const cluster1 = Array.from({ length: 16 }, (_, i) =>
      fakeRow({ id: i + 1, taken_at: t0 + i * 60_000, lat: 40.4168, lon: -3.7038 }),
    );
    // Small cluster (<15) should be dropped
    const smallGap = Array.from({ length: 5 }, (_, i) =>
      fakeRow({ id: 100 + i, taken_at: t0 + 8 * 3600_000 + i * 60_000, lat: 40.4168, lon: -3.7038 }),
    );
    // GPS jump > 50 km within 1 hour should split into a second valid cluster
    const jumpStart = t0 + 16 * 3600_000;
    const cluster2a = Array.from({ length: 15 }, (_, i) =>
      fakeRow({ id: 200 + i, taken_at: jumpStart + i * 60_000, lat: 40.4168, lon: -3.7038 }),
    );
    const cluster2b = Array.from({ length: 15 }, (_, i) =>
      fakeRow({ id: 300 + i, taken_at: jumpStart + 20 * 60_000 + i * 60_000, lat: 43.3183, lon: -1.9812 }),
    );

    const clusters = clusterAlbumEvents([...cluster1, ...smallGap, ...cluster2a, ...cluster2b], {
      albumGapHours: 6,
      albumJumpKm: 50,
      albumMinCount: 15,
    });

    expect(clusters).toHaveLength(3);
  });
});
