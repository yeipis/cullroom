import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, formatBytes, formatNum, type JobRecord, type StatsResponse } from '../api';

export function Dashboard({
  stats,
  jobs,
  onRefresh,
}: {
  stats: StatsResponse | null;
  jobs: JobRecord[];
  onRefresh: () => void;
}) {
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const activeJob = jobs.find((j) => j.status === 'running');
  const lastDone = jobs.find((j) => j.status !== 'running');

  useEffect(() => {
    if (!activeJob && busyMsg) {
      setBusyMsg(null);
      onRefresh();
    }
  }, [activeJob, busyMsg, onRefresh]);

  async function trigger(endpoint: string, label: string) {
    setErr(null);
    setBusyMsg(label);
    try {
      await apiFetch(endpoint, { method: 'POST' });
      onRefresh();
    } catch (e: unknown) {
      setBusyMsg(null);
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  const pct =
    activeJob && activeJob.total > 0
      ? Math.min(100, Math.round((activeJob.progress / activeJob.total) * 100))
      : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Panel general</h1>
          <p className="page-sub">
            Estado de tu biblioteca local y acciones rápidas de limpieza segura
          </p>
        </div>
        <div className="btn-row">
          <button
            className="btn btn-primary"
            disabled={Boolean(activeJob)}
            onClick={() => trigger('/api/scan', 'Escaneando carpetas...')}
          >
            1. Escanear biblioteca
          </button>
          <button
            className="btn"
            disabled={Boolean(activeJob)}
            onClick={() => trigger('/api/analyze', 'Analizando imágenes...')}
          >
            2. Analizar fotos ({stats?.pendingAnalyzeCount ?? 0} pendientes)
          </button>
        </div>
      </div>

      {err && (
        <div className="progress-box" style={{ borderColor: 'var(--red)' }}>
          <strong>Error:</strong> {err}
        </div>
      )}

      {activeJob && (
        <div className="progress-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <strong>{activeJob.phase}</strong>
            <span>
              {activeJob.total > 0
                ? `${activeJob.progress} / ${activeJob.total} (${pct}%)`
                : 'En curso...'}
            </span>
          </div>
          <div className="progress-bar-bg">
            <div className="progress-bar-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {!activeJob && lastDone && (
        <div className="progress-box" style={{ padding: '10px 14px' }}>
          <span className="badge" style={{ marginRight: 8 }}>
            Última tarea: {lastDone.type}
          </span>
          <span style={{ color: lastDone.status === 'error' ? '#fca5a5' : 'var(--muted)' }}>
            {lastDone.status === 'error'
              ? `Error: ${lastDone.error}`
              : `Completada (${lastDone.phase})`}
          </span>
        </div>
      )}

      {stats && (
        <>
          <div className="stats-grid">
            <div className="card">
              <div className="stat-label">Biblioteca activa</div>
              <div className="stat-value">{formatNum(stats.totalMedia)}</div>
              <div className="stat-hint">
                {formatNum(stats.totalPhotos)} fotos ·{' '}
                {formatNum(stats.totalVideos)} vídeos · {formatBytes(stats.totalBytes)}
              </div>
            </div>

            <div className="card">
              <div className="stat-label">Duplicados exactos</div>
              <div className="stat-value">{formatNum(stats.duplicateGroups)}</div>
              <div className="stat-hint">
                {formatNum(stats.duplicateExtraFiles)} copias sobrantes ·{' '}
                {formatBytes(stats.duplicateReclaimableBytes)} recuperables
              </div>
            </div>

            <div className="card">
              <div className="stat-label">Grupos similares / ráfagas</div>
              <div className="stat-value">{formatNum(stats.similarGroups)}</div>
              <div className="stat-hint">{formatNum(stats.similarDiscardCount)} fotos descartables</div>
            </div>

            <div className="card">
              <div className="stat-label">Capturas y baja calidad</div>
              <div className="stat-value">
                {formatNum((stats.screenshotsCount ?? 0) + (stats.lowQualityCount ?? 0))}
              </div>
              <div className="stat-hint">
                {formatNum(stats.screenshotsCount)} capturas · {formatNum(stats.lowQualityCount)} baja calidad
              </div>
            </div>

            <div className="card">
              <div className="stat-label">Papelera de revisión</div>
              <div className="stat-value">{formatNum(stats.trashCount)}</div>
              <div className="stat-hint">{formatBytes(stats.trashBytes)} listos para revisar</div>
            </div>

            <div className="card">
              <div className="stat-label">Álbumes sugeridos</div>
              <div className="stat-value">{formatNum(stats.albumsCount)}</div>
              <div className="stat-hint">
                {formatNum(stats.unreviewedCount)} elementos sin revisar
              </div>
            </div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Flujo recomendado</h3>
            <div className="btn-row">
              <Link className="btn" to="/import">
                Importar Takeout
              </Link>
              <Link className="btn" to="/duplicates">
                Resolver duplicados ({stats.duplicateGroups})
              </Link>
              <Link className="btn" to="/similar">
                Revisar similares ({stats.similarGroups})
              </Link>
              <Link className="btn" to="/recommendations">
                Recomendaciones ({stats.recommendedCount})
              </Link>
              <Link className="btn btn-primary" to="/swipe">
                Modo Swipe (Tinder)
              </Link>
              <Link className="btn" to="/albums">
                Ver álbumes ({stats.albumsCount})
              </Link>
              <Link className="btn btn-danger" to="/trash">
                Papelera ({stats.trashCount})
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
