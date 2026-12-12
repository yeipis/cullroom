import os from 'node:os';
import path from 'node:path';
import Piscina from 'piscina';
import type { AppConfig } from '../config.js';
import type { Db } from '../db.js';
import type { JobContext } from '../jobs.js';
import type { WorkerInput, WorkerOutput } from './worker.js';

export function createImagingPool(): Piscina {
  const maxThreads = Math.max(1, Math.min(os.cpus().length - 1, 6));
  return new Piscina({
    filename: path.resolve(import.meta.dirname, 'worker.ts'),
    execArgv: ['--import', 'tsx'],
    maxThreads,
  });
}

export async function runMediaAnalysis(
  db: Db,
  config: AppConfig,
  ctx?: JobContext,
): Promise<{ processed: number; failed: number }> {
  const pending = db
    .prepare(
      `SELECT id, rel_path, ext, kind, width, height
       FROM media
       WHERE status = 'active' AND analyzed_version < 1
       ORDER BY kind DESC, id ASC`,
    )
    .all() as Array<{
      id: number;
      rel_path: string;
      ext: string;
      kind: 'photo' | 'video';
      width: number | null;
      height: number | null;
    }>;

  if (pending.length === 0) {
    ctx?.setPhase('Miniaturas y calidad al día', 0);
    return { processed: 0, failed: 0 };
  }

  ctx?.setPhase('Generando miniaturas, dHash y nitidez', pending.length);
  const thumbsDir = path.join(config.resolvedDataDir, 'thumbs');
  const pool = createImagingPool();

  const updateStmt = db.prepare(`
    UPDATE media SET
      width = COALESCE(@width, width),
      height = COALESCE(@height, height),
      phash = @phash,
      sharpness = @sharpness,
      brightness = @brightness,
      analyzed_version = 1
    WHERE id = @id
  `);

  let processed = 0;
  let failed = 0;
  const batchSize = 25;

  try {
    for (let i = 0; i < pending.length; i += batchSize) {
      const slice = pending.slice(i, i + batchSize);
      const results = (await Promise.all(
        slice.map((item) =>
          pool.run({
            id: item.id,
            absPath: path.join(config.resolvedLibraryRoot, item.rel_path),
            ext: item.ext,
            kind: item.kind,
            thumbPath: path.join(thumbsDir, `${item.id}.webp`),
          } satisfies WorkerInput),
        ),
      )) as WorkerOutput[];

      const tx = db.transaction(() => {
        for (const res of results) {
          if (res.thumbOk) {
            updateStmt.run({
              id: res.id,
              width: res.width,
              height: res.height,
              phash: res.phash,
              sharpness: res.sharpness,
              brightness: res.brightness,
            });
            processed++;
          } else {
            // Still mark analyzed_version = 1 on unreadable media? Leave 0 if transient,
            // or mark 1 if corrupt so it doesn't loop forever. We still store partial fields if any.
            failed++;
          }
        }
      });
      tx();
      ctx?.setProgress(processed + failed, pending.length);
    }
  } finally {
    await pool.destroy();
  }

  return { processed, failed };
}
