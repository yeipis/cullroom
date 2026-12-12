import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db.js';
import { withFileRetry } from './metadata.js';

export function computeFileSha256(absPath: string): Promise<string> {
  return withFileRetry(
    () =>
      new Promise<string>((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(absPath, { highWaterMark: 1024 * 1024 });
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
      }),
  );
}

export async function hashSizeDuplicates(
  db: Db,
  libraryRoot: string,
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  const candidates = db
    .prepare(
      `SELECT id, rel_path
       FROM media
       WHERE status = 'active'
         AND sha256 IS NULL
         AND size IN (
           SELECT size FROM media WHERE status = 'active' GROUP BY size HAVING COUNT(*) >= 2
         )`,
    )
    .all() as Array<{ id: number; rel_path: string }>;

  if (candidates.length === 0) {
    onProgress?.(0, 0);
    return 0;
  }

  const updateStmt = db.prepare('UPDATE media SET sha256 = ? WHERE id = ?');
  let done = 0;

  for (const row of candidates) {
    const absPath = path.join(libraryRoot, row.rel_path);
    try {
      const sha = await computeFileSha256(absPath);
      updateStmt.run(sha, row.id);
    } catch {
      // Leave sha256 null on transient read failure so next scan retries
    }
    done++;
    if (done % 10 === 0 || done === candidates.length) {
      onProgress?.(done, candidates.length);
    }
  }

  return done;
}
