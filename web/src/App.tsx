import { Component, type ReactNode, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { apiFetch, type JobRecord, type StatsResponse } from './api';
import { Albums } from './pages/Albums';
import { Dashboard } from './pages/Dashboard';
import { Duplicates } from './pages/Duplicates';
import { Import } from './pages/Import';
import { Recommendations } from './pages/Recommendations';
import { Settings } from './pages/Settings';
import { Similar } from './pages/Similar';
import { Swipe } from './pages/Swipe';
import { Trash } from './pages/Trash';

function AppInner() {
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [jobs, setJobs] = useState<JobRecord[]>([]);

  const refresh = useCallback(async () => {
    try {
      const [s, j] = await Promise.all([
        apiFetch<StatsResponse>('/api/stats'),
        apiFetch<{ jobs: JobRecord[] }>('/api/jobs'),
      ]);
      setStats(s);
      setJobs(j.jobs);
    } catch {
      // Ignore transient polling errors
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hasRunning = jobs.some((j) => j.status === 'running');
  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => {
      void refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [hasRunning, refresh]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span>Cullroom</span>
        </div>
        <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Panel</span>
        </NavLink>
        <NavLink to="/duplicates" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Duplicados</span>
          {stats && stats.duplicateGroups > 0 && (
            <span className="badge badge-blue">{stats.duplicateGroups}</span>
          )}
        </NavLink>
        <NavLink to="/similar" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Similares</span>
          {stats && stats.similarGroups > 0 && (
            <span className="badge">{stats.similarGroups}</span>
          )}
        </NavLink>
        <NavLink to="/recommendations" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Recomendaciones</span>
          {stats && stats.recommendedCount > 0 && (
            <span className="badge badge-amber">{stats.recommendedCount}</span>
          )}
        </NavLink>
        <NavLink to="/swipe" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Modo Swipe</span>
        </NavLink>
        <NavLink to="/albums" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Álbumes</span>
          {stats && stats.albumsCount > 0 && <span className="badge">{stats.albumsCount}</span>}
        </NavLink>
        <NavLink to="/import" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Takeout</span>
        </NavLink>
        <NavLink to="/trash" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Papelera</span>
          {stats && stats.trashCount > 0 && (
            <span className="badge badge-red">{stats.trashCount}</span>
          )}
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span>Ajustes</span>
        </NavLink>
      </aside>

      <main className="main-content">
        <Routes>
          <Route path="/" element={<Dashboard stats={stats} jobs={jobs} onRefresh={refresh} />} />
          <Route path="/duplicates" element={<Duplicates onChanged={refresh} />} />
          <Route path="/similar" element={<Similar onChanged={refresh} />} />
          <Route path="/recommendations" element={<Recommendations onChanged={refresh} />} />
          <Route path="/swipe" element={<Swipe stats={stats} onChanged={refresh} />} />
          <Route path="/albums" element={<Albums jobs={jobs} onRefresh={refresh} />} />
          <Route path="/import" element={<Import jobs={jobs} onRefresh={refresh} />} />
          <Route path="/trash" element={<Trash onChanged={refresh} />} />
          <Route path="/settings" element={<Settings onSaved={refresh} />} />
        </Routes>
      </main>

      <nav className="mobile-nav">
        <NavLink to="/" end>Panel</NavLink>
        <NavLink to="/duplicates">Dup</NavLink>
        <NavLink to="/recommendations">Rec</NavLink>
        <NavLink to="/swipe">Swipe</NavLink>
        <NavLink to="/albums">Álbumes</NavLink>
        <NavLink to="/trash">Papelera</NavLink>
      </nav>
    </div>
  );
}

class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 28, maxWidth: 640, margin: '40px auto' }}>
          <div className="card" style={{ borderColor: 'var(--red)' }}>
            <h2 style={{ marginTop: 0 }}>Se ha producido un error en la interfaz</h2>
            <p className="mono" style={{ color: '#fca5a5' }}>
              {this.state.error.message}
            </p>
            <button className="btn btn-primary" onClick={() => window.location.reload()}>
              Recargar página
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppInner />
      </BrowserRouter>
    </ErrorBoundary>
  );
}
