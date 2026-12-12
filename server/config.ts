import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const ThresholdsSchema = z.object({
  blurSharpness: z.number().min(0).default(60),
  minBrightness: z.number().min(0).max(255).default(20),
  maxBrightness: z.number().min(0).max(255).default(245),
  minMegapixels: z.number().min(0).default(0.5),
  screenshotScoreMin: z.number().int().min(1).default(3),
  burstWindowSeconds: z.number().min(1).default(120),
  burstHammingMax: z.number().int().min(0).max(64).default(10),
  globalSimilarHammingMax: z.number().int().min(0).max(64).default(4),
  albumGapHours: z.number().min(0.5).default(6),
  albumJumpKm: z.number().min(1).default(50),
  albumMinCount: z.number().int().min(2).default(15),
});

export const ConfigSchema = z.object({
  libraryRoot: z.string().min(1).default('C:\\Users\\username\\Pictures\\Photos'),
  trashDir: z.string().min(1).default('C:\\Users\\username\\Pictures\\CullroomTrash'),
  dataDir: z.string().min(1).default('.data'),
  port: z.number().int().min(1).max(65535).default(5178),
  takeoutDefaultPath: z.string().default('C:\\Users\\username\\Downloads\\Takeout'),
  folderPriority: z.array(z.string()).default([
    '*\\De mi cámara',
    '*\\Retratos',
    '*\\Cámara lenta',
    '*\\Cine',
    '*\\Selfies',
    '*\\Panorámicas',
    '*\\Grabaciones de pantalla',
    '*\\Capturas',
    '*\\WhatsApp',
    '*\\Instagram',
    '*\\Snapchat',
    '*\\Live Photos',
    '*\\Favoritos',
    '*\\Vídeos',
    '*\\Recientes',
    '*\\Guardados recientemente',
  ]),
  thresholds: ThresholdsSchema.default(() => ThresholdsSchema.parse({})),
  geminiApiKey: z.string().default(''),
});

export type AppConfig = z.infer<typeof ConfigSchema> & {
  configPath: string;
  baseDir: string;
  resolvedLibraryRoot: string;
  resolvedTrashDir: string;
  resolvedDataDir: string;
};

export interface CliArgs {
  configPath?: string;
  lan: boolean;
  port?: number;
}

export function parseCliArgs(argv: string[] = process.argv.slice(2)): CliArgs {
  let configPath: string | undefined;
  let lan = false;
  let port: number | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--lan') {
      lan = true;
    } else if (arg === '--config' && argv[i + 1]) {
      configPath = argv[++i];
    } else if (arg.startsWith('--config=')) {
      configPath = arg.slice('--config='.length);
    } else if (arg === '--port' && argv[i + 1]) {
      port = Number(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length));
    }
  }

  return { configPath, lan, port: Number.isFinite(port) ? port : undefined };
}

export function getRepoRoot(): string {
  return path.resolve(import.meta.dirname, '..');
}

function resolveMaybeRelative(baseDir: string, target: string): string {
  return path.isAbsolute(target) ? path.normalize(target) : path.resolve(baseDir, target);
}

export function loadConfig(explicitPath?: string, portOverride?: number): AppConfig {
  const repoRoot = getRepoRoot();
  const configPath = explicitPath
    ? path.resolve(explicitPath)
    : path.join(repoRoot, 'config.json');
  const examplePath = path.join(repoRoot, 'config.example.json');

  let raw: Record<string, unknown> = {};
  let baseDir = path.dirname(configPath);

  if (fs.existsSync(configPath)) {
    const content = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
    raw = JSON.parse(content) as Record<string, unknown>;
  } else if (fs.existsSync(examplePath)) {
    const content = fs.readFileSync(examplePath, 'utf8').replace(/^\uFEFF/, '');
    raw = JSON.parse(content) as Record<string, unknown>;
    baseDir = repoRoot;
  }

  const parsed = ConfigSchema.parse(raw);
  const port = portOverride ?? parsed.port;

  return {
    ...parsed,
    port,
    configPath,
    baseDir,
    resolvedLibraryRoot: resolveMaybeRelative(baseDir, parsed.libraryRoot),
    resolvedTrashDir: resolveMaybeRelative(baseDir, parsed.trashDir),
    resolvedDataDir: resolveMaybeRelative(baseDir, parsed.dataDir),
  };
}

export function saveConfigUpdates(
  current: AppConfig,
  updates: Partial<z.infer<typeof ConfigSchema>>,
): AppConfig {
  const nextRaw = ConfigSchema.parse({
    libraryRoot: updates.libraryRoot ?? current.libraryRoot,
    trashDir: updates.trashDir ?? current.trashDir,
    dataDir: updates.dataDir ?? current.dataDir,
    port: updates.port ?? current.port,
    takeoutDefaultPath: updates.takeoutDefaultPath ?? current.takeoutDefaultPath,
    folderPriority: updates.folderPriority ?? current.folderPriority,
    thresholds: updates.thresholds
      ? { ...current.thresholds, ...updates.thresholds }
      : current.thresholds,
    geminiApiKey: updates.geminiApiKey ?? current.geminiApiKey,
  });

  fs.mkdirSync(path.dirname(current.configPath), { recursive: true });
  fs.writeFileSync(current.configPath, JSON.stringify(nextRaw, null, 2) + '\n', 'utf8');
  return loadConfig(current.configPath, nextRaw.port);
}
