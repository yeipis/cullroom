import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, formatBytes, formatDateEs, type SimilarGroup } from '../api';
import { MediaPreviewModal } from '../components/MediaPreviewModal';

export function Similar({ onChanged }: { onChanged: () => void }) {
  const [groups, setGroups] = useState<SimilarGroup[]>([]);
  const [customBest, setCustomBest] = useState<Record<number, number>>({});
  const [previewState, setPreviewState] = useState<{
    group: SimilarGroup;
    initialIndex: number;
    initialCompare: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await apiFetch<{ totalGroups: number; groups: SimilarGroup[] }>('/api/similar');
      setGroups(data.groups);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function resolveGroup(group: SimilarGroup) {
    const keepId = customBest[group.groupId] ?? group.bestId;
    setBusy(true);
    try {
      await apiFetch('/api/similar/resolve', {
        method: 'POST',
        body: JSON.stringify({ groupId: group.groupId, keepId }),
      });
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
          <h1>Ráfagas y fotos similares</h1>
          <p className="page-sub">
            Haz clic para elegir favorita, pulsa «Ver» o «Comparar tomas» para verlas a tamaño
            completo, o descarta el resto con un clic.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="card">Cargando grupos similares...</div>
      ) : groups.length === 0 ? (
        <div className="card">
          No hay grupos similares detectados. Ejecuta «Analizar fotos» si aún no lo hiciste.
        </div>
      ) : (
        groups.slice(0, 50).map((g) => {
          const bestId = customBest[g.groupId] ?? g.bestId;
          return (
            <div className="group-card" key={g.groupId}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div>
                  <strong>Grupo #{g.groupId}</strong>{' '}
                  <span className="badge">{g.items.length} fotos parecidas</span>
                </div>
                <div className="btn-row">
                  <button
                    className="btn"
                    onClick={() =>
                      setPreviewState({ group: g, initialIndex: 0, initialCompare: true })
                    }
                  >
                    Comparar tomas
                  </button>
                  <Link
                    className="btn"
                    to={`/swipe?source=similarGroup&similarGroupId=${g.groupId}`}
                  >
                    Abrir en Swipe
                  </Link>
                  <button
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => resolveGroup(g)}
                  >
                    Borrar el resto ({g.items.length - 1})
                  </button>
                </div>
              </div>
              <div className="group-items">
                {g.items.map((item, idx) => {
                  const isBest = item.id === bestId;
                  return (
                    <div
                      key={item.id}
                      className={`copy-card ${isBest ? 'keeper' : ''}`}
                      onClick={() =>
                        setCustomBest((prev) => ({ ...prev, [g.groupId]: item.id }))
                      }
                      onDoubleClick={() =>
                        setPreviewState({ group: g, initialIndex: idx, initialCompare: false })
                      }
                    >
                      <div className="thumb-wrap">
                        <img
                          className="thumb-img"
                          src={`/api/media/${item.id}/thumb`}
                          alt={item.name}
                          loading="lazy"
                        />
                        <button
                          type="button"
                          className="thumb-preview-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewState({ group: g, initialIndex: idx, initialCompare: false });
                          }}
                        >
                          Ver
                        </button>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                        <span className={`badge ${isBest ? 'badge-green' : 'badge-amber'}`}>
                          {isBest ? 'MEJOR TOMA' : 'DESCARTABLE'}
                        </span>
                        {item.sharpness !== null && (
                          <span className="badge">Nitidez {Math.round(item.sharpness)}</span>
                        )}
                      </div>
                      <div className="mono">{item.name}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                        {formatDateEs(item.taken_at ?? item.mtime)} · {formatBytes(item.size)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })
      )}

      {previewState && (
        <MediaPreviewModal
          items={previewState.group.items}
          initialIndex={previewState.initialIndex}
          initialCompare={previewState.initialCompare}
          keeperId={customBest[previewState.group.groupId] ?? previewState.group.bestId}
          keeperLabel="MEJOR TOMA"
          onSelectKeeper={(id) =>
            setCustomBest((prev) => ({ ...prev, [previewState.group.groupId]: id }))
          }
          onClose={() => setPreviewState(null)}
        />
      )}
    </div>
  );
}
