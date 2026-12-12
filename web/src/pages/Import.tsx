import { useEffect, useState } from 'react';
import { apiFetch, formatBytes, formatDateEs, formatNum, type JobRecord, type TakeoutScanReport } from '../api';

export function Import({
  jobs,
  onRefresh,
}: {
  jobs: JobRecord[];
  onRefresh: () => void;
}) {
  const [takeoutPath, setTakeoutPath] = useState('');
  const [report, setReport] = useState<TakeoutScanReport | null>(null);
  const [selectedNear, setSelectedNear] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  const activeJob = jobs.find(
    (j) => (j.type === 'import-scan' || j.type === 'import-run') && j.status === 'running',
  );
  const lastImportJob = jobs.find(
    (j) => (j.type === 'import-scan' || j.type === 'import-run') && j.status !== 'running',
  );

  async function loadInitial() {
    const [cfg, last] = await Promise.all([
      apiFetch<{ takeoutDefaultPath: string }>('/api/config'),
      apiFetch<{ report: TakeoutScanReport | null }>('/api/import/last'),
    ]);
    if (cfg.takeoutDefaultPath) setTakeoutPath(cfg.takeoutDefaultPath);
    if (last.report) setReport(last.report);
  }

  useEffect(() => {
    void loadInitial();
  }, []);

  useEffect(() => {
    if (!activeJob && lastImportJob?.status === 'done') {
      if (lastImportJob.type === 'import-scan') {
        void apiFetch<{ report: TakeoutScanReport | null }>('/api/import/last').then((r) => {
          if (r.report) setReport(r.report);
        });
      } else if (lastImportJob.type === 'import-run') {
        const r = lastImportJob.result as { imported?: number; failed?: number } | undefined;
        if (r && typeof r.imported === 'number') {
          setDoneMsg(
            `Importación completada: ${r.imported} fotos copiadas a Google Fotos (Takeout) (${r.failed ?? 0} errores). Ejecuta «Escanear biblioteca» en el Panel para indexarlas.`,
          );
        }
      }
    }
  }, [activeJob, lastImportJob]);

  async function startScan() {
    setErr(null);
    setDoneMsg(null);
    try {
      await apiFetch('/api/import/scan', {
        method: 'POST',
        body: JSON.stringify({ path: takeoutPath }),
      });
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function startImport() {
    setErr(null);
    setDoneMsg(null);
    try {
      await apiFetch('/api/import/run', {
        method: 'POST',
        body: JSON.stringify({ includeNearSrcPaths: [...selectedNear] }),
      });
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  function toggleNear(srcPath: string) {
    setSelectedNear((prev) => {
      const next = new Set(prev);
      if (next.has(srcPath)) next.delete(srcPath);
      else next.add(srcPath);
      return next;
    });
  }

  const pct =
    activeJob && activeJob.total > 0
      ? Math.min(100, Math.round((activeJob.progress / activeJob.total) * 100))
      : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Importar Google Takeout</h1>
          <p className="page-sub">
            Compara tu carpeta descomprimida de Takeout contra tu biblioteca actual, lee las fechas
            de los JSON adjuntos y copia únicamente las fotos que te falten.
          </p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <label className="field-label">Ruta de la carpeta Takeout descomprimida</label>
        <div className="btn-row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 260 }}
            value={takeoutPath}
            onChange={(e) => setTakeoutPath(e.target.value)}
          />
          <button
            className="btn btn-primary"
            disabled={Boolean(activeJob)}
            onClick={startScan}
          >
            Analizar Takeout
          </button>
        </div>
      </div>

      {err && (
        <div className="progress-box" style={{ borderColor: 'var(--red)' }}>
          <strong>Error:</strong> {err}
        </div>
      )}

      {doneMsg && <div className="progress-box" style={{ borderColor: 'var(--green)' }}>{doneMsg}</div>}

      {activeJob && (
        <div className="progress-box">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <strong>{activeJob.phase}</strong>
            <span>
              {activeJob.total > 0 ? `${activeJob.progress} / ${activeJob.total} (${pct}%)` : '...'}
            </span>
          </div>
          <div className="progress-bar-bg">
            <div className="progress-bar-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {report && (
        <>
          <div className="stats-grid">
            <div className="card">
              <div className="stat-label">Archivos en Takeout</div>
              <div className="stat-value">{formatNum(report.totalFiles)}</div>
              <div className="stat-hint">
                {formatNum(report.internalDuplicatesSkipped)} duplicados internos de álbumes omitidos
              </div>
            </div>
            <div className="card">
              <div className="stat-label">Ya en tu biblioteca (exactos)</div>
              <div className="stat-value">{formatNum(report.exactMatches)}</div>
              <div className="stat-hint">Se omitirán automáticamente</div>
            </div>
            <div className="card">
              <div className="stat-label">Casi idénticos (posible recompresión)</div>
              <div className="stat-value">{formatNum(report.nearMatches?.length)}</div>
              <div className="stat-hint">Omitidos por defecto; revisables abajo</div>
            </div>
            <div className="card">
              <div className="stat-label">Fotos nuevas a importar</div>
              <div className="stat-value">{formatNum(report.newFilesCount)}</div>
              <div className="stat-hint">{formatBytes(report.newBytes)} por copiar</div>
            </div>
          </div>

          <div className="btn-row" style={{ marginBottom: 18 }}>
            <button
              className="btn btn-primary"
              disabled={Boolean(activeJob) || (report.newFilesCount === 0 && selectedNear.size === 0)}
              onClick={startImport}
            >
              Importar {report.newFilesCount + selectedNear.size} nuevas (copiar)
            </button>
          </div>

          {report.nearMatches.length > 0 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>
                Coincidencias cercanas ({report.nearMatches.length})
              </h3>
              <p className="page-sub" style={{ marginBottom: 12 }}>
                Estas fotos coinciden en fecha (±2 s) y parecido visual (dHash) con una foto que ya
                tienes. Marca solo las que quieras copiar igualmente.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflow: 'auto' }}>
                {report.nearMatches.slice(0, 200).map((nm) => (
                  <label
                    key={nm.srcPath}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.86rem' }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedNear.has(nm.srcPath)}
                      onChange={() => toggleNear(nm.srcPath)}
                    />
                    <span className="mono">{nm.name}</span>
                    <span style={{ color: 'var(--muted)' }}>
                      ({formatDateEs(nm.takenAt)}) ≈ {nm.matchedRelPath} (dist {nm.hamming})
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
