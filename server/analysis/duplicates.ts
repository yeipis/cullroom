import type { Db, MediaRow } from '../db.js';

function normalizeDirForMatch(dir: string): string {
  return dir.replace(/\\/g, '/').normalize('NFC').replace(/^\/+|\/+$/g, '').toLowerCase();
}

function patternToRegex(pattern: string): RegExp {
  let norm = pattern.replace(/\\/g, '/').normalize('NFC').replace(/^\/+|\/+$/g, '').toLowerCase();
  const hasLeadingWildcard = norm.startsWith('*/');
  if (hasLeadingWildcard) {
    norm = norm.slice(2);
  }
  const escaped = norm.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${hasLeadingWildcard ? '(?:.*/)?' : ''}${escaped}$`, 'i');
}

export function matchFolderPattern(dir: string, pattern: string): boolean {
  const normDir = normalizeDirForMatch(dir);
  const rx = patternToRegex(pattern);
  return rx.test(normDir);
}

/**
 * Lower rank wins (kept).
 * Rank 0 = user/event folders (not matched by any pattern in folderPriority).
 * Rank 1..N = first matching pattern index + 1.
 */
export function folderPriorityRank(dir: string, folderPriority: string[]): number {
  for (let i = 0; i < folderPriority.length; i++) {
    if (matchFolderPattern(dir, folderPriority[i])) {
      return i + 1;
    }
  }
  return 0;
}

export function chooseKeeper<T extends Pick<MediaRow, 'id' | 'dir' | 'rel_path' | 'mtime'>>(
  items: T[],
  folderPriority: string[],
): T {
  const sorted = [...items].sort((a, b) => {
    const ra = folderPriorityRank(a.dir, folderPriority);
    const rb = folderPriorityRank(b.dir, folderPriority);
    if (ra !== rb) return ra - rb;
    if (a.rel_path.length !== b.rel_path.length) return a.rel_path.length - b.rel_path.length;
    if (a.mtime !== b.mtime) return a.mtime - b.mtime;
    return a.id - b.id;
  });
  return sorted[0];
}

export interface DuplicateGroup {
  sha256: string;
  keeperId: number;
  reclaimableBytes: number;
  items: MediaRow[];
}

export function getDuplicateGroups(db: Db, folderPriority: string[]): DuplicateGroup[] {
  const rows = db
    .prepare(
      `SELECT *
       FROM media
       WHERE status = 'active'
         AND sha256 IS NOT NULL
         AND NOT (kind = 'video' AND live_pair_id IS NOT NULL)
         AND sha256 IN (
           SELECT sha256
           FROM media
           WHERE status = 'active'
             AND sha256 IS NOT NULL
             AND NOT (kind = 'video' AND live_pair_id IS NOT NULL)
           GROUP BY sha256
           HAVING COUNT(*) >= 2
         )
       ORDER BY sha256 ASC, id ASC`,
    )
    .all() as MediaRow[];

  const byHash = new Map<string, MediaRow[]>();
  for (const row of rows) {
    if (!row.sha256) continue;
    let list = byHash.get(row.sha256);
    if (!list) {
      list = [];
      byHash.set(row.sha256, list);
    }
    list.push(row);
  }

  const groups: DuplicateGroup[] = [];
  for (const [sha256, items] of byHash.entries()) {
    if (items.length < 2) continue;
    const keeper = chooseKeeper(items, folderPriority);
    const reclaimableBytes = items
      .filter((x) => x.id !== keeper.id)
      .reduce((acc, x) => acc + x.size, 0);
    groups.push({
      sha256,
      keeperId: keeper.id,
      reclaimableBytes,
      items,
    });
  }

  groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
  return groups;
}
