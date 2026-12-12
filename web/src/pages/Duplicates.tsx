import { useEffect, useState } from 'react';
import { apiFetch, type DuplicateGroup, formatBytes, formatDateEs } from '../api';
import { MediaPreviewModal } from '../components/MediaPreviewModal';

export function Duplicates({ onChanged }: { onChanged: () => void }) {
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [reclaimable, setReclaimable] = useState(0);
  const [customKeepers, setCustomKeepers] = useState<Record<string, number>>({});
  const [previewState, setPreviewState] = useState<{
    group: DuplicateGroup;
    initialIndex: number;
    initialCompare: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 20;

  async function load() {
    setLoading(true);
    try {
      const data = await apiFetch<{
        totalGroups: number;
        reclaimableBytes: number;
        groups: DuplicateGroup[];
      }>('/api/duplicates');
      setGroups(data.groups);
      setReclaimable(data.reclaimableBytes);
      setPage(0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function resolveAllWithRule() {
    if (
      !confirm(
        `¿Mover las copias sobrantes de los ${groups.length} grupos a la papelera de revisión?`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/duplicates/resolve', {
        method: 'POST',
        body: JSON.stringify({ all: true }),
      });
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function resolveSingleGroup(group: DuplicateGroup) {
    const keepId = customKeepers[group.sha256] ?? group.keeperId;
    setBusy(true);
    try {
      await apiFetch('/api/duplicates/resolve', {
        method: 'POST',
        body: JSON.stringify({ groups: [{ keepId }] }),
      });
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  const slice = groups.slice(page * pageSize, (page + 1) * pageSize);
  const totalPages = Math.max(1, Math.ceil(groups.length / pageSize));

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Duplicados exactos (SHA-256)</h1>
          <p className="page-sub">
            {groups.length} grupos idénticos · {formatBytes(reclaimable)} recuperables · Haz clic
            para elegir copia a conservar o pulsa «Ver» / «Comparar» para abrir la foto o vídeo.
          </p>
        </div>
        <div className="btn-row">
          <button
            className="btn btn-danger"
            disabled={busy || groups.length === 0}
            onClick={resolveAllWithRule}
          >
            Resolver todos con la regla
          </button>
        </div>
      </div>

      {loading ? (
        <div className="card">Cargando grupos duplicados...</div>
      ) : groups.length === 0 ? (
        <div className="card">No quedan duplicados exactos en tu biblioteca.</div>
      ) : (
        <>
          {slice.map((g) => {
            const keepId = customKeepers[g.sha256] ?? g.keeperId;
            return (
              <div className="group-card" key={g.sha256}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div>
                    <strong>{g.items.length} copias idénticas</strong>{' '}
                    <span className="badge badge-green">
                      Ahorras {formatBytes(g.reclaimableBytes)}
                    </span>
                  </div>
                  <div className="btn-row">
                    <button
                      className="btn"
                      onClick={() =>
                        setPreviewState({ group: g, initialIndex: 0, initialCompare: true })
                      }
                    >
                      Comparar / Previsualizar
                    </button>
                    <button
                      className="btn btn-danger"
                      disabled={busy}
                      onClick={() => resolveSingleGroup(g)}
                    >
                      Enviar sobrantes a papelera
                    </button>
                  </div>
                </div>
                <div className="group-items">
                  {g.items.map((item, idx) => {
                    const isKeeper = item.id === keepId;
                    return (
                      <div
                        key={item.id}
                        className={`copy-card ${isKeeper ? 'keeper' : ''}`}
                        onClick={() =>
                          setCustomKeepers((prev) => ({ ...prev, [g.sha256]: item.id }))
                        }
                        onDoubleClick={() =>
                          setPreviewState({
                            group: g,
                            initialIndex: idx,
                            initialCompare: false,
                          })
                        }
                      >
                        <div className="thumb-wrap">
                          <img
                            className="thumb-img"
                            src={`/api/media/${item.id}/thumb`}
                            alt={item.name}
                            loading="lazy"
                          />
                          {item.kind === 'video' && (
                            <span className="thumb-video-badge">
                              ▶ VÍDEO
                              {item.duration ? ` ${Math.round(item.duration)}s` : ''}
                            </span>
                          )}
                          <button
                            type="button"
                            className="thumb-preview-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewState({
                                group: g,
                                initialIndex: idx,
                                initialCompare: false,
                              });
                            }}
                          >
                            Ver
                          </button>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                          <span className={`badge ${isKeeper ? 'badge-green' : 'badge-red'}`}>
                            {isKeeper ? 'CONSERVAR' : 'PAPELERA'}
                          </span>
                          <span className="badge">{formatBytes(item.size)}</span>
                        </div>
                        <div className="mono">{item.rel_path}</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                          {formatDateEs(item.taken_at ?? item.mtime)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {totalPages > 1 && (
            <div className="btn-row" style={{ justifyContent: 'center', marginTop: 18 }}>
              <button className="btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                Anterior
              </button>
              <span style={{ color: 'var(--muted)' }}>
                Página {page + 1} de {totalPages}
              </span>
              <button
                className="btn"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Siguiente
              </button>
            </div>
          )}
        </>
      )}

      {previewState && (
        <MediaPreviewModal
          items={previewState.group.items}
          initialIndex={previewState.initialIndex}
          initialCompare={previewState.initialCompare}
          keeperId={customKeepers[previewState.group.sha256] ?? previewState.group.keeperId}
          keeperLabel="CONSERVAR"
          onSelectKeeper={(id) =>
            setCustomKeepers((prev) => ({ ...prev, [previewState.group.sha256]: id }))
          }
          onClose={() => setPreviewState(null)}
        />
      )}
    </div>
  );
}
