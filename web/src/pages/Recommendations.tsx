import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, formatBytes, formatDateEs, type MediaItem, translateFlag } from '../api';
import { MediaPreviewModal } from '../components/MediaPreviewModal';

type TabKey = 'screenshots' | 'lowquality' | 'similar';

export function Recommendations({ onChanged }: { onChanged: () => void }) {
  const [tab, setTab] = useState<TabKey>('screenshots');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (filter: TabKey, cursor?: string) => {
    if (!cursor) setLoading(true);
    try {
      const url = `/api/media?filter=${filter}&limit=60${cursor ? `&cursor=${cursor}` : ''}`;
      const res = await apiFetch<{ items: MediaItem[]; nextCursor: string | null }>(url);
      if (cursor) {
        setItems((prev) => [...prev, ...res.items]);
      } else {
        setItems(res.items);
        setSelected(new Set());
      }
      setNextCursor(res.nextCursor);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(tab);
  }, [tab, load]);

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllLoaded() {
    setSelected(new Set(items.map((x) => x.id)));
  }

  async function trashSelected() {
    if (selected.size === 0) return;
    setBusy(true);
    try {
      await apiFetch('/api/decision', {
        method: 'POST',
        body: JSON.stringify({
          ids: [...selected],
          decision: 'delete',
          reason: `recommendation:${tab}`,
        }),
      });
      await load(tab);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Recomendaciones para eliminar</h1>
          <p className="page-sub">
            Sugerencias automáticas: nunca se borran solas. Selecciona las que quieras, pulsa «Ver»
            para ampliar o revísalas en modo Swipe.
          </p>
        </div>
        <div className="btn-row">
          <Link className="btn btn-primary" to={`/swipe?source=${tab}`}>
            Revisar en modo Swipe
          </Link>
        </div>
      </div>

      <div className="tabs">
        <button
          className={`tab-btn ${tab === 'screenshots' ? 'active' : ''}`}
          onClick={() => setTab('screenshots')}
        >
          Capturas de pantalla
        </button>
        <button
          className={`tab-btn ${tab === 'lowquality' ? 'active' : ''}`}
          onClick={() => setTab('lowquality')}
        >
          Baja calidad (borrosas / oscuras)
        </button>
        <button
          className={`tab-btn ${tab === 'similar' ? 'active' : ''}`}
          onClick={() => setTab('similar')}
        >
          Similares descartables
        </button>
      </div>

      <div className="btn-row" style={{ marginBottom: 14 }}>
        <button className="btn" onClick={selectAllLoaded} disabled={items.length === 0}>
          Seleccionar visibles ({items.length})
        </button>
        <button
          className="btn"
          onClick={() => setSelected(new Set())}
          disabled={selected.size === 0}
        >
          Limpiar selección
        </button>
        <button
          className="btn btn-danger"
          disabled={busy || selected.size === 0}
          onClick={trashSelected}
        >
          Enviar a papelera ({selected.size})
        </button>
      </div>

      {loading ? (
        <div className="card">Cargando recomendaciones...</div>
      ) : items.length === 0 ? (
        <div className="card">No hay elementos sugeridos en esta categoría.</div>
      ) : (
        <>
          <div className="media-grid">
            {items.map((item, idx) => {
              const isSel = selected.has(item.id);
              const flags = item.parsedFlags ?? [];
              return (
                <div
                  key={item.id}
                  className={`copy-card ${isSel ? 'selected' : ''}`}
                  onClick={() => toggle(item.id)}
                  onDoubleClick={() => setPreviewIdx(idx)}
                >
                  <div className="thumb-wrap">
                    <img
                      className="thumb-img"
                      src={`/api/media/${item.id}/thumb`}
                      alt={item.name}
                      loading="lazy"
                    />
                    {item.kind === 'video' && <span className="thumb-video-badge">▶ VÍDEO</span>}
                    <button
                      type="button"
                      className="thumb-preview-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewIdx(idx);
                      }}
                    >
                      Ver
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {flags.map((f) => (
                      <span key={f} className="badge badge-amber">
                        {translateFlag(f)}
                      </span>
                    ))}
                  </div>
                  <div className="mono">{item.name}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                    {formatDateEs(item.taken_at ?? item.mtime)} · {formatBytes(item.size)}
                  </div>
                </div>
              );
            })}
          </div>

          {nextCursor && (
            <div style={{ textAlign: 'center', marginTop: 18 }}>
              <button className="btn" onClick={() => load(tab, nextCursor)}>
                Cargar más
              </button>
            </div>
          )}
        </>
      )}

      {previewIdx !== null && items.length > 0 && (
        <MediaPreviewModal
          items={items}
          initialIndex={previewIdx}
          onClose={() => setPreviewIdx(null)}
        />
      )}
    </div>
  );
}
