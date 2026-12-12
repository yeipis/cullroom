import fs from 'node:fs/promises';
import path from 'node:path';

export const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);
export const VIDEO_EXTS = new Set(['.mov', '.mp4', '.avi', '.m4v']);

export interface WalkedFile {
  absPath: string;
  relPath: string;
  dir: string;
  name: string;
  stem: string;
  ext: string;
  kind: 'photo' | 'video';
  size: number;
  mtime: number;
}

export function shouldSkipDirName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    name.startsWith('.') ||
    lower.startsWith('_papelera') ||
    lower === '$recycle.bin' ||
    lower === 'system volume information' ||
    lower === 'node_modules'
  );
}

export function shouldSkipFileName(name: string): boolean {
  const lower = name.toLowerCase();
  if (name.startsWith('.')) return true;
  if (lower === 'desktop.ini' || lower === 'thumbs.db') return true;
  if (lower.includes('.tmp') || lower.endsWith('.drivedownload')) return true;
  if (lower.endsWith('.json')) return true;
  return false;
}

export function getMediaKind(ext: string): 'photo' | 'video' | null {
  const lower = ext.toLowerCase();
  if (PHOTO_EXTS.has(lower)) return 'photo';
  if (VIDEO_EXTS.has(lower)) return 'video';
  return null;
}

export function normalizeRelPath(libraryRoot: string, absPath: string): string {
  const rel = path.relative(libraryRoot, absPath);
  return rel.split(path.sep).join('/').normalize('NFC');
}

export async function walkLibraryFiles(libraryRoot: string): Promise<WalkedFile[]> {
  const results: WalkedFile[] = [];

  async function walkDir(currentDir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (shouldSkipDirName(entry.name)) continue;
        await walkDir(fullPath);
      } else if (entry.isFile()) {
        if (shouldSkipFileName(entry.name)) continue;
        const ext = path.extname(entry.name).toLowerCase();
        const kind = getMediaKind(ext);
        if (!kind) continue;

        let stat;
        try {
          stat = await fs.stat(fullPath);
        } catch {
          continue;
        }
        if (stat.size === 0) continue;

        const relPath = normalizeRelPath(libraryRoot, fullPath);
        const dir = path.posix.dirname(relPath);
        const name = path.posix.basename(relPath);
        const stem = name.slice(0, name.length - ext.length);

        results.push({
          absPath: fullPath,
          relPath,
          dir,
          name,
          stem,
          ext,
          kind,
          size: stat.size,
          mtime: Math.floor(stat.mtimeMs),
        });
      }
    }
  }

  await walkDir(libraryRoot);
  return results;
}
