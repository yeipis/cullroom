import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { Db } from '../db.js';
import type { JobContext } from '../jobs.js';
import { hashSizeDuplicates } from './hash.js';
import { pairLivePhotos } from './livePhotos.js';
import { extractPhotoMetadata, extractVideoMetadata } from './metadata.js';
import { walkLibraryFiles } from './walk.js';

export interface ScanSummary {
  totalSeen: number;
  added: number;
  updated: number;
  unchanged: number;
  missing: number;
  hashed: number;
  livePairs: number;
}

export async function runScan(
  db: Db,
  config: AppConfig,
  ctx?: JobContext,
): Promise<ScanSummary> {
  ctx?.setPhase('Recorriendo carpetas de la biblioteca', 0);
  const files = await walkLibraryFiles(config.resolvedLibraryRoot);
  ctx?.setPhase('Leyendo metadatos e indexando archivos', files.length);

  const existingRows = db
    .prepare(`SELECT id, rel_path, size, mtime, status FROM media`)
    .all() as Array<{ id: number; rel_path: string; size: number; mtime: number; status: string }>;

  const existingMap = new Map(existingRows.map((r) => [r.rel_path, r]));
  const seenRelPaths = new Set<string>();

  const insertStmt = db.prepare(`
    INSERT INTO media (
      rel_path, dir, name, stem, ext, kind, size, mtime,
      taken_at, lat, lon, width, height, make, model, duration, status
    ) VALUES (
      @rel_path, @dir, @name, @stem, @ext, @kind, @size, @mtime,
      @taken_at, @lat, @lon, @width, @height, @make, @model, @duration, 'active'
    )
  `);

  const updateMetaStmt = db.prepare(`
    UPDATE media SET
      dir = @dir, name = @name, stem = @stem, ext = @ext, kind = @kind,
      size = @size, mtime = @mtime, sha256 = NULL,
      taken_at = @taken_at, lat = @lat, lon = @lon,
      width = @width, height = @height, make = @make, model = @model, duration = @duration,
      phash = NULL, sharpness = NULL, brightness = NULL, screenshot_score = NULL,
      flags = '[]', status = 'active', analyzed_version = 0
    WHERE id = @id
  `);

  const reactivateStmt = db.prepare(`UPDATE media SET status = 'active' WHERE id = ?`);
  const markMissingStmt = db.prepare(`UPDATE media SET status = 'missing' WHERE id = ?`);

  let added = 0;
  let updated = 0;
  let unchanged = 0;

  const toExtract: Array<{ file: (typeof files)[number]; existingId?: number }> = [];
  const toReactivate: number[] = [];

  for (const f of files) {
    seenRelPaths.add(f.relPath);
    const prev = existingMap.get(f.relPath);
    if (prev && prev.size === f.size && prev.mtime === f.mtime && prev.status !== 'trashed') {
      unchanged++;
      if (prev.status === 'missing') {
        toReactivate.push(prev.id);
      }
    } else {
      toExtract.push({ file: f, existingId: prev?.id });
    }
  }

  if (toReactivate.length > 0) {
    const tx = db.transaction(() => {
      for (const id of toReactivate) reactivateStmt.run(id);
    });
    tx();
  }

  const concurrency = 8;
  let processed = files.length - toExtract.length;
  ctx?.setProgress(processed, files.length);

  for (let i = 0; i < toExtract.length; i += concurrency) {
    const slice = toExtract.slice(i, i + concurrency);
    const extracted = await Promise.all(
      slice.map(async ({ file, existingId }) => {
        const meta =
          file.kind === 'photo'
            ? await extractPhotoMetadata(file.absPath, file.mtime)
            : await extractVideoMetadata(file.absPath, file.mtime);
        return { file, existingId, meta };
      }),
    );

    const tx = db.transaction(() => {
      for (const { file, existingId, meta } of extracted) {
        const params = {
          id: existingId ?? 0,
          rel_path: file.relPath,
          dir: file.dir,
          name: file.name,
          stem: file.stem,
          ext: file.ext,
          kind: file.kind,
          size: file.size,
          mtime: file.mtime,
          taken_at: meta.takenAt,
          lat: meta.lat,
          lon: meta.lon,
          width: meta.width,
          height: meta.height,
          make: meta.make,
          model: meta.model,
          duration: meta.duration,
        };
        if (existingId) {
          updateMetaStmt.run(params);
          updated++;
        } else {
          insertStmt.run(params);
          added++;
        }
      }
    });
    tx();

    processed += slice.length;
    ctx?.setProgress(processed, files.length);
  }

  // Mark active rows no longer present on disk as missing (never overwrite 'trashed')
  let missing = 0;
  const missingIds: number[] = [];
  for (const prev of existingRows) {
    if (prev.status === 'active' && !seenRelPaths.has(prev.rel_path)) {
      missingIds.push(prev.id);
    }
  }
  if (missingIds.length > 0) {
    const tx = db.transaction(() => {
      for (const id of missingIds) {
        markMissingStmt.run(id);
        missing++;
      }
    });
    tx();
  }

  ctx?.setPhase('Calculando SHA-256 de archivos con mismo tamaño', 0);
  const hashed = await hashSizeDuplicates(db, config.resolvedLibraryRoot, (done, total) => {
    ctx?.setProgress(done, total);
  });

  ctx?.setPhase('Emparejando Live Photos', 1);
  const livePairs = pairLivePhotos(db);
  ctx?.setProgress(1, 1);

  return {
    totalSeen: files.length,
    added,
    updated,
    unchanged,
    missing,
    hashed,
    livePairs,
  };
}

export function getAbsPath(libraryRoot: string, relPath: string): string {
  return path.join(libraryRoot, relPath);
}
