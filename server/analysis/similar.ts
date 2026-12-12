import type { AppConfig } from '../config.js';
import type { Db, MediaRow } from '../db.js';
import { hammingDistance } from '../imaging/phash.js';
import { chooseKeeper } from './duplicates.js';

class UnionFind {
  private parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

export interface SimilarGroupResult {
  groupId: number;
  bestId: number;
  items: MediaRow[];
}

export function computeSimilarScore(item: Pick<MediaRow, 'sharpness' | 'width' | 'height'>): number {
  const sharpness = item.sharpness ?? 50;
  const pixels = (item.width ?? 1000) * (item.height ?? 1000);
  return sharpness * Math.sqrt(Math.max(1, pixels));
}

export function buildSimilarGroups(
  items: MediaRow[],
  thresholds: Pick<
    AppConfig['thresholds'],
    'burstWindowSeconds' | 'burstHammingMax' | 'globalSimilarHammingMax'
  >,
): SimilarGroupResult[] {
  const photos = items.filter((x) => x.kind === 'photo' && x.phash && x.phash.length === 16);
  const n = photos.length;
  if (n < 2) return [];

  // Sort by taken_at/mtime for sliding time-window burst detection
  const sorted = [...photos].sort(
    (a, b) => (a.taken_at ?? a.mtime) - (b.taken_at ?? b.mtime),
  );
  const uf = new UnionFind(n);
  const windowMs = thresholds.burstWindowSeconds * 1000;

  for (let i = 0; i < n; i++) {
    const ti = sorted[i].taken_at ?? sorted[i].mtime;
    const hi = sorted[i].phash!;
    for (let j = i + 1; j < n; j++) {
      const tj = sorted[j].taken_at ?? sorted[j].mtime;
      if (tj - ti > windowMs) break;
      if (hammingDistance(hi, sorted[j].phash!) <= thresholds.burstHammingMax) {
        uf.union(i, j);
      }
    }
  }

  // Global near-duplicates using 4x16-bit bands
  const bands = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const h = sorted[i].phash!;
    for (let b = 0; b < 4; b++) {
      const key = `${b}:${h.slice(b * 4, b * 4 + 4)}`;
      let list = bands.get(key);
      if (!list) {
        list = [];
        bands.set(key, list);
      }
      list.push(i);
    }
  }

  for (const list of bands.values()) {
    if (list.length < 2 || list.length > 300) continue;
    for (let a = 0; a < list.length; a++) {
      const ia = list[a];
      const ha = sorted[ia].phash!;
      for (let b = a + 1; b < list.length; b++) {
        const ib = list[b];
        if (uf.find(ia) === uf.find(ib)) continue;
        if (hammingDistance(ha, sorted[ib].phash!) <= thresholds.globalSimilarHammingMax) {
          uf.union(ia, ib);
        }
      }
    }
  }

  const components = new Map<number, MediaRow[]>();
  for (let i = 0; i < n; i++) {
    const root = uf.find(i);
    let comp = components.get(root);
    if (!comp) {
      comp = [];
      components.set(root, comp);
    }
    comp.push(sorted[i]);
  }

  const groups: SimilarGroupResult[] = [];
  let groupId = 1;
  for (const comp of components.values()) {
    if (comp.length < 2) continue;
    let best = comp[0];
    let bestScore = computeSimilarScore(best);
    for (let i = 1; i < comp.length; i++) {
      const s = computeSimilarScore(comp[i]);
      if (s > bestScore) {
        best = comp[i];
        bestScore = s;
      }
    }
    groups.push({
      groupId: groupId++,
      bestId: best.id,
      items: comp,
    });
  }

  return groups;
}

export function rebuildSimilarGroupsAndFlags(db: Db, config: AppConfig): { similarGroups: number } {
  const active = db
    .prepare(`SELECT * FROM media WHERE status = 'active'`)
    .all() as MediaRow[];

  // Collapse exact sha256 duplicates to single representative for similar grouping
  const byHash = new Map<string, MediaRow[]>();
  const nonDupPhotos: MediaRow[] = [];
  const dupNonKeeperIds = new Set<number>();

  for (const item of active) {
    if (item.kind === 'photo' && item.sha256) {
      let list = byHash.get(item.sha256);
      if (!list) {
        list = [];
        byHash.set(item.sha256, list);
      }
      list.push(item);
    } else if (item.kind === 'photo') {
      nonDupPhotos.push(item);
    }
  }

  for (const group of byHash.values()) {
    if (group.length === 1) {
      nonDupPhotos.push(group[0]);
    } else {
      const keeper = chooseKeeper(group, config.folderPriority);
      nonDupPhotos.push(keeper);
      for (const item of group) {
        if (item.id !== keeper.id) dupNonKeeperIds.add(item.id);
      }
    }
  }

  // Exclude screenshots from similar grouping
  const nonScreenshotPhotos = nonDupPhotos.filter((item) => {
    const sScore = item.screenshot_score ?? 0;
    return sScore < config.thresholds.screenshotScoreMin;
  });

  const groups = buildSimilarGroups(nonScreenshotPhotos, config.thresholds);
  const similarDiscardIds = new Set<number>();
  for (const g of groups) {
    for (const item of g.items) {
      if (item.id !== g.bestId) similarDiscardIds.add(item.id);
    }
  }

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM similar_groups`).run();
    const insGroup = db.prepare(
      `INSERT INTO similar_groups (group_id, media_id, is_best) VALUES (?, ?, ?)`,
    );
    for (const g of groups) {
      for (const item of g.items) {
        insGroup.run(g.groupId, item.id, item.id === g.bestId ? 1 : 0);
      }
    }

    const updFlags = db.prepare(`UPDATE media SET flags = ? WHERE id = ?`);
    for (const item of active) {
      const existing = new Set<string>(JSON.parse(item.flags || '[]') as string[]);
      if (similarDiscardIds.has(item.id)) existing.add('similar');
      else existing.delete('similar');

      if (dupNonKeeperIds.has(item.id)) existing.add('duplicate');
      else existing.delete('duplicate');

      updFlags.run(JSON.stringify([...existing]), item.id);
    }
  });
  tx();

  return { similarGroups: groups.length };
}
