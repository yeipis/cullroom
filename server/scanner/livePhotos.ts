import type { Db } from '../db.js';

interface PairRow {
  id: number;
  dir: string;
  stem: string;
  ext: string;
  kind: 'photo' | 'video';
  duration: number | null;
}

export function pairLivePhotos(db: Db): number {
  const rows = db
    .prepare(
      `SELECT id, dir, stem, ext, kind, duration
       FROM media
       WHERE status = 'active'`,
    )
    .all() as PairRow[];

  const buckets = new Map<string, PairRow[]>();
  for (const r of rows) {
    const key = `${r.dir}\0${r.stem.toLowerCase()}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(r);
  }

  const pairs: Array<[number, number]> = [];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const photo = list.find((x) => x.kind === 'photo');
    const video = list.find(
      (x) =>
        x.kind === 'video' &&
        (x.ext === '.mov' || x.ext === '.mp4') &&
        (x.duration === null || x.duration <= 6.5),
    );
    if (photo && video) {
      pairs.push([photo.id, video.id]);
    }
  }

  const tx = db.transaction(() => {
    db.prepare(`UPDATE media SET live_pair_id = NULL WHERE live_pair_id IS NOT NULL`).run();
    const stmt = db.prepare(`UPDATE media SET live_pair_id = ? WHERE id = ?`);
    for (const [photoId, videoId] of pairs) {
      stmt.run(videoId, photoId);
      stmt.run(photoId, videoId);
    }
  });
  tx();

  return pairs.length;
}
