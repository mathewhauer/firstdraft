import { useCallback, useEffect, useState } from "react";
import type {
  HealthResponse,
  ProjectFileEntry,
  ProjectSummaryResponse,
  SmokeRuntime,
  SmokeTestResult,
  ToolchainInfo,
} from "@vellum/shared";

interface FilePreview {
  path: string;
  content: string;
}

function ToolchainCard({ info }: { info: ToolchainInfo }) {
  return (
    <article className="tool-card">
      <div className="tool-card-top">
        <h3 className="tool-name">{info.name}</h3>
        <span className={`badge ${info.available ? "badge-ok" : "badge-warn"}`}>
          {info.available ? `Ready (${info.source})` : "Missing"}
        </span>
      </div>
      <p className="tool-version">{info.version ?? "Not detected"}</p>
      <p className="tool-path">{info.path ?? info.notes ?? "Unavailable"}</p>
    </article>
  );
}

function FileTree({
  entries,
  selectedPath,
  onSelect,
  nested = false,
}: {
  entries: ProjectFileEntry[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
  nested?: boolean;
}) {
  return (
    <ul className={`file-list ${nested ? "file-list-nested" : ""}`} role="list">
      {entries.map((entry) => (
        <li key={entry.path}>
          {entry.type === "directory" ? (
            <>
              <div className="file-dir-label">{entry.name}/</div>
              {entry.children && entry.children.length > 0 ? (
                <FileTree
                  entries={entry.children}
                  selectedPath={selectedPath}
                  onSelect={onSelect}
                  nested
                />
              ) : null}
            </>
          ) : (
            <button
              type="button"
              className="file-btn"
              aria-current={selectedPath === entry.path ? "true" : undefined}
              onClick={() => onSelect(entry.path)}
            >
              <span>{entry.name}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [project, setProject] = useState<ProjectSummaryResponse | null>(null);
  const [selectedFile, setSelectedFile] = useState<FilePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningSmoke, setRunningSmoke] = useState<SmokeRuntime | null>(null);
  const [smokeResults, setSmokeResults] = useState<Partial<Record<SmokeRuntime, SmokeTestResult>>>(
    {}
  );
  const [announcement, setAnnouncement] = useState("");

  const loadFile = useCallback(async (relPath: string) => {
    try {
      const res = await fetch(`/api/project/file?path=${encodeURIComponent(relPath)}`);
      if (!res.ok) {
        throw new Error(`Could not read ${relPath}`);
      }
      const data = (await res.json()) as FilePreview;
      setSelectedFile(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read project file");
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [healthRes, projectRes] = await Promise.all([
        fetch("/api/health"),
        fetch("/api/project"),
      ]);
      if (!healthRes.ok || !projectRes.ok) {
        throw new Error("Vellum server returned an error response.");
      }
      const healthData = (await healthRes.json()) as HealthResponse;
      const projectData = (await projectRes.json()) as ProjectSummaryResponse;
      setHealth(healthData);
      setProject(projectData);
      if (projectData.entryFile) {
        await loadFile(projectData.entryFile);
      }
      setAnnouncement("Toolchain status and project files refreshed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to reach Vellum server.");
    } finally {
      setLoading(false);
    }
  }, [loadFile]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const runSmoke = async (runtime: SmokeRuntime) => {
    setRunningSmoke(runtime);
    setError(null);
    try {
      const res = await fetch(`/api/smoke-test/${runtime}`, { method: "POST" });
      if (!res.ok) {
        throw new Error(`Smoke test request failed (${res.status})`);
      }
      const result = (await res.json()) as SmokeTestResult;
      setSmokeResults((prev) => ({ ...prev, [runtime]: result }));
      setAnnouncement(
        `${runtime.toUpperCase()} smoke test ${result.ok ? "passed" : "failed"} in ${result.durationMs}ms.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to execute smoke test.");
    } finally {
      setRunningSmoke(null);
    }
  };

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <header className="topbar">
        <div className="brand">
          <h1 className="brand-name">Vellum</h1>
          <span className="brand-phase">Phase 0 — Scaffold & Toolchain</span>
        </div>

        <div className="topbar-meta">
          {project ? <span className="badge badge-ok">Project: {project.name}</span> : null}
          {health ? (
            <span className={`badge ${health.status === "ok" ? "badge-ok" : "badge-warn"}`}>
              Server: {health.status === "ok" ? "Ready" : "Degraded"}
            </span>
          ) : null}
          <button type="button" className="btn" onClick={() => void refresh()} disabled={loading}>
            {loading ? "Checking…" : "Refresh Status"}
          </button>
        </div>
      </header>

      <nav className="sidebar" aria-label="Project files">
        <h2 className="sidebar-heading">Project Workspace</h2>
        {project && project.files.length > 0 ? (
          <FileTree
            entries={project.files}
            selectedPath={selectedFile?.path ?? null}
            onSelect={(p) => void loadFile(p)}
          />
        ) : (
          <p className="panel-subtitle">No files loaded yet.</p>
        )}
      </nav>

      <main id="main-content" className="main-pane" tabIndex={-1}>
        <div className="visually-hidden" aria-live="polite">
          {announcement}
        </div>

        {error ? (
          <div role="alert" className="error-banner">
            {error}
          </div>
        ) : null}

        <section className="panel" aria-labelledby="toolchains-heading">
          <div className="panel-header">
            <div>
              <h2 id="toolchains-heading" className="panel-title">
                Local Execution Toolchains
              </h2>
              <p className="panel-subtitle">
                Auto-detected runtimes behind <code>LocalProcessAdapter</code> (
                <code>/api/health</code>)
              </p>
            </div>
          </div>

          {health ? (
            <div className="toolchain-grid">
              <ToolchainCard info={health.node} />
              <ToolchainCard info={health.toolchains.r} />
              <ToolchainCard info={health.toolchains.quarto} />
              <ToolchainCard info={health.toolchains.latex} />
              <ToolchainCard info={health.toolchains.python} />
              <ToolchainCard info={health.toolchains.uv} />
            </div>
          ) : (
            <p className="panel-subtitle">Connecting to Vellum server…</p>
          )}
        </section>

        <section className="panel" aria-labelledby="parity-heading">
          <div className="panel-header">
            <div>
              <h2 id="parity-heading" className="panel-title">
                R &amp; Python Parity Smoke Tests
              </h2>
              <p className="panel-subtitle">
                Verify live execution for both R and Python inside the active project directory.
              </p>
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void runSmoke("r")}
                disabled={runningSmoke !== null}
              >
                {runningSmoke === "r" ? "Running R…" : "Run R Hello World"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void runSmoke("python")}
                disabled={runningSmoke !== null}
              >
                {runningSmoke === "python" ? "Running Python…" : "Run Python Hello World"}
              </button>
            </div>
          </div>

          {(smokeResults.r || smokeResults.python) ? (
            <div className="smoke-grid">
              {(["r", "python"] as const).map((rt) => {
                const res = smokeResults[rt];
                if (!res) return null;
                return (
                  <article key={rt} className="tool-card">
                    <div className="tool-card-top">
                      <h3 className="tool-name">{rt === "r" ? "R Runtime" : "Python Runtime"}</h3>
                      <span className={`badge ${res.ok ? "badge-ok" : "badge-err"}`}>
                        {res.ok ? `Passed · ${res.durationMs}ms` : "Failed"}
                      </span>
                    </div>
                    <pre className="code-block">
                      {res.stdout || res.stderr || "(no output)"}
                    </pre>
                  </article>
                );
              })}
            </div>
          ) : null}
        </section>

        <section className="panel" aria-labelledby="file-preview-heading">
          <div className="panel-header">
            <div>
              <h2 id="file-preview-heading" className="panel-title">
                {selectedFile ? selectedFile.path : "Project File Preview"}
              </h2>
              <p className="panel-subtitle">
                Self-contained project files served via <code>LocalStorageAdapter</code>
              </p>
            </div>
          </div>
          <pre className="code-block">
            {selectedFile ? selectedFile.content : "Select a file from the left sidebar."}
          </pre>
        </section>
      </main>
    </div>
  );
}
