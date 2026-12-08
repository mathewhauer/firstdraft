import { useCallback, useEffect, useRef, useState } from "react";
import type {
  HealthResponse,
  ProjectFileEntry,
  ProjectSummaryResponse,
  RenderFormat,
  RenderResult,
  SmokeRuntime,
  SmokeTestResult,
  ToolchainInfo,
} from "@vellum/shared";

interface FilePayload {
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

  const [activePath, setActivePath] = useState<string | null>(null);
  const [savedContent, setSavedContent] = useState<string>("");
  const [draftContent, setDraftContent] = useState<string>("");
  const [saving, setSaving] = useState(false);

  const [format, setFormat] = useState<RenderFormat>("pdf");
  const [rendering, setRendering] = useState(false);
  const [lastRender, setLastRender] = useState<RenderResult | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFileName, setPdfFileName] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [runningSmoke, setRunningSmoke] = useState<SmokeRuntime | null>(null);
  const [smokeResults, setSmokeResults] = useState<Partial<Record<SmokeRuntime, SmokeTestResult>>>(
    {}
  );
  const [announcement, setAnnouncement] = useState("");

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const isDirty = activePath !== null && draftContent !== savedContent;

  // Determine which .qmd file Compile targets: the open .qmd file, or the project entry file (MainText.qmd)
  const renderTarget =
    activePath && (activePath.endsWith(".qmd") || activePath.endsWith(".Rmd"))
      ? activePath
      : project?.entryFile ?? "MainText.qmd";

  const loadFile = useCallback(async (relPath: string) => {
    try {
      const res = await fetch(`/api/project/file?path=${encodeURIComponent(relPath)}`);
      if (!res.ok) {
        throw new Error(`Could not read ${relPath}`);
      }
      const data = (await res.json()) as FilePayload;
      setActivePath(data.path);
      setSavedContent(data.content);
      setDraftContent(data.content);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load file");
    }
  }, []);

  const refreshHealth = useCallback(async (force = false) => {
    const res = await fetch(force ? "/api/health?refresh=1" : "/api/health");
    if (!res.ok) {
      throw new Error("Vellum server health check failed.");
    }
    const data = (await res.json()) as HealthResponse;
    setHealth(data);
  }, []);

  const bootstrap = useCallback(async () => {
    setError(null);
    try {
      const [projectRes] = await Promise.all([fetch("/api/project"), refreshHealth(false)]);
      if (!projectRes.ok) {
        throw new Error("Could not load project workspace.");
      }
      const projectData = (await projectRes.json()) as ProjectSummaryResponse;
      setProject(projectData);

      if (projectData.entryFile) {
        await loadFile(projectData.entryFile);
      }
      if (projectData.existingPdf) {
        setPdfFileName(projectData.existingPdf);
        setPdfUrl(
          `/api/project/output?path=${encodeURIComponent(projectData.existingPdf)}&rev=${Date.now()}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to connect to Vellum server.");
    }
  }, [loadFile, refreshHealth]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const saveCurrentFile = useCallback(async (): Promise<boolean> => {
    if (!activePath) return true;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/project/file", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: activePath, content: draftContent }),
      });
      if (!res.ok) {
        throw new Error(`Failed to save ${activePath}`);
      }
      setSavedContent(draftContent);
      setAnnouncement(`Saved ${activePath}.`);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save file.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [activePath, draftContent]);

  const handleSelectFile = useCallback(
    async (relPath: string) => {
      if (relPath === activePath) return;
      if (isDirty) {
        const saved = await saveCurrentFile();
        if (!saved) return;
      }
      await loadFile(relPath);
    },
    [activePath, isDirty, loadFile, saveCurrentFile]
  );

  const handleCompile = useCallback(async () => {
    if (isDirty) {
      const saved = await saveCurrentFile();
      if (!saved) return;
    }

    setRendering(true);
    setError(null);
    setAnnouncement(`Compiling ${renderTarget} with Quarto (${format})…`);

    try {
      const res = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: renderTarget, format }),
      });
      const result = (await res.json()) as RenderResult;
      setLastRender(result);

      if (result.ok && result.outputUrl) {
        setPdfUrl(result.outputUrl);
        setPdfFileName(result.outputFile);
        setAnnouncement(
          `Compiled ${result.outputFile ?? renderTarget} in ${(result.durationMs / 1000).toFixed(1)}s.`
        );
      } else {
        setLogOpen(true);
        setError(`Quarto compile failed for ${result.file}. Inspect the compile log below.`);
        setAnnouncement(`Compile failed for ${result.file}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Render request failed.");
      setLogOpen(true);
    } finally {
      setRendering(false);
    }
  }, [format, isDirty, renderTarget, saveCurrentFile]);

  const runSmoke = async (runtime: SmokeRuntime) => {
    setRunningSmoke(runtime);
    try {
      const res = await fetch(`/api/smoke-test/${runtime}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const result = (await res.json()) as SmokeTestResult;
      setSmokeResults((prev) => ({ ...prev, [runtime]: result }));
      setAnnouncement(
        `${runtime.toUpperCase()} smoke test ${result.ok ? "passed" : "failed"} in ${result.durationMs}ms.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run smoke test.");
    } finally {
      setRunningSmoke(null);
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveCurrentFile();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void handleCompile();
    }
  };

  const openToolchainModal = () => {
    dialogRef.current?.showModal();
  };

  const closeToolchainModal = () => {
    dialogRef.current?.close();
  };

  const downloadHref = pdfFileName
    ? `/api/project/output?path=${encodeURIComponent(pdfFileName)}&download=1`
    : null;

  return (
    <div className="studio-shell">
      <a href="#source-editor" className="skip-link visually-hidden">
        Skip to editor
      </a>

      <div className="visually-hidden" aria-live="polite">
        {announcement}
      </div>

      <header className="topbar">
        <div className="brand">
          <h1 className="brand-name">Vellum</h1>
          {project ? <span className="badge badge-neutral">{project.name}</span> : null}
        </div>

        <div className="topbar-controls">
          <div className="control-group">
            <label htmlFor="render-engine" className="control-label">
              PDF Engine
            </label>
            <select
              id="render-engine"
              className="select-input"
              value={format}
              onChange={(e) => setFormat(e.target.value as RenderFormat)}
              disabled={rendering}
            >
              <option value="pdf">LaTeX PDF (TinyTeX)</option>
              <option value="typst">Typst PDF (Fast)</option>
            </select>
          </div>

          <button
            type="button"
            className="btn"
            onClick={() => void saveCurrentFile()}
            disabled={!isDirty || saving}
          >
            {saving ? "Saving…" : isDirty ? "Save*" : "Saved"}
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleCompile()}
            disabled={rendering}
          >
            {rendering ? "Compiling…" : `Compile ${renderTarget}`}
          </button>

          <button type="button" className="btn" onClick={openToolchainModal}>
            Toolchains
            {health ? (
              <span className={`badge ${health.status === "ok" ? "badge-ok" : "badge-warn"}`}>
                {health.status === "ok" ? "OK" : "!"}
              </span>
            ) : null}
          </button>
        </div>
      </header>

      <nav className="sidebar" aria-label="Project files">
        <h2 className="sidebar-heading">Project Files</h2>
        {project && project.files.length > 0 ? (
          <FileTree
            entries={project.files}
            selectedPath={activePath}
            onSelect={(p) => void handleSelectFile(p)}
          />
        ) : (
          <p className="pane-hint">Loading files…</p>
        )}

        <div className="sidebar-tip">
          <strong>Tip:</strong> Edit <code>MainText.qmd</code> or <code>R/analyze.R</code> and press{" "}
          <kbd>Ctrl+Enter</kbd> to save and recompile the PDF.
        </div>
      </nav>

      <main className="editor-pane" aria-label="Source editor">
        <div className="pane-bar">
          <div className="pane-title-group">
            <h2 className="pane-title">{activePath ?? "No file selected"}</h2>
            {isDirty ? <span className="badge badge-warn">Unsaved</span> : null}
          </div>
          <span className="pane-hint">Ctrl+S save · Ctrl+Enter compile</span>
        </div>

        {error ? (
          <div role="alert" className="error-banner">
            {error}
          </div>
        ) : null}

        <label htmlFor="source-editor" className="visually-hidden">
          Manuscript source code for {activePath ?? "active file"}
        </label>
        <textarea
          id="source-editor"
          className="source-textarea"
          value={draftContent}
          onChange={(e) => setDraftContent(e.target.value)}
          onKeyDown={handleEditorKeyDown}
          spellCheck={false}
          placeholder="Select a file from the left sidebar…"
        />

        <div className="log-drawer">
          <div className="log-drawer-bar">
            <div className="pane-title-group">
              <span className="control-label">Compile Log</span>
              {lastRender ? (
                <span className={`badge ${lastRender.ok ? "badge-ok" : "badge-err"}`}>
                  {lastRender.ok
                    ? `Succeeded · ${(lastRender.durationMs / 1000).toFixed(1)}s`
                    : `Failed · ${(lastRender.durationMs / 1000).toFixed(1)}s`}
                </span>
              ) : (
                <span className="pane-hint">Not compiled yet</span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              aria-expanded={logOpen}
              onClick={() => setLogOpen((open) => !open)}
            >
              {logOpen ? "Hide Log" : "Show Log"}
            </button>
          </div>
          {logOpen && lastRender ? (
            <pre className="log-output">
              {[
                `$ ${lastRender.command}`,
                lastRender.stdout,
                lastRender.stderr,
              ]
                .filter(Boolean)
                .join("\n\n")}
            </pre>
          ) : null}
        </div>
      </main>

      <section className="preview-pane" aria-labelledby="preview-heading">
        <div className="pane-bar">
          <div className="pane-title-group">
            <h2 id="preview-heading" className="pane-title">
              {pdfFileName ?? "PDF Preview"}
            </h2>
            {lastRender?.ok ? (
              <span className="badge badge-ok">{lastRender.format.toUpperCase()}</span>
            ) : null}
          </div>
          {downloadHref ? (
            <a className="btn" href={downloadHref} download>
              Download PDF
            </a>
          ) : null}
        </div>

        <div className="pdf-container">
          {pdfUrl ? (
            <iframe
              key={pdfUrl}
              title={`Compiled PDF preview for ${pdfFileName ?? renderTarget}`}
              src={pdfUrl}
              className="pdf-frame"
            />
          ) : (
            <div className="preview-empty">
              <h2>Ready to Render</h2>
              <p>
                Click below to run R/Python chunks via Quarto and display the compiled PDF right
                here.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleCompile()}
                disabled={rendering}
              >
                {rendering ? "Compiling PDF…" : `Compile ${renderTarget}`}
              </button>
            </div>
          )}
        </div>
      </section>

      <dialog ref={dialogRef} className="toolchain-dialog" aria-labelledby="toolchain-dialog-title">
        <div className="dialog-inner">
          <div className="dialog-header">
            <h2 id="toolchain-dialog-title" className="dialog-title">
              Local Toolchains &amp; R/Python Smoke Tests
            </h2>
            <div className="control-group">
              <button type="button" className="btn" onClick={() => void refreshHealth(true)}>
                Re-check
              </button>
              <button type="button" className="btn" onClick={closeToolchainModal}>
                Close
              </button>
            </div>
          </div>

          <div className="dialog-body">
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
              <p className="pane-hint">Loading toolchain status…</p>
            )}

            <div>
              <div className="smoke-row">
                <span className="control-label">Quick Runtime Parity Check</span>
                <div className="control-group">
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

              {smokeResults.r || smokeResults.python ? (
                <div className="smoke-grid" style={{ marginBlockStart: "0.75rem" }}>
                  {(["r", "python"] as const).map((rt) => {
                    const res = smokeResults[rt];
                    if (!res) return null;
                    return (
                      <article key={rt} className="tool-card">
                        <div className="tool-card-top">
                          <h3 className="tool-name">
                            {rt === "r" ? "R Runtime" : "Python Runtime"}
                          </h3>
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
            </div>
          </div>
        </div>
      </dialog>
    </div>
  );
}
