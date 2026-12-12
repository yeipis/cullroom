import type { Db } from '../db.js';

let lastNominatimCall = 0;

function roundCoord(val: number): string {
  return val.toFixed(2);
}

export function getGeoCacheKey(lat: number, lon: number): string {
  return `${roundCoord(lat)},${roundCoord(lon)}`;
}

export async function reverseGeocodeCached(
  db: Db,
  lat: number,
  lon: number,
): Promise<string | null> {
  const key = getGeoCacheKey(lat, lon);
  const cached = db
    .prepare(`SELECT place FROM geocache WHERE key = ?`)
    .get(key) as { place: string } | undefined;
  if (cached) {
    return cached.place || null;
  }

  const now = Date.now();
  const waitMs = Math.max(0, 1100 - (now - lastNominatimCall));
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastNominatimCall = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat,
    )}&lon=${encodeURIComponent(lon)}&accept-language=es&zoom=10`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'cullroom-local/0.1 (local personal photo organizer)',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      address?: {
        city?: string;
        town?: string;
        village?: string;
        municipality?: string;
        county?: string;
        state?: string;
        country?: string;
      };
      name?: string;
    };
    const addr = data.address;
    const locality =
      addr?.city ??
      addr?.town ??
      addr?.village ??
      addr?.municipality ??
      addr?.county ??
      addr?.state ??
      data.name ??
      '';
    const clean = locality.trim();
    if (clean) {
      db.prepare(`INSERT OR REPLACE INTO geocache (key, place) VALUES (?, ?)`).run(key, clean);
      return clean;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
