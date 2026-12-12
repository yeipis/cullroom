export interface MediaItem {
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
  parsedFlags?: string[];
  status: 'active' | 'trashed' | 'missing';
  decision: 'keep' | null;
  is_best?: number;
}

export interface JobRecord {
  id: string;
  type: 'scan' | 'analyze' | 'import-scan' | 'import-run' | 'ai-names';
  phase: string;
  progress: number;
  total: number;
  status: 'running' | 'done' | 'error';
  message?: string;
  error?: string;
  result?: unknown;
}

export interface StatsResponse {
  totalMedia: number;
  totalPhotos: number;
  totalVideos: number;
  totalBytes: number;
  analyzedCount: number;
  pendingAnalyzeCount: number;
  unreviewedCount: number;
  duplicateGroups: number;
  duplicateExtraFiles: number;
  duplicateReclaimableBytes: number;
  similarGroups: number;
  similarDiscardCount: number;
  screenshotsCount: number;
  lowQualityCount: number;
  recommendedCount: number;
  trashCount: number;
  trashBytes: number;
  albumsCount: number;
  undoAvailable: boolean;
  folders: Array<{ dir: string; count: number }>;
}

export interface DuplicateGroup {
  sha256: string;
  keeperId: number;
  reclaimableBytes: number;
  items: MediaItem[];
}

export interface SimilarGroup {
  groupId: number;
  bestId: number;
  items: MediaItem[];
}

export interface TrashItem {
  id: number;
  media_id: number;
  original_abs: string;
  trash_abs: string;
  reason: string;
  trashed_at: number;
  rel_path: string;
  dir: string;
  name: string;
  kind: 'photo' | 'video';
  ext: string;
  size: number;
  taken_at: number | null;
  live_pair_id: number | null;
}

export interface AlbumItem {
  id: number;
  title: string;
  start_ms: number;
  end_ms: number;
  lat: number | null;
  lon: number | null;
  place: string | null;
  status: 'suggested' | 'accepted' | 'dismissed';
  count: number;
  coverIds: number[];
}

export interface TakeoutScanReport {
  takeoutPath: string;
  scannedAt: number;
  totalFiles: number;
  internalDuplicatesSkipped: number;
  exactMatches: number;
  nearMatches: Array<{
    srcPath: string;
    name: string;
    takenAt: number;
    matchedLibraryId: number;
    matchedRelPath: string;
    hamming: number;
  }>;
  newFilesCount: number;
  newBytes: number;
}

export interface AppConfigResponse {
  libraryRoot: string;
  trashDir: string;
  dataDir: string;
  port: number;
  takeoutDefaultPath: string;
  folderPriority: string[];
  thresholds: {
    blurSharpness: number;
    minBrightness: number;
    maxBrightness: number;
    minMegapixels: number;
    screenshotScoreMin: number;
    burstWindowSeconds: number;
    burstHammingMax: number;
    globalSimilarHammingMax: number;
    albumGapHours: number;
    albumJumpKm: number;
    albumMinCount: number;
  };
  hasGeminiKey: boolean;
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // Ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export function formatNum(val: number | null | undefined): string {
  return (val ?? 0).toLocaleString('es-ES');
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

export function formatDateEs(ms: number | null | undefined): string {
  if (!ms) return 'Sin fecha';
  return new Date(ms).toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

const FLAG_LABELS: Record<string, string> = {
  screenshot: 'Captura',
  blurry: 'Borrosa',
  dark: 'Muy oscura',
  overexposed: 'Sobreexpuesta',
  low_res: 'Baja resolución',
  similar: 'Similar / ráfaga',
  duplicate: 'Duplicado exacto',
};

export function translateFlag(flag: string): string {
  return FLAG_LABELS[flag] ?? flag;
}
