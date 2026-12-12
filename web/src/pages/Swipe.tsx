import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  apiFetch,
  formatBytes,
  formatDateEs,
  type MediaItem,
  type StatsResponse,
  translateFlag,
} from '../api';

export function Swipe({
  stats,
  onChanged,
}: {
  stats: StatsResponse | null;
  onChanged: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSource = searchParams.get('source') ?? 'recommended';
  const initialFolder = searchParams.get('folder') ?? '';
  const albumId = searchParams.get('albumId');
  const similarGroupId = searchParams.get('similarGroupId');

  const [source, setSource] = useState(initialSource);
  const [folder, setFolder] = useState(initialFolder);
  const [queue, setQueue] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dragX, setDragX] = useState(0);

  const startXRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '50' });
      if (source === 'album' && albumId) {
        qs.set('filter', 'all');
        qs.set('albumId', albumId);
      } else if (source === 'similarGroup' && similarGroupId) {
        qs.set('filter', 'all');
        qs.set('similarGroupId', similarGroupId);
      } else if (source === 'folder' && folder) {
        qs.set('filter', 'unreviewed');
        qs.set('folder', folder);
      } else {
        qs.set('filter', source);
      }
      const res = await apiFetch<{ items: MediaItem[] }>(`/api/media?${qs.toString()}`);
      setQueue(res.items);
    } finally {
      setLoading(false);
    }
  }, [source, folder, albumId, similarGroupId]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const current = queue[0] ?? null;

  // Preload next 3 photo previews
  useEffect(() => {
    for (let i = 1; i <= 3; i++) {
      const next = queue[i];
      if (next && next.kind === 'photo') {
        const img = new Image();
        img.src = `/api/media/${next.id}/preview`;
      }
    }
  }, [queue]);

  const decide = useCallback(
    async (decision: 'keep' | 'delete') => {
      if (!current || busy) return;
      setBusy(true);
      try {
        await apiFetch('/api/decision', {
          method: 'POST',
          body: JSON.stringify({
            id: current.id,
            decision,
            reason: `swipe:${source}`,
          }),
        });
        setQueue((prev) => prev.slice(1));
        setDragX(0);
        onChanged();
        if (queue.length <= 5) {
          // Refill quietly when queue gets low
          void loadQueue();
        }
      } finally {
        setBusy(false);
      }
    },
    [current, busy, source, onChanged, queue.length, loadQueue],
  );

  const undo = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ undone: boolean }>('/api/undo', { method: 'POST' });
      if (res.undone) {
        await loadQueue();
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  }, [busy, loadQueue, onChanged]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        void decide('delete');
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        void decide('keep');
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        void undo();
      } else if (e.key === ' ') {
        if (videoRef.current) {
          e.preventDefault();
          if (videoRef.current.paused) void videoRef.current.play();
          else videoRef.current.pause();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [decide, undo]);

  function onPointerDown(e: React.PointerEvent) {
    if (current?.kind === 'video') return;
    startXRef.current = e.clientX;
  }

  function onPointerMove(e: React.PointerEvent) {
    if (startXRef.current === null) return;
    setDragX(e.clientX - startXRef.current);
  }

  function onPointerUp() {
    if (startXRef.current === null) return;
    const dx = dragX;
    startXRef.current = null;
    if (dx > 100) {
      void decide('keep');
    } else if (dx < -100) {
      void decide('delete');
    } else {
      setDragX(0);
    }
  }

  const flags = current?.parsedFlags ?? [];

  return (
    <div className="swipe-page">
      <div className="page-header" style={{ marginBottom: 4 }}>
        <div>
          <h1 style={{ fontSize: '1.25rem' }}>Modo Swipe</h1>
        </div>
        <div className="btn-row">
          <select
            className="select"
            style={{ width: 'auto', minWidth: 190 }}
            value={source}
            onChange={(e) => {
              const next = e.target.value;
              setSource(next);
              setSearchParams({ source: next });
            }}
          >
            <option value="recommended">Recomendadas ({stats?.recommendedCount ?? 0})</option>
            <option value="unreviewed">Sin revisar ({stats?.unreviewedCount ?? 0})</option>
            <option value="screenshots">Capturas ({stats?.screenshotsCount ?? 0})</option>
            <option value="lowquality">Baja calidad ({stats?.lowQualityCount ?? 0})</option>
            <option value="similar">Similares ({stats?.similarDiscardCount ?? 0})</option>
            <option value="folder">Por carpeta</option>
            {albumId && <option value="album">Álbum #{albumId}</option>}
            {similarGroupId && <option value="similarGroup">Grupo similar #{similarGroupId}</option>}
          </select>

          {source === 'folder' && (
            <select
              className="select"
              style={{ width: 'auto', maxWidth: 240 }}
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
            >
              <option value="">Elige carpeta...</option>
              {(stats?.folders ?? []).map((f) => (
                <option key={f.dir} value={f.dir}>
                  {f.dir} ({f.count})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div
        className="swipe-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {loading ? (
          <div className="card">Cargando fotos...</div>
        ) : !current ? (
          <div className="card" style={{ textAlign: 'center', maxWidth: 420 }}>
            <h3>¡Cola completada!</h3>
            <p style={{ color: 'var(--muted)' }}>
              No quedan más elementos en esta categoría. Cambia el filtro arriba o revisa la papelera.
            </p>
          </div>
        ) : (
          <div
            className="swipe-card"
            style={{
              transform: `translateX(${dragX}px) rotate(${dragX * 0.025}deg)`,
              transition: startXRef.current === null ? 'transform 0.18s ease-out' : 'none',
            }}
          >
            {dragX > 45 && <div className="swipe-stamp keep">CONSERVAR</div>}
            {dragX < -45 && <div className="swipe-stamp del">PAPELERA</div>}

            {current.kind === 'video' ? (
              <video
                ref={videoRef}
                key={current.id}
                className="swipe-video"
                src={`/api/media/${current.id}/original`}
                controls
                playsInline
              />
            ) : (
              <img
                key={current.id}
                className="swipe-media"
                src={`/api/media/${current.id}/preview`}
                alt={current.name}
              />
            )}

            <div className="swipe-meta">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {current.name}{' '}
                  {current.live_pair_id && <span className="badge badge-blue">LIVE PHOTO</span>}
                  {flags.map((f) => (
                    <span key={f} className="badge badge-amber" style={{ marginLeft: 6 }}>
                      {translateFlag(f)}
                    </span>
                  ))}
                </div>
                <div style={{ color: 'var(--muted)', fontSize: '0.8rem' }}>
                  {formatDateEs(current.taken_at ?? current.mtime)} · {current.dir} ·{' '}
                  {current.width && current.height ? `${current.width}×${current.height} · ` : ''}
                  {formatBytes(current.size)}
                </div>
              </div>
              <div className="badge">{queue.length} en cola</div>
            </div>
          </div>
        )}
      </div>

      <div className="btn-row" style={{ justifyContent: 'center', gap: 14 }}>
        <button
          className="btn btn-danger"
          style={{ minWidth: 130, padding: '12px 20px' }}
          disabled={!current || busy}
          onClick={() => decide('delete')}
        >
          ← Papelera (A)
        </button>
        <button className="btn" disabled={busy} onClick={undo}>
          ↺ Deshacer (Z)
        </button>
        <button
          className="btn btn-success"
          style={{ minWidth: 130, padding: '12px 20px' }}
          disabled={!current || busy}
          onClick={() => decide('keep')}
        >
          Conservar (D) →
        </button>
      </div>
    </div>
  );
}
