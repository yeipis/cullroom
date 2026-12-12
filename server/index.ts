import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { generateAiAlbumNames } from './analysis/aiNames.js';
import { getDuplicateGroups } from './analysis/duplicates.js';
import { recomputeRuleFlags, runFullAnalysis } from './analysis/index.js';
import { getRepoRoot, loadConfig, parseCliArgs, saveConfigUpdates } from './config.js';
import { type MediaRow, openDb } from './db.js';
import { decodeImageToSharp } from './imaging/decode.js';
import {
  generatePreview,
  generateThumbnailFromSharp,
  generateVideoThumbnail,
} from './imaging/thumbs.js';
import { loadCachedTakeoutScan, runTakeoutImport, scanTakeout } from './importTakeout.js';
import { JobManager } from './jobs.js';
import { runScan } from './scanner/index.js';
import { computeLibraryStats } from './stats.js';
import { emptyTrash, moveToTrash, restoreFromTrash, safeMoveFile } from './trash.js';

interface UndoAction {
  type: 'keep' | 'delete';
  id?: number;
  prevDecision?: 'keep' | null;
  prevReviewedAt?: number | null;
  trashedIds?: number[];
}

function getMimeType(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.heic':
      return 'image/heic';
    case '.heif':
      return 'image/heif';
    case '.mov':
      return 'video/quicktime';
    case '.mp4':
    case '.m4v':
      return 'video/mp4';
    case '.avi':
      return 'video/x-msvideo';
    default:
      return 'application/octet-stream';
  }
}

function sanitizeFolderName(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/g, '')
    .trim()
    .slice(0, 80) || 'Album';
}

function parseFlags(flagsJson: string): string[] {
  try {
    return JSON.parse(flagsJson || '[]') as string[];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const cli = parseCliArgs();
  let config = loadConfig(cli.configPath, cli.port);
  const db = openDb(config.resolvedDataDir);
  const jobs = new JobManager();
  const undoStack: UndoAction[] = [];

  const app = Fastify({ logger: false });
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const str = typeof body === 'string' ? body.trim() : '';
    if (!str) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(str));
    } catch (err) {
      done(err as Error, undefined);
    }
  });
  await app.register(fastifyCookie);

  const lanToken = cli.lan ? crypto.randomBytes(24).toString('hex') : null;

  if (lanToken) {
    app.addHook('onRequest', async (req, reply) => {
      const q = (req.query as Record<string, string | undefined>) ?? {};
      const headerToken = req.headers['x-auth-token'];
      const cookieToken = req.cookies?.pc_token;

      if (q.t && q.t === lanToken) {
        reply.setCookie('pc_token', lanToken, {
          path: '/',
          httpOnly: true,
          sameSite: 'lax',
        });
        return;
      }

      if (req.url.startsWith('/api/')) {
        const ok =
          cookieToken === lanToken ||
          (typeof headerToken === 'string' && headerToken === lanToken);
        if (!ok) {
          reply.code(401).send({ error: 'Token LAN inválido o ausente' });
          return reply;
        }
      }
    });
  }

  // Stats
  app.get('/api/stats', async () => {
    return computeLibraryStats(db, config, undoStack.length > 0);
  });

  // Jobs
  app.get('/api/jobs', async () => {
    return { jobs: jobs.getJobs() };
  });

  app.post('/api/scan', async (_req, reply) => {
    if (jobs.hasRunning(['scan', 'analyze', 'import-run'])) {
      return reply.code(409).send({ error: 'Ya hay una tarea en ejecución' });
    }
    const job = jobs.startJob('scan', 'Iniciando escaneo', (ctx) =>
      runScan(db, config, ctx),
    );
    return { job };
  });

  app.post('/api/analyze', async (_req, reply) => {
    if (jobs.hasRunning(['scan', 'analyze', 'import-run'])) {
      return reply.code(409).send({ error: 'Ya hay una tarea en ejecución' });
    }
    const job = jobs.startJob('analyze', 'Preparando análisis de imágenes', (ctx) =>
      runFullAnalysis(db, config, ctx),
    );
    return { job };
  });

  // Media listing with cursor pagination
  app.get('/api/media', async (req) => {
    const q = (req.query as Record<string, string | undefined>) ?? {};
    const filter = q.filter ?? 'all';
    const folder = q.folder;
    const albumId = q.albumId ? Number(q.albumId) : null;
    const similarGroupId = q.similarGroupId ? Number(q.similarGroupId) : null;
    const limit = Math.min(200, Math.max(1, Number(q.limit ?? 60)));
    const offset = Math.max(0, Number(q.cursor ?? 0));

    const where: string[] = [`m.status = 'active'`];
    const params: Array<string | number> = [];

    if (filter === 'unreviewed') {
      where.push(`m.decision IS NULL`);
      where.push(`NOT (m.kind = 'video' AND m.live_pair_id IS NOT NULL)`);
    } else if (filter === 'recommended') {
      where.push(
        `(m.flags LIKE '%"screenshot"%' OR m.flags LIKE '%"blurry"%' OR m.flags LIKE '%"dark"%' OR m.flags LIKE '%"overexposed"%' OR m.flags LIKE '%"low_res"%' OR m.flags LIKE '%"similar"%')`,
      );
      where.push(`m.decision IS NULL`);
    } else if (filter === 'screenshots') {
      where.push(`m.flags LIKE '%"screenshot"%'`);
    } else if (filter === 'lowquality') {
      where.push(
        `(m.flags LIKE '%"blurry"%' OR m.flags LIKE '%"dark"%' OR m.flags LIKE '%"overexposed"%' OR m.flags LIKE '%"low_res"%')`,
      );
    } else if (filter === 'similar') {
      where.push(`m.flags LIKE '%"similar"%'`);
    }

    if (folder) {
      where.push(`m.dir = ?`);
      params.push(folder);
    }

    let joinClause = '';
    if (albumId) {
      joinClause += ` JOIN album_media am ON am.media_id = m.id AND am.album_id = ? `;
      params.unshift(albumId);
    }
    if (similarGroupId) {
      joinClause += ` JOIN similar_groups sg ON sg.media_id = m.id AND sg.group_id = ? `;
      params.unshift(similarGroupId);
    }

    const sql = `
      SELECT m.*
      FROM media m
      ${joinClause}
      WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(m.taken_at, m.mtime) DESC, m.id DESC
      LIMIT ? OFFSET ?
    `;

    const rows = db.prepare(sql).all(...params, limit + 1, offset) as MediaRow[];
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    return {
      items: page.map((r) => ({ ...r, parsedFlags: parseFlags(r.flags) })),
      nextCursor: hasMore ? String(offset + limit) : null,
    };
  });

  app.get('/api/media/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'ID inválido' });
    }
    const row = db.prepare(`SELECT * FROM media WHERE id = ?`).get(id) as MediaRow | undefined;
    if (!row) return reply.code(404).send({ error: 'No encontrado' });

    const livePair = row.live_pair_id
      ? (db.prepare(`SELECT id, rel_path, name, kind, ext FROM media WHERE id = ?`).get(row.live_pair_id) ??
        null)
      : null;

    return { ...row, parsedFlags: parseFlags(row.flags), livePair };
  });

  function resolveMediaFilePath(row: MediaRow): string | null {
    if (row.status === 'active') {
      return path.join(config.resolvedLibraryRoot, row.rel_path);
    }
    if (row.status === 'trashed') {
      const tr = db
        .prepare(`SELECT trash_abs FROM trash WHERE media_id = ? ORDER BY id DESC LIMIT 1`)
        .get(row.id) as { trash_abs: string } | undefined;
      return tr?.trash_abs ?? null;
    }
    return null;
  }

  const inFlightThumbs = new Map<number, Promise<void>>();
  let activeThumbWorkers = 0;
  const thumbQueue: Array<() => void> = [];

  async function withThumbLimit<T>(fn: () => Promise<T>): Promise<T> {
    if (activeThumbWorkers >= 4) {
      await new Promise<void>((resolve) => thumbQueue.push(resolve));
    }
    activeThumbWorkers++;
    try {
      return await fn();
    } finally {
      activeThumbWorkers--;
      const next = thumbQueue.shift();
      if (next) next();
    }
  }

  async function ensureThumbnail(row: MediaRow, absPath: string, thumbPath: string): Promise<void> {
    const existing = inFlightThumbs.get(row.id);
    if (existing) return existing;

    const job = withThumbLimit(async () => {
      if (fs.existsSync(thumbPath)) return;
      if (row.kind === 'video') {
        await generateVideoThumbnail(absPath, thumbPath);
      } else {
        const { pipeline } = await decodeImageToSharp(absPath, row.ext);
        await generateThumbnailFromSharp(pipeline, thumbPath);
      }
    }).finally(() => {
      inFlightThumbs.delete(row.id);
    });

    inFlightThumbs.set(row.id, job);
    return job;
  }

  app.get('/api/media/:id/thumb', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'ID inválido' });
    const thumbPath = path.join(config.resolvedDataDir, 'thumbs', `${id}.webp`);
    try {
      const data = await fsp.readFile(thumbPath);
      return reply.type('image/webp').header('Cache-Control', 'public, max-age=86400').send(data);
    } catch {
      const row = db.prepare(`SELECT * FROM media WHERE id = ?`).get(id) as MediaRow | undefined;
      if (!row) return reply.code(404).send({ error: 'No encontrado' });

      const absPath = resolveMediaFilePath(row);
      if (!absPath || !fs.existsSync(absPath)) {
        return reply.code(404).send({ error: 'Archivo no disponible en disco' });
      }

      try {
        await ensureThumbnail(row, absPath, thumbPath);
        const data = await fsp.readFile(thumbPath);
        return reply.type('image/webp').header('Cache-Control', 'public, max-age=86400').send(data);
      } catch {
        return reply.code(404).send({ error: 'No se pudo generar la miniatura' });
      }
    }
  });

  app.get('/api/media/:id/preview', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'ID inválido' });
    const row = db.prepare(`SELECT * FROM media WHERE id = ?`).get(id) as MediaRow | undefined;
    if (!row) return reply.code(404).send({ error: 'No encontrado' });

    const absPath = resolveMediaFilePath(row);
    if (!absPath || !fs.existsSync(absPath)) {
      return reply.code(404).send({ error: 'Archivo no disponible en disco' });
    }

    if (row.kind === 'video') {
      return reply.redirect(`/api/media/${id}/original`);
    }

    const lower = row.ext.toLowerCase();
    if (lower === '.jpg' || lower === '.jpeg' || lower === '.png' || lower === '.webp') {
      const stream = fs.createReadStream(absPath);
      return reply.type(getMimeType(lower)).send(stream);
    }

    const previewPath = path.join(config.resolvedDataDir, 'previews', `${id}.webp`);
    if (!fs.existsSync(previewPath)) {
      await generatePreview(absPath, row.ext, previewPath);
    }
    const stream = fs.createReadStream(previewPath);
    return reply.type('image/webp').header('Cache-Control', 'public, max-age=86400').send(stream);
  });

  app.get('/api/media/:id/original', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'ID inválido' });
    const row = db.prepare(`SELECT * FROM media WHERE id = ?`).get(id) as MediaRow | undefined;
    if (!row) return reply.code(404).send({ error: 'No encontrado' });

    const absPath = resolveMediaFilePath(row);
    if (!absPath) return reply.code(404).send({ error: 'Archivo no disponible' });

    let stat: fs.Stats;
    try {
      stat = await fsp.stat(absPath);
    } catch {
      return reply.code(404).send({ error: 'Archivo no encontrado en disco' });
    }

    const mime = getMimeType(row.ext);
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
        if (start >= stat.size || start > end) {
          return reply.code(416).header('Content-Range', `bytes */${stat.size}`).send();
        }
        const chunkSize = end - start + 1;
        reply
          .code(206)
          .header('Content-Range', `bytes ${start}-${end}/${stat.size}`)
          .header('Accept-Ranges', 'bytes')
          .header('Content-Length', chunkSize)
          .type(mime);
        return reply.send(fs.createReadStream(absPath, { start, end }));
      }
    }

    reply.header('Accept-Ranges', 'bytes').header('Content-Length', stat.size).type(mime);
    return reply.send(fs.createReadStream(absPath));
  });

  // Duplicates
  app.get('/api/duplicates', async () => {
    const groups = getDuplicateGroups(db, config.folderPriority);
    return {
      totalGroups: groups.length,
      reclaimableBytes: groups.reduce((acc, g) => acc + g.reclaimableBytes, 0),
      groups,
    };
  });

  app.post('/api/duplicates/resolve', async (req) => {
    const body = (req.body as {
      all?: boolean;
      groups?: Array<{ keepId: number }>;
    }) ?? {};

    const groups = getDuplicateGroups(db, config.folderPriority);
    const discardIds: number[] = [];

    if (body.all) {
      for (const g of groups) {
        for (const item of g.items) {
          if (item.id !== g.keeperId) discardIds.push(item.id);
        }
      }
    } else if (Array.isArray(body.groups)) {
      const keepSet = new Set(body.groups.map((x) => x.keepId));
      for (const g of groups) {
        const customKeeper = g.items.find((x) => keepSet.has(x.id));
        if (!customKeeper) continue;
        for (const item of g.items) {
          if (item.id !== customKeeper.id) discardIds.push(item.id);
        }
      }
    }

    const res = await moveToTrash(db, config, discardIds, 'duplicate');
    if (res.trashedIds.length > 0) {
      undoStack.push({ type: 'delete', trashedIds: res.trashedIds });
    }
    return res;
  });

  // Similar groups
  app.get('/api/similar', async () => {
    const rows = db
      .prepare(
        `SELECT sg.group_id, sg.is_best, m.*
         FROM similar_groups sg
         JOIN media m ON m.id = sg.media_id
         WHERE m.status = 'active'
         ORDER BY sg.group_id ASC, sg.is_best DESC, COALESCE(m.sharpness, 0) DESC`,
      )
      .all() as Array<MediaRow & { group_id: number; is_best: number }>;

    const byGroup = new Map<
      number,
      { groupId: number; bestId: number; items: Array<MediaRow & { is_best: number; parsedFlags: string[] }> }
    >();

    for (const r of rows) {
      let g = byGroup.get(r.group_id);
      if (!g) {
        g = { groupId: r.group_id, bestId: r.id, items: [] };
        byGroup.set(r.group_id, g);
      }
      if (r.is_best === 1) g.bestId = r.id;
      g.items.push({ ...r, parsedFlags: parseFlags(r.flags) });
    }

    const groups = [...byGroup.values()].filter((g) => g.items.length >= 2);
    return { totalGroups: groups.length, groups };
  });

  app.post('/api/similar/resolve', async (req, reply) => {
    const body = (req.body as { groupId?: number; keepId?: number }) ?? {};
    if (!body.groupId) return reply.code(400).send({ error: 'Falta groupId' });

    const rows = db
      .prepare(
        `SELECT sg.media_id, sg.is_best
         FROM similar_groups sg
         JOIN media m ON m.id = sg.media_id
         WHERE sg.group_id = ? AND m.status = 'active'`,
      )
      .all(body.groupId) as Array<{ media_id: number; is_best: number }>;

    if (rows.length < 2) return { trashedIds: [], failed: [] };
    const keepId =
      body.keepId && rows.some((r) => r.media_id === body.keepId)
        ? body.keepId
        : (rows.find((r) => r.is_best === 1)?.media_id ?? rows[0].media_id);

    const discardIds = rows.filter((r) => r.media_id !== keepId).map((r) => r.media_id);
    const res = await moveToTrash(db, config, discardIds, 'similar');
    if (res.trashedIds.length > 0) {
      undoStack.push({ type: 'delete', trashedIds: res.trashedIds });
    }
    return res;
  });

  // Swipe / batch decisions & Undo
  app.post('/api/decision', async (req, reply) => {
    const body = (req.body as {
      id?: number;
      ids?: number[];
      decision?: 'keep' | 'delete';
      reason?: string;
    }) ?? {};

    const targetIds = Array.isArray(body.ids)
      ? body.ids
      : typeof body.id === 'number'
        ? [body.id]
        : [];

    if (targetIds.length === 0 || (body.decision !== 'keep' && body.decision !== 'delete')) {
      return reply.code(400).send({ error: 'Solicitud de decisión inválida' });
    }

    if (body.decision === 'keep') {
      const now = Date.now();
      const getPrev = db.prepare(`SELECT decision, reviewed_at FROM media WHERE id = ?`);
      const upd = db.prepare(`UPDATE media SET decision = 'keep', reviewed_at = ? WHERE id = ?`);

      for (const id of targetIds) {
        const prev = getPrev.get(id) as { decision: 'keep' | null; reviewed_at: number | null } | undefined;
        if (!prev) continue;
        upd.run(now, id);
        undoStack.push({
          type: 'keep',
          id,
          prevDecision: prev.decision,
          prevReviewedAt: prev.reviewed_at,
        });
      }
      return { ok: true, decision: 'keep', count: targetIds.length };
    }

    const res = await moveToTrash(db, config, targetIds, body.reason ?? 'swipe');
    if (res.trashedIds.length > 0) {
      undoStack.push({ type: 'delete', trashedIds: res.trashedIds });
    }
    return { ok: true, decision: 'delete', ...res };
  });

  app.post('/api/undo', async () => {
    const last = undoStack.pop();
    if (!last) return { undone: false };

    if (last.type === 'keep' && last.id) {
      db.prepare(`UPDATE media SET decision = ?, reviewed_at = ? WHERE id = ?`).run(
        last.prevDecision ?? null,
        last.prevReviewedAt ?? null,
        last.id,
      );
      return { undone: true, type: 'keep', ids: [last.id] };
    }

    if (last.type === 'delete' && last.trashedIds && last.trashedIds.length > 0) {
      const res = await restoreFromTrash(db, last.trashedIds);
      return { undone: true, type: 'delete', ids: res.restoredIds };
    }

    return { undone: false };
  });

  // Trash
  app.get('/api/trash', async () => {
    const rows = db
      .prepare(
        `SELECT t.*, m.rel_path, m.dir, m.name, m.kind, m.ext, m.size, m.taken_at, m.live_pair_id
         FROM trash t
         JOIN media m ON m.id = t.media_id
         ORDER BY t.trashed_at DESC, t.id DESC`,
      )
      .all() as Array<Record<string, unknown>>;

    const totalBytes = rows.reduce((acc, r) => acc + Number(r.size ?? 0), 0);
    return {
      totalFiles: rows.length,
      totalBytes,
      items: rows,
    };
  });

  app.post('/api/trash/restore', async (req) => {
    const body = (req.body as { ids?: number[] }) ?? {};
    const ids = Array.isArray(body.ids) ? body.ids : [];
    return restoreFromTrash(db, ids);
  });

  app.post('/api/trash/empty', async (req, reply) => {
    const body = (req.body as { confirmCount?: number }) ?? {};
    if (typeof body.confirmCount !== 'number') {
      return reply.code(400).send({ error: 'Se requiere confirmCount' });
    }
    try {
      return await emptyTrash(db, body.confirmCount);
    } catch (err: unknown) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Albums
  app.get('/api/albums', async (req) => {
    const q = (req.query as Record<string, string | undefined>) ?? {};
    const includeDismissed = q.includeDismissed === '1';
    const albums = db
      .prepare(
        `SELECT a.*,
           (SELECT COUNT(*) FROM album_media am JOIN media m ON m.id = am.media_id WHERE am.album_id = a.id AND m.status = 'active') AS count
         FROM albums a
         ${includeDismissed ? '' : "WHERE a.status != 'dismissed'"}
         ORDER BY a.start_ms DESC`,
      )
      .all() as Array<{
        id: number;
        title: string;
        start_ms: number;
        end_ms: number;
        lat: number | null;
        lon: number | null;
        place: string | null;
        status: string;
        count: number;
      }>;

    const getCovers = db.prepare(
      `SELECT m.id
       FROM album_media am
       JOIN media m ON m.id = am.media_id
       WHERE am.album_id = ? AND m.status = 'active'
       ORDER BY COALESCE(m.taken_at, m.mtime) ASC
       LIMIT 4`,
    );

    return {
      albums: albums
        .filter((a) => a.count > 0)
        .map((a) => ({
          ...a,
          coverIds: (getCovers.all(a.id) as Array<{ id: number }>).map((x) => x.id),
        })),
    };
  });

  app.post('/api/albums/:id/accept', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`UPDATE albums SET status = 'accepted' WHERE id = ?`).run(id);
    return { ok: true };
  });

  app.post('/api/albums/:id/dismiss', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`UPDATE albums SET status = 'dismissed' WHERE id = ?`).run(id);
    return { ok: true };
  });

  app.post('/api/albums/:id/rename', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body as { title?: string }) ?? {};
    const title = body.title?.trim();
    if (!title) return reply.code(400).send({ error: 'El título no puede estar vacío' });
    db.prepare(`UPDATE albums SET title = ? WHERE id = ?`).run(title.slice(0, 100), id);
    return { ok: true, title };
  });

  app.post('/api/albums/:id/move-to-folder', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body as { confirm?: boolean }) ?? {};
    if (!body.confirm) {
      return reply.code(400).send({ error: 'Se requiere confirmación explícita' });
    }

    const album = db.prepare(`SELECT * FROM albums WHERE id = ?`).get(id) as
      | { id: number; title: string }
      | undefined;
    if (!album) return reply.code(404).send({ error: 'Álbum no encontrado' });

    const folderName = sanitizeFolderName(album.title);
    const items = db
      .prepare(
        `SELECT m.*
         FROM album_media am
         JOIN media m ON m.id = am.media_id
         WHERE am.album_id = ? AND m.status = 'active'`,
      )
      .all(id) as MediaRow[];

    const selectRow = db.prepare(`SELECT * FROM media WHERE id = ? AND status = 'active'`);
    const toMove = new Map<number, MediaRow>();
    for (const m of items) {
      toMove.set(m.id, m);
      if (m.live_pair_id) {
        const pair = selectRow.get(m.live_pair_id) as MediaRow | undefined;
        if (pair) toMove.set(pair.id, pair);
      }
    }

    let moved = 0;
    const updPath = db.prepare(`UPDATE media SET rel_path = ?, dir = ? WHERE id = ?`);

    for (const m of toMove.values()) {
      const src = path.join(config.resolvedLibraryRoot, m.rel_path);
      const nextRel = `${folderName}/${m.name}`.normalize('NFC');
      if (nextRel === m.rel_path) continue;
      const dest = path.join(config.resolvedLibraryRoot, nextRel);
      if (fs.existsSync(dest)) continue;
      await safeMoveFile(src, dest);
      updPath.run(nextRel, folderName, m.id);
      moved++;
    }

    db.prepare(`UPDATE albums SET status = 'accepted' WHERE id = ?`).run(id);
    return { ok: true, moved, folderName };
  });

  app.post('/api/albums/ai-names', async (_req, reply) => {
    if (jobs.hasRunning(['ai-names'])) {
      return reply.code(409).send({ error: 'Ya hay una generación de títulos en curso' });
    }
    const job = jobs.startJob('ai-names', 'Generando títulos con Gemini', async () =>
      generateAiAlbumNames(db, config),
    );
    return { job };
  });

  // Takeout Import
  app.get('/api/import/last', async () => {
    const cached = await loadCachedTakeoutScan(config);
    return { report: cached };
  });

  app.post('/api/import/scan', async (req, reply) => {
    const body = (req.body as { path?: string }) ?? {};
    const targetPath = body.path?.trim() || config.takeoutDefaultPath;
    if (!targetPath) return reply.code(400).send({ error: 'Falta la ruta de Takeout' });
    if (jobs.hasRunning(['import-scan', 'import-run'])) {
      return reply.code(409).send({ error: 'Ya hay una tarea de importación en curso' });
    }
    const job = jobs.startJob('import-scan', 'Analizando carpeta Takeout', (ctx) =>
      scanTakeout(db, config, targetPath, ctx),
    );
    return { job };
  });

  app.post('/api/import/run', async (req, reply) => {
    const body = (req.body as { includeNearSrcPaths?: string[] }) ?? {};
    if (jobs.hasRunning(['import-scan', 'import-run', 'scan', 'analyze'])) {
      return reply.code(409).send({ error: 'Ya hay una tarea en ejecución' });
    }
    const job = jobs.startJob('import-run', 'Importando fotos nuevas desde Takeout', (ctx) =>
      runTakeoutImport(config, { includeNearSrcPaths: body.includeNearSrcPaths }, ctx),
    );
    return { job };
  });

  // Config
  app.get('/api/config', async () => {
    return {
      libraryRoot: config.libraryRoot,
      trashDir: config.trashDir,
      dataDir: config.dataDir,
      port: config.port,
      takeoutDefaultPath: config.takeoutDefaultPath,
      folderPriority: config.folderPriority,
      thresholds: config.thresholds,
      hasGeminiKey: Boolean(config.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim()),
    };
  });

  app.put('/api/config', async (req) => {
    const body = (req.body as Record<string, unknown>) ?? {};
    config = saveConfigUpdates(config, {
      folderPriority: Array.isArray(body.folderPriority)
        ? (body.folderPriority as string[])
        : undefined,
      thresholds:
        body.thresholds && typeof body.thresholds === 'object'
          ? (body.thresholds as typeof config.thresholds)
          : undefined,
      takeoutDefaultPath:
        typeof body.takeoutDefaultPath === 'string' ? body.takeoutDefaultPath : undefined,
      geminiApiKey:
        typeof body.geminiApiKey === 'string' ? body.geminiApiKey : undefined,
    });
    recomputeRuleFlags(db, config);
    return { ok: true };
  });

  // Static web/dist + SPA fallback
  const distDir = path.join(getRepoRoot(), 'web', 'dist');
  if (fs.existsSync(distDir)) {
    await app.register(fastifyStatic, {
      root: distDir,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'Ruta API no encontrada' });
      }
      return reply.sendFile('index.html');
    });
  }

  const host = cli.lan ? '0.0.0.0' : '127.0.0.1';
  await app.listen({ host, port: config.port });

  console.log(`cullroom escuchando en http://127.0.0.1:${config.port}`);
  if (lanToken) {
    console.log(`Modo --lan activo. Abre desde tu iPhone en la misma Wi-Fi:`);
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
      for (const iface of list ?? []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          console.log(`  http://${iface.address}:${config.port}/?t=${lanToken}`);
        }
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
