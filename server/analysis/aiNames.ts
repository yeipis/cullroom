import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type { AppConfig } from '../config.js';
import type { Db } from '../db.js';
import { formatDateRangeEs } from './albums.js';

export async function generateAiAlbumNames(
  db: Db,
  config: AppConfig,
): Promise<{ updated: number; skippedReason?: string }> {
  const apiKey = config.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { updated: 0, skippedReason: 'No hay clave API de Gemini configurada' };
  }

  const albums = db
    .prepare(`SELECT id, title, start_ms, end_ms, place FROM albums WHERE status = 'suggested'`)
    .all() as Array<{
      id: number;
      title: string;
      start_ms: number;
      end_ms: number;
      place: string | null;
    }>;

  if (albums.length === 0) return { updated: 0 };

  const ai = new GoogleGenAI({ apiKey });
  const thumbsDir = path.join(config.resolvedDataDir, 'thumbs');
  const updTitle = db.prepare(`UPDATE albums SET title = ? WHERE id = ?`);
  let updated = 0;

  for (const album of albums) {
    const sampleIds = db
      .prepare(
        `SELECT m.id
         FROM album_media am
         JOIN media m ON m.id = am.media_id
         WHERE am.album_id = ? AND m.status = 'active' AND m.kind = 'photo'
         ORDER BY m.taken_at ASC
         LIMIT 12`,
      )
      .all(album.id) as Array<{ id: number }>;

    if (sampleIds.length === 0) continue;

    // Pick up to 4 evenly spaced thumbs
    const picks: number[] = [];
    const step = Math.max(1, Math.floor(sampleIds.length / 4));
    for (let i = 0; i < sampleIds.length && picks.length < 4; i += step) {
      picks.push(sampleIds[i].id);
    }

    const imageInputs: Array<{ type: 'image'; data: string; mime_type: 'image/webp' }> = [];
    for (const id of picks) {
      try {
        const buf = await fs.readFile(path.join(thumbsDir, `${id}.webp`));
        imageInputs.push({
          type: 'image',
          data: buf.toString('base64'),
          mime_type: 'image/webp',
        });
      } catch {
        // Ignore missing thumb
      }
    }

    const countRow = db
      .prepare(`SELECT COUNT(*) AS c FROM album_media WHERE album_id = ?`)
      .get(album.id) as { c: number };
    const dateRange = formatDateRangeEs(album.start_ms, album.end_ms);
    const prompt = [
      'Genera un título corto y natural en español (máximo 5 palabras, sin comillas ni emojis) para un álbum de fotos.',
      `Fechas: ${dateRange}.`,
      album.place ? `Ubicación aproximada: ${album.place}.` : '',
      `Número de fotos/vídeos: ${countRow.c}.`,
      'Responde únicamente con el título sugerido.',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        store: false,
        input: [{ type: 'text', text: prompt }, ...imageInputs],
      });
      const candidate = interaction.output_text?.trim().replace(/^["'«]+|["'»]+$/g, '').split(/\r?\n/)[0]?.trim();
      if (candidate && candidate.length >= 2 && candidate.length <= 80) {
        updTitle.run(candidate, album.id);
        updated++;
      }
    } catch {
      // Fall back to existing heuristic title on API error
    }
  }

  return { updated };
}
