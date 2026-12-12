import { useEffect, useState } from 'react';
import { type AppConfigResponse, apiFetch } from '../api';

export function Settings({ onSaved }: { onSaved: () => void }) {
  const [cfg, setCfg] = useState<AppConfigResponse | null>(null);
  const [priorityText, setPriorityText] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void apiFetch<AppConfigResponse>('/api/config').then((data) => {
      setCfg(data);
      setPriorityText(data.folderPriority.join('\n'));
    });
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!cfg) return;
    setSaving(true);
    setMsg(null);
    try {
      const folderPriority = priorityText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      await apiFetch('/api/config', {
        method: 'PUT',
        body: JSON.stringify({
          folderPriority,
          thresholds: cfg.thresholds,
          takeoutDefaultPath: cfg.takeoutDefaultPath,
          ...(geminiKey.trim() ? { geminiApiKey: geminiKey.trim() } : {}),
        }),
      });
      setGeminiKey('');
      setMsg('Configuración guardada y reglas recalculadas.');
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  if (!cfg) return <div className="card">Cargando ajustes...</div>;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Ajustes</h1>
          <p className="page-sub">
            Prioridad de carpetas al resolver duplicados y umbrales de detección
          </p>
        </div>
      </div>

      {msg && <div className="progress-box" style={{ borderColor: 'var(--green)' }}>{msg}</div>}

      <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Rutas activas</h3>
          <div className="form-grid">
            <div>
              <label className="field-label">Biblioteca (solo lectura + mover a papelera)</label>
              <input className="input mono" value={cfg.libraryRoot} disabled />
            </div>
            <div>
              <label className="field-label">Papelera de revisión</label>
              <input className="input mono" value={cfg.trashDir} disabled />
            </div>
            <div>
              <label className="field-label">Ruta por defecto de Google Takeout</label>
              <input
                className="input mono"
                value={cfg.takeoutDefaultPath}
                onChange={(e) => setCfg({ ...cfg, takeoutDefaultPath: e.target.value })}
              />
            </div>
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Prioridad de carpetas (duplicados exactos)</h3>
          <p className="page-sub" style={{ marginBottom: 10 }}>
            Las carpetas de eventos/usuario (que no coincidan con esta lista) tienen prioridad
            máxima y siempre se conservan primero. Para el resto, gana el patrón que aparezca más
            arriba.
          </p>
          <textarea
            className="textarea mono"
            rows={8}
            value={priorityText}
            onChange={(e) => setPriorityText(e.target.value)}
          />
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Umbrales de detección</h3>
          <div className="form-grid">
            <div>
              <label className="field-label">Nitidez mínima (borrosas por debajo)</label>
              <input
                className="input"
                type="number"
                value={cfg.thresholds.blurSharpness}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    thresholds: { ...cfg.thresholds, blurSharpness: Number(e.target.value) },
                  })
                }
              />
            </div>
            <div>
              <label className="field-label">Brillo mínimo (muy oscura)</label>
              <input
                className="input"
                type="number"
                value={cfg.thresholds.minBrightness}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    thresholds: { ...cfg.thresholds, minBrightness: Number(e.target.value) },
                  })
                }
              />
            </div>
            <div>
              <label className="field-label">Brillo máximo (quemada)</label>
              <input
                className="input"
                type="number"
                value={cfg.thresholds.maxBrightness}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    thresholds: { ...cfg.thresholds, maxBrightness: Number(e.target.value) },
                  })
                }
              />
            </div>
            <div>
              <label className="field-label">Megapíxeles mínimos</label>
              <input
                className="input"
                type="number"
                step="0.1"
                value={cfg.thresholds.minMegapixels}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    thresholds: { ...cfg.thresholds, minMegapixels: Number(e.target.value) },
                  })
                }
              />
            </div>
            <div>
              <label className="field-label">Ventana ráfaga (segundos)</label>
              <input
                className="input"
                type="number"
                value={cfg.thresholds.burstWindowSeconds}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    thresholds: { ...cfg.thresholds, burstWindowSeconds: Number(e.target.value) },
                  })
                }
              />
            </div>
            <div>
              <label className="field-label">Álbum: hueco máximo (horas)</label>
              <input
                className="input"
                type="number"
                step="0.5"
                value={cfg.thresholds.albumGapHours}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    thresholds: { ...cfg.thresholds, albumGapHours: Number(e.target.value) },
                  })
                }
              />
            </div>
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>IA opcional (Gemini) para títulos de álbumes</h3>
          <label className="field-label">
            Clave API de Gemini ({cfg.hasGeminiKey ? 'configurada' : 'no configurada'})
          </label>
          <input
            className="input"
            type="password"
            placeholder="Dejar vacío para mantener la actual"
            value={geminiKey}
            onChange={(e) => setGeminiKey(e.target.value)}
          />
        </div>

        <div>
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? 'Guardando...' : 'Guardar ajustes'}
          </button>
        </div>
      </form>
    </div>
  );
}
