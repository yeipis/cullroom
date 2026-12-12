import fs from 'node:fs/promises';
import path from 'node:path';
import trashPackage from 'trash';
import type { AppConfig } from './config.js';
import type { Db, MediaRow } from './db.js';
import { withFileRetry } from './scanner/metadata.js';

export interface TrashRow {
  id: number;
  media_id: number;
  original_abs: string;
  trash_abs: string;
  reason: string;
  trashed_at: number;
  rel_path?: string;
  name?: string;
  kind?: 'photo' | 'video';
  size?: number;
  taken_at?: number | null;
  live_pair_id?: number | null;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function uniqueDestination(destPath: string, id: number): Promise<string> {
  if (!(await fileExists(destPath))) return destPath;
  const parsed = path.parse(destPath);
  return path.join(parsed.dir, `${parsed.name}.${id}.${Date.now()}${parsed.ext}`);
}

export async function safeMoveFile(src: string, dest: string): Promise<void> {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    await withFileRetry(() => fs.rename(src, dest));
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EXDEV') {
      const srcStat = await fs.stat(src);
      await withFileRetry(() => fs.copyFile(src, dest));
      const destStat = await fs.stat(dest);
      if (destStat.size !== srcStat.size) {
        await fs.unlink(dest).catch(() => undefined);
        throw new Error(`Copy verification failed moving ${src} to ${dest}`);
      }
      await withFileRetry(() => fs.unlink(src));
    } else {
      throw err;
    }
  }
}

export function moveToTrash(
  db: Db,
  config: AppConfig,
  ids: number[],
  reason: string,
): Promise<{ trashedIds: number[]; failed: Array<{ id: number; error: string }> }> {
  return moveToTrashImpl(db, config, ids, reason);
}

async function moveToTrashImpl(
  db: Db,
  config: AppConfig,
  ids: number[],
  reason: string,
): Promise<{ trashedIds: number[]; failed: Array<{ id: number; error: string }> }> {
  if (ids.length === 0) return { trashedIds: [], failed: [] };

  // Expand IDs to include active live_pair_id partners
  const selectRow = db.prepare(`SELECT * FROM media WHERE id = ? AND status = 'active'`);
  const targetMap = new Map<number, MediaRow>();
  for (const id of ids) {
    const row = selectRow.get(id) as MediaRow | undefined;
    if (!row) continue;
    targetMap.set(row.id, row);
    if (row.live_pair_id) {
      const pair = selectRow.get(row.live_pair_id) as MediaRow | undefined;
      if (pair) targetMap.set(pair.id, pair);
    }
  }

  const moved: Array<{ row: MediaRow; originalAbs: string; trashAbs: string }> = [];
  const failed: Array<{ id: number; error: string }> = [];

  for (const row of targetMap.values()) {
    const originalAbs = path.join(config.resolvedLibraryRoot, row.rel_path);
    const desiredTrashAbs = path.join(config.resolvedTrashDir, row.rel_path);
    try {
      const trashAbs = await uniqueDestination(desiredTrashAbs, row.id);
      await safeMoveFile(originalAbs, trashAbs);
      moved.push({ row, originalAbs, trashAbs });
    } catch (err: unknown) {
      failed.push({ id: row.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  if (moved.length === 0) {
    return { trashedIds: [], failed };
  }

  const now = Date.now();
  const updMedia = db.prepare(
    `UPDATE media SET status = 'trashed', reviewed_at = ? WHERE id = ?`,
  );
  const insTrash = db.prepare(
    `INSERT INTO trash (media_id, original_abs, trash_abs, reason, trashed_at) VALUES (?, ?, ?, ?, ?)`,
  );

  try {
    const tx = db.transaction(() => {
      for (const m of moved) {
        updMedia.run(now, m.row.id);
        insTrash.run(m.row.id, m.originalAbs, m.trashAbs, reason, now);
      }
    });
    tx();
  } catch (dbErr) {
    // Rollback filesystem moves if DB commit fails
    for (const m of moved) {
      await safeMoveFile(m.trashAbs, m.originalAbs).catch(() => undefined);
    }
    throw dbErr;
  }

  return { trashedIds: moved.map((m) => m.row.id), failed };
}

export async function restoreFromTrash(
  db: Db,
  ids: number[],
): Promise<{ restoredIds: number[]; failed: Array<{ id: number; error: string }> }> {
  if (ids.length === 0) return { restoredIds: [], failed: [] };

  const selectTrashed = db.prepare(`
    SELECT t.*, m.live_pair_id
    FROM trash t
    JOIN media m ON m.id = t.media_id
    WHERE t.media_id = ? AND m.status = 'trashed'
  `);

  const targetMap = new Map<number, TrashRow>();
  for (const id of ids) {
    const row = selectTrashed.get(id) as TrashRow | undefined;
    if (!row) continue;
    targetMap.set(row.media_id, row);
    if (row.live_pair_id) {
      const pair = selectTrashed.get(row.live_pair_id) as TrashRow | undefined;
      if (pair) targetMap.set(pair.media_id, pair);
    }
  }

  const restored: TrashRow[] = [];
  const failed: Array<{ id: number; error: string }> = [];

  for (const row of targetMap.values()) {
    try {
      const dest = await uniqueDestination(row.original_abs, row.media_id);
      await safeMoveFile(row.trash_abs, dest);
      restored.push(row);
    } catch (err: unknown) {
      failed.push({
        id: row.media_id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (restored.length === 0) {
    return { restoredIds: [], failed };
  }

  const updMedia = db.prepare(
    `UPDATE media SET status = 'active', reviewed_at = NULL WHERE id = ?`,
  );
  const delTrash = db.prepare(`DELETE FROM trash WHERE id = ?`);

  try {
    const tx = db.transaction(() => {
      for (const r of restored) {
        updMedia.run(r.media_id);
        delTrash.run(r.id);
      }
    });
    tx();
  } catch (dbErr) {
    for (const r of restored) {
      await safeMoveFile(r.original_abs, r.trash_abs).catch(() => undefined);
    }
    throw dbErr;
  }

  return { restoredIds: restored.map((r) => r.media_id), failed };
}

export async function emptyTrash(
  db: Db,
  confirmCount: number,
): Promise<{ recycled: number }> {
  const rows = db.prepare(`SELECT * FROM trash`).all() as TrashRow[];
  if (confirmCount !== rows.length) {
    throw new Error(
      `La confirmación (${confirmCount}) no coincide con el total de archivos en papelera (${rows.length})`,
    );
  }
  if (rows.length === 0) return { recycled: 0 };

  const existingPaths: string[] = [];
  for (const r of rows) {
    if (await fileExists(r.trash_abs)) {
      existingPaths.push(r.trash_abs);
    }
  }

  const batchSize = 50;
  for (let i = 0; i < existingPaths.length; i += batchSize) {
    const batch = existingPaths.slice(i, i + batchSize);
    await trashPackage(batch);
  }

  const tx = db.transaction(() => {
    const updMedia = db.prepare(`UPDATE media SET status = 'missing' WHERE id = ?`);
    const delTrash = db.prepare(`DELETE FROM trash WHERE id = ?`);
    for (const r of rows) {
      updMedia.run(r.media_id);
      delTrash.run(r.id);
    }
  });
  tx();

  return { recycled: rows.length };
}
