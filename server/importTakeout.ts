import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { decodeImageToSharp } from './imaging/decode.js';
import { computeDHashFromSharp, hammingDistance } from './imaging/phash.js';
import type { JobContext } from './jobs.js';
import { computeFileSha256 } from './scanner/hash.js';
import { extractPhotoMetadata, extractVideoMetadata, withFileRetry } from './scanner/metadata.js';
import { getMediaKind, shouldSkipDirName } from './scanner/walk.js';

export interface TakeoutNearMatch {
  srcPath: string;
  name: string;
  takenAt: number;
  matchedLibraryId: number;
  matchedRelPath: string;
  hamming: number;
}

export interface TakeoutItem {
  srcPath: string;
  name: string;
  ext: string;
  kind: 'photo' | 'video';
  size: number;
  sha256: string;
  phash: string | null;
  takenAt: number;
  hasExifDate: boolean;
  jsonDateMs: number | null;
  classification: 'exact' | 'near' | 'new';
  matchedLibraryId?: number;
  matchedRelPath?: string;
  hamming?: number;
}

export interface TakeoutScanReport {
  takeoutPath: string;
  scannedAt: number;
  totalFiles: number;
  internalDuplicatesSkipped: number;
  exactMatches: number;
  nearMatches: TakeoutNearMatch[];
  newFilesCount: number;
  newBytes: number;
  items: TakeoutItem[];
}

interface TakeoutSidecar {
  photoTakenTime?: { timestamp?: string };
  creationTime?: { timestamp?: string };
  geoData?: { latitude?: number; longitude?: number };
}

async function readSidecarJson(jsonPath: string): Promise<{ dateMs: number | null }> {
  try {
    const raw = await fs.readFile(jsonPath, 'utf8');
    const parsed = JSON.parse(raw) as TakeoutSidecar;
    const tsStr = parsed.photoTakenTime?.timestamp ?? parsed.creationTime?.timestamp;
    if (tsStr) {
      const sec = Number(tsStr);
      if (Number.isFinite(sec) && sec > 0) {
        return { dateMs: sec * 1000 };
      }
    }
  } catch {
    // Ignore malformed sidecars
  }
  return { dateMs: null };
}

function stripEditedSuffix(name: string): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  const cleaned = stem.replace(/(?:-edited|-ha editado|-bearbeitet|-modifié)$/i, '');
  return cleaned === stem ? name : `${cleaned}${ext}`;
}

export async function findSidecarDateMs(filePath: string): Promise<number | null> {
  const dir = path.dirname(filePath);
  const filename = path.basename(filePath);
  const ext = path.extname(filename);
  const stem = filename.slice(0, filename.length - ext.length);
  const uneditedFilename = stripEditedSuffix(filename);
  const uneditedStem = uneditedFilename.slice(
    0,
    uneditedFilename.length - path.extname(uneditedFilename).length,
  );

  const directCandidates = [
    `${filename}.supplemental-metadata.json`,
    `${filename}.json`,
    `${stem}.supplemental-metadata.json`,
    `${stem}.json`,
    `${uneditedFilename}.supplemental-metadata.json`,
    `${uneditedFilename}.json`,
    `${uneditedStem}.supplemental-metadata.json`,
    `${uneditedStem}.json`,
  ];

  for (const cand of directCandidates) {
    const full = path.join(dir, cand);
    try {
      await fs.access(full);
      const { dateMs } = await readSidecarJson(full);
      if (dateMs) return dateMs;
    } catch {
      // Not found
    }
  }

  // Fallback for Takeout's ~46-char truncated sidecar names
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return null;
  }

  const prefix = filename.slice(0, 46).toLowerCase();
  const uneditedPrefix = uneditedFilename.slice(0, 46).toLowerCase();
  for (const entry of entries) {
    if (!entry.toLowerCase().endsWith('.json')) continue;
    const base = entry
      .replace(/\.supplemental-metadat?a?\.json$/i, '')
      .replace(/\.json$/i, '')
      .toLowerCase();
    if (base.length >= 20 && (prefix.startsWith(base) || uneditedPrefix.startsWith(base) || base === prefix)) {
      const { dateMs } = await readSidecarJson(path.join(dir, entry));
      if (dateMs) return dateMs;
    }
  }

  return null;
}

async function walkTakeoutMedia(root: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (shouldSkipDirName(entry.name)) continue;
        await walk(full);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (getMediaKind(ext)) {
          files.push(full);
        }
      }
    }
  }
  await walk(root);
  // Prefer canonical year folders ("Photos from YYYY" / "Fotos de YYYY") before album folders
  files.sort((a, b) => {
    const aYear = /(?:photos from|fotos de)\s+\d{4}/i.test(a) ? 0 : 1;
    const bYear = /(?:photos from|fotos de)\s+\d{4}/i.test(b) ? 0 : 1;
    if (aYear !== bYear) return aYear - bYear;
    return a.localeCompare(b);
  });
  return files;
}

function scanCachePath(config: AppConfig): string {
  return path.join(config.resolvedDataDir, 'last-takeout-scan.json');
}

export async function loadCachedTakeoutScan(config: AppConfig): Promise<TakeoutScanReport | null> {
  try {
    const raw = await fs.readFile(scanCachePath(config), 'utf8');
    return JSON.parse(raw) as TakeoutScanReport;
  } catch {
    return null;
  }
}

export async function scanTakeout(
  db: Db,
  config: AppConfig,
  takeoutPath: string,
  ctx?: JobContext,
): Promise<TakeoutScanReport> {
  const resolvedRoot = path.resolve(takeoutPath);
  const stat = await fs.stat(resolvedRoot);
  if (!stat.isDirectory()) {
    throw new Error(`La ruta no es una carpeta válida: ${resolvedRoot}`);
  }

  ctx?.setPhase('Buscando archivos multimedia en Takeout', 0);
  const mediaPaths = await walkTakeoutMedia(resolvedRoot);
  ctx?.setPhase('Comparando hashes y metadatos contra tu biblioteca', mediaPaths.length);

  // Known sha256 in library (active + trashed)
  const libRows = db
    .prepare(
      `SELECT id, rel_path, sha256, phash, taken_at
       FROM media
       WHERE status IN ('active', 'trashed')`,
    )
    .all() as Array<{
      id: number;
      rel_path: string;
      sha256: string | null;
      phash: string | null;
      taken_at: number | null;
    }>;

  const libHashSet = new Set<string>();
  const libPhashRows: Array<{
    id: number;
    rel_path: string;
    phash: string;
    taken_at: number | null;
  }> = [];

  for (const r of libRows) {
    if (r.sha256) libHashSet.add(r.sha256);
    if (r.phash && r.phash.length === 16) {
      libPhashRows.push({
        id: r.id,
        rel_path: r.rel_path,
        phash: r.phash,
        taken_at: r.taken_at,
      });
    }
  }

  const seenTakeoutHashes = new Set<string>();
  let internalDuplicatesSkipped = 0;
  let exactMatches = 0;
  const nearMatches: TakeoutNearMatch[] = [];
  const items: TakeoutItem[] = [];
  let newFilesCount = 0;
  let newBytes = 0;

  for (let i = 0; i < mediaPaths.length; i++) {
    const srcPath = mediaPaths[i];
    const name = path.basename(srcPath);
    const ext = path.extname(name).toLowerCase();
    const kind = getMediaKind(ext)!;

    try {
      const fstat = await fs.stat(srcPath);
      if (fstat.size === 0) continue;

      const sha256 = await computeFileSha256(srcPath);
      if (seenTakeoutHashes.has(sha256)) {
        internalDuplicatesSkipped++;
        if ((i + 1) % 25 === 0 || i + 1 === mediaPaths.length) {
          ctx?.setProgress(i + 1, mediaPaths.length);
        }
        continue;
      }
      seenTakeoutHashes.add(sha256);

      if (libHashSet.has(sha256)) {
        exactMatches++;
        if ((i + 1) % 25 === 0 || i + 1 === mediaPaths.length) {
          ctx?.setProgress(i + 1, mediaPaths.length);
        }
        continue;
      }

      const jsonDateMs = await findSidecarDateMs(srcPath);
      const fallbackMtime = Math.floor(fstat.mtimeMs);
      const meta =
        kind === 'photo'
          ? await extractPhotoMetadata(srcPath, fallbackMtime)
          : await extractVideoMetadata(srcPath, fallbackMtime);
      const takenAt = meta.hasExifDate ? meta.takenAt : (jsonDateMs ?? fallbackMtime);

      let phash: string | null = null;
      let nearMatch: TakeoutNearMatch | undefined;

      if (kind === 'photo' && libPhashRows.length > 0) {
        try {
          const { pipeline } = await decodeImageToSharp(srcPath, ext);
          phash = await computeDHashFromSharp(pipeline);

          for (const lib of libPhashRows) {
            if (lib.taken_at !== null && Math.abs(takenAt - lib.taken_at) <= 2000) {
              const dist = hammingDistance(phash, lib.phash);
              if (dist <= 4) {
                nearMatch = {
                  srcPath,
                  name,
                  takenAt,
                  matchedLibraryId: lib.id,
                  matchedRelPath: lib.rel_path,
                  hamming: dist,
                };
                break;
              }
            }
          }
        } catch {
          // Proceed without phash if decode fails
        }
      }

      if (nearMatch) {
        nearMatches.push(nearMatch);
        items.push({
          srcPath,
          name,
          ext,
          kind,
          size: fstat.size,
          sha256,
          phash,
          takenAt,
          hasExifDate: meta.hasExifDate,
          jsonDateMs,
          classification: 'near',
          matchedLibraryId: nearMatch.matchedLibraryId,
          matchedRelPath: nearMatch.matchedRelPath,
          hamming: nearMatch.hamming,
        });
      } else {
        newFilesCount++;
        newBytes += fstat.size;
        items.push({
          srcPath,
          name,
          ext,
          kind,
          size: fstat.size,
          sha256,
          phash,
          takenAt,
          hasExifDate: meta.hasExifDate,
          jsonDateMs,
          classification: 'new',
        });
      }
    } catch {
      // Skip unreadable file
    }

    if ((i + 1) % 10 === 0 || i + 1 === mediaPaths.length) {
      ctx?.setProgress(i + 1, mediaPaths.length);
    }
  }

  const report: TakeoutScanReport = {
    takeoutPath: resolvedRoot,
    scannedAt: Date.now(),
    totalFiles: mediaPaths.length,
    internalDuplicatesSkipped,
    exactMatches,
    nearMatches,
    newFilesCount,
    newBytes,
    items,
  };

  await fs.mkdir(config.resolvedDataDir, { recursive: true });
  await fs.writeFile(scanCachePath(config), JSON.stringify(report), 'utf8');
  return report;
}

async function uniqueCopyDest(destDir: string, fileName: string): Promise<string> {
  const target = path.join(destDir, fileName);
  try {
    await fs.access(target);
    const parsed = path.parse(fileName);
    return path.join(destDir, `${parsed.name}_${Date.now()}${parsed.ext}`);
  } catch {
    return target;
  }
}

export async function runTakeoutImport(
  config: AppConfig,
  options: { includeNearSrcPaths?: string[] } = {},
  ctx?: JobContext,
): Promise<{ imported: number; skipped: number; failed: number }> {
  const report = await loadCachedTakeoutScan(config);
  if (!report) {
    throw new Error('Primero debes analizar una carpeta de Takeout');
  }

  const nearAllow = new Set(options.includeNearSrcPaths ?? []);
  const toImport = report.items.filter(
    (item) => item.classification === 'new' || nearAllow.has(item.srcPath),
  );

  ctx?.setPhase('Copiando fotos nuevas a la biblioteca', toImport.length);
  let imported = 0;
  let failed = 0;

  for (let i = 0; i < toImport.length; i++) {
    const item = toImport[i];
    const year = new Date(item.takenAt || Date.now()).getFullYear();
    const destDir = path.join(config.resolvedLibraryRoot, 'Google Fotos (Takeout)', String(year));
    try {
      await fs.mkdir(destDir, { recursive: true });
      const destPath = await uniqueCopyDest(destDir, item.name);
      await withFileRetry(() => fs.copyFile(item.srcPath, destPath));
      if (!item.hasExifDate && item.jsonDateMs) {
        const dt = new Date(item.jsonDateMs);
        await fs.utimes(destPath, dt, dt);
      }
      imported++;
    } catch {
      failed++;
    }
    if ((i + 1) % 10 === 0 || i + 1 === toImport.length) {
      ctx?.setProgress(i + 1, toImport.length);
    }
  }

  return {
    imported,
    skipped: report.items.length - toImport.length,
    failed,
  };
}
