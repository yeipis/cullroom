import type { AppConfig } from '../config.js';
import type { Db, MediaRow } from '../db.js';
import { chooseKeeper } from './duplicates.js';
import { reverseGeocodeCached } from './geocode.js';

export interface AlbumCluster {
  startMs: number;
  endMs: number;
  lat: number | null;
  lon: number | null;
  items: MediaRow[];
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const MONTHS_ES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

export function formatDateRangeEs(startMs: number, endMs: number): string {
  const d1 = new Date(startMs);
  const d2 = new Date(endMs);
  const y1 = d1.getFullYear();
  const y2 = d2.getFullYear();
  const m1 = MONTHS_ES[d1.getMonth()];
  const m2 = MONTHS_ES[d2.getMonth()];
  const day1 = d1.getDate();
  const day2 = d2.getDate();

  if (y1 === y2 && d1.getMonth() === d2.getMonth() && day1 === day2) {
    return `${day1} ${m1} ${y1}`;
  }
  if (y1 === y2 && d1.getMonth() === d2.getMonth()) {
    return `${day1}–${day2} ${m1} ${y1}`;
  }
  if (y1 === y2) {
    return `${day1} ${m1}–${day2} ${m2} ${y1}`;
  }
  return `${day1} ${m1} ${y1}–${day2} ${m2} ${y2}`;
}

export function clusterAlbumEvents(
  items: MediaRow[],
  thresholds: Pick<AppConfig['thresholds'], 'albumGapHours' | 'albumJumpKm' | 'albumMinCount'>,
): AlbumCluster[] {
  const valid = items
    .filter((x) => (x.taken_at ?? x.mtime) > 0)
    .sort((a, b) => (a.taken_at ?? a.mtime) - (b.taken_at ?? b.mtime));

  if (valid.length === 0) return [];

  const gapMs = thresholds.albumGapHours * 3600 * 1000;
  const rawClusters: MediaRow[][] = [];
  let current: MediaRow[] = [valid[0]];
  let lastGpsItem: MediaRow | null =
    valid[0].lat !== null && valid[0].lon !== null ? valid[0] : null;

  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1];
    const curr = valid[i];
    const tPrev = prev.taken_at ?? prev.mtime;
    const tCurr = curr.taken_at ?? curr.mtime;

    let split = tCurr - tPrev > gapMs;
    if (
      !split &&
      lastGpsItem &&
      curr.lat !== null &&
      curr.lon !== null &&
      lastGpsItem.lat !== null &&
      lastGpsItem.lon !== null
    ) {
      const dist = haversineKm(lastGpsItem.lat, lastGpsItem.lon, curr.lat, curr.lon);
      if (dist > thresholds.albumJumpKm) {
        split = true;
      }
    }

    if (split) {
      rawClusters.push(current);
      current = [curr];
      lastGpsItem = curr.lat !== null && curr.lon !== null ? curr : null;
    } else {
      current.push(curr);
      if (curr.lat !== null && curr.lon !== null) {
        lastGpsItem = curr;
      }
    }
  }
  rawClusters.push(current);

  const clusters: AlbumCluster[] = [];
  for (const group of rawClusters) {
    if (group.length < thresholds.albumMinCount) continue;
    const times = group.map((x) => x.taken_at ?? x.mtime);
    const lats = group.map((x) => x.lat).filter((v): v is number => v !== null);
    const lons = group.map((x) => x.lon).filter((v): v is number => v !== null);

    clusters.push({
      startMs: Math.min(...times),
      endMs: Math.max(...times),
      lat: lats.length > 0 ? median(lats) : null,
      lon: lons.length > 0 ? median(lons) : null,
      items: group,
    });
  }

  return clusters;
}

function overlapRatio(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const inter = Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  const minLen = Math.max(1, Math.min(aEnd - aStart, bEnd - bStart));
  return inter / minLen;
}

export async function rebuildAlbumSuggestions(
  db: Db,
  config: AppConfig,
): Promise<{ albumsCount: number }> {
  const active = db
    .prepare(
      `SELECT * FROM media
       WHERE status = 'active'
         AND NOT (kind = 'video' AND live_pair_id IS NOT NULL)
         AND (screenshot_score IS NULL OR screenshot_score < ?)`,
    )
    .all(config.thresholds.screenshotScoreMin) as MediaRow[];

  // Deduplicate exact sha256 copies before clustering
  const byHash = new Map<string, MediaRow[]>();
  const deduped: MediaRow[] = [];
  for (const item of active) {
    if (item.sha256) {
      let list = byHash.get(item.sha256);
      if (!list) {
        list = [];
        byHash.set(item.sha256, list);
      }
      list.push(item);
    } else {
      deduped.push(item);
    }
  }
  for (const group of byHash.values()) {
    deduped.push(group.length === 1 ? group[0] : chooseKeeper(group, config.folderPriority));
  }

  const clusters = clusterAlbumEvents(deduped, config.thresholds);

  // Reverse geocode cluster medians (cached, rate-limited, non-fatal)
  const resolvedPlaces: Array<string | null> = [];
  for (const c of clusters) {
    if (c.lat !== null && c.lon !== null) {
      resolvedPlaces.push(await reverseGeocodeCached(db, c.lat, c.lon));
    } else {
      resolvedPlaces.push(null);
    }
  }

  const keptExisting = db
    .prepare(`SELECT * FROM albums WHERE status IN ('accepted', 'dismissed')`)
    .all() as Array<{
      id: number;
      title: string;
      start_ms: number;
      end_ms: number;
      status: 'accepted' | 'dismissed';
    }>;

  const tx = db.transaction(() => {
    const oldSuggested = db
      .prepare(`SELECT id FROM albums WHERE status = 'suggested'`)
      .all() as Array<{ id: number }>;
    const delAlbumMedia = db.prepare(`DELETE FROM album_media WHERE album_id = ?`);
    const delAlbum = db.prepare(`DELETE FROM albums WHERE id = ?`);
    for (const row of oldSuggested) {
      delAlbumMedia.run(row.id);
      delAlbum.run(row.id);
    }

    const insAlbum = db.prepare(
      `INSERT INTO albums (title, start_ms, end_ms, lat, lon, place, status)
       VALUES (?, ?, ?, ?, ?, ?, 'suggested')`,
    );
    const insMedia = db.prepare(
      `INSERT OR IGNORE INTO album_media (album_id, media_id) VALUES (?, ?)`,
    );

    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      const existingMatch = keptExisting.find(
        (ex) => overlapRatio(ex.start_ms, ex.end_ms, c.startMs, c.endMs) >= 0.8,
      );
      if (existingMatch) {
        // Refresh membership of accepted/dismissed album without changing its title/status
        for (const m of c.items) {
          insMedia.run(existingMatch.id, m.id);
        }
        continue;
      }

      const place = resolvedPlaces[i];
      const range = formatDateRangeEs(c.startMs, c.endMs);
      const title = place ? `${place} · ${range}` : `Evento · ${range}`;
      const info = insAlbum.run(title, c.startMs, c.endMs, c.lat, c.lon, place);
      const albumId = Number(info.lastInsertRowid);
      for (const m of c.items) {
        insMedia.run(albumId, m.id);
      }
    }
  });
  tx();

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS c FROM albums WHERE status != 'dismissed'`)
    .get() as { c: number };
  return { albumsCount: totalRow.c };
}
