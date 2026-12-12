import { useEffect, useMemo, useState } from 'react';
import { apiFetch, formatBytes, formatDateEs, type MediaItem, type TrashItem } from '../api';
import { MediaPreviewModal } from '../components/MediaPreviewModal';

function trashToMediaItem(t: TrashItem): MediaItem {
  return {
    id: t.media_id,
    rel_path: t.rel_path,
    dir: t.dir,
    name: t.name,
    stem: t.name,
    ext: t.ext,
    kind: t.kind,
    size: t.size,
    mtime: t.trashed_at,
    sha256: null,
    taken_at: t.taken_at,
    lat: null,
    lon: null,
    width: null,
    height: null,
    make: null,
    model: null,
    duration: null,
    live_pair_id: t.live_pair_id,
    phash: null,
    sharpness: null,
    brightness: null,
    screenshot_score: null,
    flags: '[]',
    status: 'trashed',
    decision: null,
  };
}

export function Trash({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [reasonFilter, setReasonFilter] = useState<string>('all');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [showEmptyBox, setShowEmptyBox] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const data = await apiFetch<{ totalFiles: number; totalBytes: number; items: TrashItem[] }>(
        '/api/trash',
      );
      setItems(data.items);
      setTotalBytes(data.totalBytes);
      setSelected(new Set());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const reasons = [...new Set(items.map((i) => i.reason))];
  const visible = useMemo(
    () => (reasonFilter === 'all' ? items : items.filter((i) => i.reason === reasonFilter)),
    [items, reasonFilter],
  );
  const previewItems = useMemo(() => visible.map(trashToMediaItem), [visible]);

  function toggle(mediaId: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(mediaId)) next.delete(mediaId);
      else next.add(mediaId);
      return next;
    });
  }

  async function restore(ids: number[]) {
    if (ids.length === 0) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ restoredIds: number[] }>('/api/trash/restore', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      });
      setMsg(`Restaurados ${res.restoredIds.length} archivos a su carpeta original.`);
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function handleEmpty() {
    const countNum = Number(confirmText.trim());
    if (countNum !== items.length) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ recycled: number }>('/api/trash/empty', {
        method: 'POST',
        body: JSON.stringify({ confirmCount: countNum }),
      });
      setMsg(`Enviados ${res.recycled} archivos a la Papelera de reciclaje de Windows.`);
      setShowEmptyBox(false);
      setConfirmText('');
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Papelera de revisión (doble check)</h1>
          <p className="page-sub">
            {items.length} archivos ({formatBytes(totalBytes)}) movidos fuera de la biblioteca. Nada
            se borra definitivamente hasta que pulses «Vaciar papelera».
          </p>
        </div>
        <div className="btn-row">
          <button
            className="btn btn-success"
            disabled={busy || selected.size === 0}
            onClick={() => restore([...selected])}
          >
            Restaurar seleccionados ({selected.size})
          </button>
          <button
            className="btn"
            disabled={busy || visible.length === 0}
            onClick={() => restore(visible.map((x) => x.media_id))}
          >
            Restaurar visibles ({visible.length})
          </button>
          <button
            className="btn btn-danger"
            disabled={busy || items.length === 0}
            onClick={() => setShowEmptyBox((v) => !v)}
          >
            Vaciar papelera...
          </button>
        </div>
      </div>

      {msg && <div className="progress-box">{msg}</div>}

      {showEmptyBox && items.length > 0 && (
        <div className="progress-box" style={{ borderColor: 'var(--red)' }}>
          <p style={{ marginTop: 0 }}>
            <strong>Confirmación final:</strong> Se enviarán <strong>{items.length}</strong>{' '}
            archivos a la Papelera de reciclaje de Windows. Escribe <code>{items.length}</code>{' '}
            para confirmar:
          </p>
          <div className="btn-row">
            <input
              className="input"
              style={{ maxWidth: 160 }}
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={String(items.length)}
            />
            <button
              className="btn btn-danger"
              disabled={busy || Number(confirmText.trim()) !== items.length}
              onClick={handleEmpty}
            >
              Confirmar vaciado
            </button>
          </div>
        </div>
      )}

      {reasons.length > 0 && (
        <div className="tabs">
          <button
            className={`tab-btn ${reasonFilter === 'all' ? 'active' : ''}`}
            onClick={() => setReasonFilter('all')}
          >
            Todos ({items.length})
          </button>
          {reasons.map((r) => (
            <button
              key={r}
              className={`tab-btn ${reasonFilter === r ? 'active' : ''}`}
              onClick={() => setReasonFilter(r)}
            >
              {r} ({items.filter((x) => x.reason === r).length})
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="card">Cargando papelera...</div>
      ) : visible.length === 0 ? (
        <div className="card">La papelera está vacía.</div>
      ) : (
        <div className="media-grid">
          {visible.map((item, idx) => {
            const isSel = selected.has(item.media_id);
            return (
              <div
                key={item.id}
                className={`copy-card ${isSel ? 'keeper' : ''}`}
                onClick={() => toggle(item.media_id)}
                onDoubleClick={() => setPreviewIdx(idx)}
              >
                <div className="thumb-wrap">
                  <img
                    className="thumb-img"
                    src={`/api/media/${item.media_id}/thumb`}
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
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                  <span className="badge badge-red">{item.reason}</span>
                  {item.live_pair_id && <span className="badge badge-blue">LIVE</span>}
                </div>
                <div className="mono">{item.rel_path}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                  {formatDateEs(item.taken_at)} · {formatBytes(item.size)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {previewIdx !== null && previewItems.length > 0 && (
        <MediaPreviewModal
          items={previewItems}
          initialIndex={previewIdx}
          onClose={() => setPreviewIdx(null)}
        />
      )}
    </div>
  );
}
