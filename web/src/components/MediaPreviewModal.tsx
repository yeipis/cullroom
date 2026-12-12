import { useEffect, useState } from 'react';
import { formatBytes, formatDateEs, formatNum, type MediaItem } from '../api';

export interface MediaPreviewModalProps {
  items: MediaItem[];
  initialIndex?: number;
  initialCompare?: boolean;
  keeperId?: number;
  keeperLabel?: string;
  onSelectKeeper?: (id: number) => void;
  onClose: () => void;
}

function renderMediaStage(item: MediaItem, autoPlay: boolean) {
  if (item.kind === 'video') {
    return (
      <video
        key={item.id}
        className="modal-video"
        src={`/api/media/${item.id}/original`}
        controls
        autoPlay={autoPlay}
        playsInline
      />
    );
  }
  return (
    <img
      key={item.id}
      className="modal-image"
      src={`/api/media/${item.id}/preview`}
      alt={item.name}
    />
  );
}

function formatDuration(sec: number | null | undefined): string | null {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return null;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return mins > 0 ? `${mins}:${String(rem).padStart(2, '0')}` : `${sec.toFixed(1)} s`;
}

export function MediaPreviewModal({
  items,
  initialIndex = 0,
  initialCompare = false,
  keeperId,
  keeperLabel = 'CONSERVAR',
  onSelectKeeper,
  onClose,
}: MediaPreviewModalProps) {
  const safeInitial = Math.max(0, Math.min(items.length - 1, initialIndex));
  const [index, setIndex] = useState(safeInitial);
  const [compareMode, setCompareMode] = useState(initialCompare && items.length >= 2);

  const defaultLeft = (() => {
    if (keeperId !== undefined) {
      const kIdx = items.findIndex((x) => x.id === keeperId);
      if (kIdx >= 0) return kIdx;
    }
    return 0;
  })();
  const defaultRight = (() => {
    if (items.length < 2) return 0;
    if (safeInitial !== defaultLeft) return safeInitial;
    return defaultLeft === 0 ? 1 : 0;
  })();

  const [leftIdx, setLeftIdx] = useState(defaultLeft);
  const [rightIdx, setRightIdx] = useState(defaultRight);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (!compareMode && items.length > 1) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setIndex((i) => (i - 1 + items.length) % items.length);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setIndex((i) => (i + 1) % items.length);
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compareMode, items.length, onClose]);

  if (items.length === 0) return null;
  const current = items[index] ?? items[0];

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-dialog" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong>
              {compareMode ? `Comparando (${items.length} copias)` : `${index + 1} / ${items.length}`}
            </strong>
            {!compareMode && <span className="mono">{current.name}</span>}
            {!compareMode && current.kind === 'video' && (
              <span className="badge badge-blue">VÍDEO</span>
            )}
            {!compareMode && current.live_pair_id && (
              <span className="badge badge-blue">LIVE PHOTO</span>
            )}
          </div>

          <div className="btn-row">
            {items.length >= 2 && (
              <>
                <button
                  className={`btn ${!compareMode ? 'btn-primary' : ''}`}
                  onClick={() => setCompareMode(false)}
                >
                  Vista grande
                </button>
                <button
                  className={`btn ${compareMode ? 'btn-primary' : ''}`}
                  onClick={() => setCompareMode(true)}
                >
                  Comparar lado a lado
                </button>
              </>
            )}

            {!compareMode && onSelectKeeper && (
              <button
                className={`btn ${current.id === keeperId ? 'btn-success' : ''}`}
                onClick={() => onSelectKeeper(current.id)}
              >
                {current.id === keeperId ? `✓ ${keeperLabel}` : 'Elegir para conservar'}
              </button>
            )}

            <button className="btn" onClick={onClose} aria-label="Cerrar">
              ✕
            </button>
          </div>
        </div>

        {!compareMode ? (
          <>
            <div className="modal-stage">
              {items.length > 1 && (
                <button
                  className="modal-nav prev"
                  onClick={() => setIndex((i) => (i - 1 + items.length) % items.length)}
                  aria-label="Anterior"
                >
                  ‹
                </button>
              )}

              {renderMediaStage(current, true)}

              {items.length > 1 && (
                <button
                  className="modal-nav next"
                  onClick={() => setIndex((i) => (i + 1) % items.length)}
                  aria-label="Siguiente"
                >
                  ›
                </button>
              )}
            </div>

            <div className="modal-footer">
              <div className="mono" style={{ color: 'var(--text)' }}>
                {current.rel_path}
              </div>
              <div style={{ color: 'var(--muted)', fontSize: '0.84rem', marginTop: 4 }}>
                {formatDateEs(current.taken_at ?? current.mtime)} ·{' '}
                {current.width && current.height ? `${current.width}×${current.height} · ` : ''}
                {formatDuration(current.duration) ? `${formatDuration(current.duration)} · ` : ''}
                {formatBytes(current.size)} ({formatNum(current.size)} bytes)
                {current.sharpness !== null && current.sharpness !== undefined
                  ? ` · Nitidez ${Math.round(current.sharpness)}`
                  : ''}
                {current.sha256 ? ` · SHA ${current.sha256.slice(0, 12)}` : ''}
              </div>

              {items.length > 1 && (
                <div className="modal-filmstrip">
                  {items.map((it, idx) => (
                    <button
                      key={it.id}
                      className={`filmstrip-item ${idx === index ? 'active' : ''} ${
                        it.id === keeperId ? 'keeper' : ''
                      }`}
                      onClick={() => setIndex(idx)}
                      title={it.rel_path}
                    >
                      <img src={`/api/media/${it.id}/thumb`} alt={it.name} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="modal-compare-grid">
            {[
              { side: 'left', idx: leftIdx, setIdx: setLeftIdx },
              { side: 'right', idx: rightIdx, setIdx: setRightIdx },
            ].map(({ side, idx, setIdx }) => {
              const item = items[idx] ?? items[0];
              const isKeeper = item.id === keeperId;
              return (
                <div key={side} className={`compare-pane ${isKeeper ? 'keeper' : ''}`}>
                  <div className="compare-pane-head">
                    {items.length > 2 ? (
                      <select
                        className="select"
                        value={idx}
                        onChange={(e) => setIdx(Number(e.target.value))}
                      >
                        {items.map((opt, optIdx) => (
                          <option key={opt.id} value={optIdx}>
                            {opt.rel_path} ({formatBytes(opt.size)})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="mono">{item.rel_path}</span>
                    )}

                    <div className="btn-row" style={{ marginTop: 6, justifyContent: 'space-between' }}>
                      <span className={`badge ${isKeeper ? 'badge-green' : 'badge-amber'}`}>
                        {isKeeper ? keeperLabel : 'OTRA COPIA'}
                      </span>
                      {onSelectKeeper && (
                        <button
                          className={`btn ${isKeeper ? 'btn-success' : ''}`}
                          onClick={() => onSelectKeeper(item.id)}
                        >
                          {isKeeper ? 'Seleccionada' : 'Elegir esta para conservar'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="compare-stage">{renderMediaStage(item, false)}</div>

                  <div className="compare-meta">
                    <div className="mono">{item.rel_path}</div>
                    <div style={{ color: 'var(--muted)', fontSize: '0.8rem', marginTop: 3 }}>
                      {formatDateEs(item.taken_at ?? item.mtime)} ·{' '}
                      {item.width && item.height ? `${item.width}×${item.height} · ` : ''}
                      {formatDuration(item.duration) ? `${formatDuration(item.duration)} · ` : ''}
                      {formatBytes(item.size)}
                      {item.sharpness !== null && item.sharpness !== undefined
                        ? ` · Nitidez ${Math.round(item.sharpness)}`
                        : ''}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
