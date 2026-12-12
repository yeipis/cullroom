import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { type AlbumItem, apiFetch, formatDateEs, type JobRecord } from '../api';

export function Albums({
  jobs,
  onRefresh,
}: {
  jobs: JobRecord[];
  onRefresh: () => void;
}) {
  const [albums, setAlbums] = useState<AlbumItem[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);

  const aiRunning = jobs.some((j) => j.type === 'ai-names' && j.status === 'running');

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch<{ albums: AlbumItem[] }>('/api/albums');
      setAlbums(res.albums);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!aiRunning) {
      void load();
    }
  }, [aiRunning]);

  async function accept(id: number) {
    await apiFetch(`/api/albums/${id}/accept`, { method: 'POST' });
    await load();
    onRefresh();
  }

  async function dismiss(id: number) {
    await apiFetch(`/api/albums/${id}/dismiss`, { method: 'POST' });
    await load();
    onRefresh();
  }

  async function saveRename(id: number) {
    if (!editTitle.trim()) return;
    await apiFetch(`/api/albums/${id}/rename`, {
      method: 'POST',
      body: JSON.stringify({ title: editTitle.trim() }),
    });
    setEditingId(null);
    await load();
  }

  async function moveToFolder(album: AlbumItem) {
    if (
      !confirm(
        `ATENCIÓN: Esto moverá ${album.count} archivos en tu disco dentro de una carpeta "${album.title}" en tu biblioteca (y con cualquier nube sincronizada que tengas). ¿Continuar?`,
      )
    ) {
      return;
    }
    const res = await apiFetch<{ moved: number; folderName: string }>(
      `/api/albums/${album.id}/move-to-folder`,
      {
        method: 'POST',
        body: JSON.stringify({ confirm: true }),
      },
    );
    setMsg(`Movidos ${res.moved} archivos a la carpeta "${res.folderName}".`);
    await load();
    onRefresh();
  }

  async function runAiNames() {
    setMsg(null);
    await apiFetch('/api/albums/ai-names', { method: 'POST' });
    onRefresh();
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Álbumes sugeridos por fecha y ubicación</h1>
          <p className="page-sub">
            Agrupación automática de viajes y eventos (saltos de tiempo o GPS). Puedes aceptarlos,
            renombrarlos o moverlos a una carpeta.
          </p>
        </div>
        <button className="btn btn-primary" disabled={aiRunning} onClick={runAiNames}>
          {aiRunning ? 'Generando títulos...' : 'Sugerir títulos con IA (Gemini)'}
        </button>
      </div>

      {msg && <div className="progress-box">{msg}</div>}

      {loading ? (
        <div className="card">Cargando álbumes...</div>
      ) : albums.length === 0 ? (
        <div className="card">
          No hay álbumes sugeridos todavía. Ejecuta «Analizar fotos» desde el Panel.
        </div>
      ) : (
        <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))' }}>
          {albums.map((a) => (
            <div className="card" key={a.id}>
              <div className="album-mosaic">
                {a.coverIds.map((cid) => (
                  <img
                    key={cid}
                    src={`/api/media/${cid}/thumb`}
                    alt={a.title}
                    loading="lazy"
                  />
                ))}
              </div>

              {editingId === a.id ? (
                <div className="btn-row" style={{ marginBottom: 8 }}>
                  <input
                    className="input"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                  />
                  <button className="btn btn-primary" onClick={() => saveRename(a.id)}>
                    Guardar
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <h3 style={{ margin: '0 0 4px' }}>{a.title}</h3>
                  <span className={`badge ${a.status === 'accepted' ? 'badge-green' : 'badge-blue'}`}>
                    {a.status === 'accepted' ? 'Aceptado' : 'Sugerido'}
                  </span>
                </div>
              )}

              <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: 10 }}>
                {a.count} elementos · {formatDateEs(a.start_ms)} – {formatDateEs(a.end_ms)}
                {a.place ? ` · ${a.place}` : ''}
              </div>

              <div className="btn-row">
                <Link className="btn" to={`/swipe?source=album&albumId=${a.id}`}>
                  Swipe
                </Link>
                <button
                  className="btn"
                  onClick={() => {
                    setEditingId(a.id);
                    setEditTitle(a.title);
                  }}
                >
                  Renombrar
                </button>
                {a.status !== 'accepted' && (
                  <button className="btn btn-success" onClick={() => accept(a.id)}>
                    Aceptar
                  </button>
                )}
                <button className="btn btn-danger" onClick={() => dismiss(a.id)}>
                  Descartar
                </button>
                <button className="btn" onClick={() => moveToFolder(a)}>
                  Mover a carpeta
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
