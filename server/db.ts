import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

export interface MediaRow {
  id: number;
  rel_path: string;
  dir: string;
  name: string;
  stem: string;
  ext: string;
  kind: 'photo' | 'video';
  size: number;
  mtime: number;
  sha256: string | null;
  taken_at: number | null;
  lat: number | null;
  lon: number | null;
  width: number | null;
  height: number | null;
  make: string | null;
  model: string | null;
  duration: number | null;
  live_pair_id: number | null;
  phash: string | null;
  sharpness: number | null;
  brightness: number | null;
  screenshot_score: number | null;
  flags: string;
  status: 'active' | 'trashed' | 'missing';
  decision: 'keep' | null;
  reviewed_at: number | null;
  analyzed_version: number;
}

export function openDb(dataDir: string): Db {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'photo-cleaner.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const version = db.pragma('user_version', { simple: true }) as number;
  if (version < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS media (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rel_path TEXT UNIQUE NOT NULL,
        dir TEXT NOT NULL,
        name TEXT NOT NULL,
        stem TEXT NOT NULL,
        ext TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('photo', 'video')),
        size INTEGER NOT NULL,
        mtime INTEGER NOT NULL,
        sha256 TEXT,
        taken_at INTEGER,
        lat REAL,
        lon REAL,
        width INTEGER,
        height INTEGER,
        make TEXT,
        model TEXT,
        duration REAL,
        live_pair_id INTEGER,
        phash TEXT,
        sharpness REAL,
        brightness REAL,
        screenshot_score INTEGER,
        flags TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'trashed', 'missing')),
        decision TEXT CHECK(decision IN ('keep') OR decision IS NULL),
        reviewed_at INTEGER,
        analyzed_version INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_media_sha256 ON media(sha256);
      CREATE INDEX IF NOT EXISTS idx_media_taken_at ON media(taken_at);
      CREATE INDEX IF NOT EXISTS idx_media_phash ON media(phash);
      CREATE INDEX IF NOT EXISTS idx_media_status ON media(status);
      CREATE INDEX IF NOT EXISTS idx_media_dir ON media(dir);
      CREATE INDEX IF NOT EXISTS idx_media_live_pair ON media(live_pair_id);
      CREATE INDEX IF NOT EXISTS idx_media_size ON media(size);

      CREATE TABLE IF NOT EXISTS trash (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        media_id INTEGER NOT NULL,
        original_abs TEXT NOT NULL,
        trash_abs TEXT NOT NULL,
        reason TEXT NOT NULL,
        trashed_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_trash_media_id ON trash(media_id);

      CREATE TABLE IF NOT EXISTS similar_groups (
        group_id INTEGER NOT NULL,
        media_id INTEGER NOT NULL,
        is_best INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (group_id, media_id)
      );
      CREATE INDEX IF NOT EXISTS idx_similar_media_id ON similar_groups(media_id);

      CREATE TABLE IF NOT EXISTS albums (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        lat REAL,
        lon REAL,
        place TEXT,
        status TEXT NOT NULL DEFAULT 'suggested' CHECK(status IN ('suggested', 'accepted', 'dismissed'))
      );

      CREATE TABLE IF NOT EXISTS album_media (
        album_id INTEGER NOT NULL,
        media_id INTEGER NOT NULL,
        PRIMARY KEY (album_id, media_id)
      );
      CREATE INDEX IF NOT EXISTS idx_album_media_mid ON album_media(media_id);

      CREATE TABLE IF NOT EXISTS geocache (
        key TEXT PRIMARY KEY,
        place TEXT NOT NULL
      );

      PRAGMA user_version = 1;
    `);
  }
}
