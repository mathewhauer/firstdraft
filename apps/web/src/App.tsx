import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bold,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Code2,
  Columns2,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Hash,
  History,
  Italic,
  Menu,
  MessageSquare,
  Moon,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Pencil,
  Play,
  Quote,
  Redo2,
  RefreshCw,
  Save,
  Search,
  Share2,
  Sigma,
  Sun,
  Terminal,
  Trash2,
  Undo2,
  Wrench,
  X,
} from "lucide-react";
import type {
  BibEntry,
  GitStatusResponse,
  HealthResponse,
  ProjectFileEntry,
  ProjectsListResponse,
  ProjectSummaryResponse,
  RenderFormat,
  RenderResult,
  SmokeRuntime,
  SmokeTestResult,
  ToolchainInfo,
} from "@firstdraft/shared";
import { AgentChatPanel } from "./components/AgentChatPanel";
import { CodeEditor, type CodeEditorHandle } from "./components/CodeEditor";
import { GitHubSyncModal } from "./components/GitHubSyncModal";
import { PdfViewer } from "./components/PdfViewer";
import { ProjectsModal } from "./components/ProjectsModal";
import { VisualPreview } from "./components/VisualPreview";
import { useColorScheme, type ColorSchemePreference } from "./hooks/useColorScheme";
import { computeDocumentStats, parseDocumentOutline } from "./utils/outline";

interface FilePayload {
  path: string;
  content: string;
}

interface SessionEvent {
  id: string;
  label: string;
  detail: string;
  time: string;
}

type LayoutMode = "editor" | "split" | "pdf";
type EditorMode = "code" | "visual";
type UtilityTab = "review" | "history" | "chat" | null;

function fileIconFor(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".qmd") || lower.endsWith(".rmd")) {
    return <FileText size={14} className="file-icon-qmd" aria-hidden="true" />;
  }
  if (lower.endsWith(".r")) {
    return <FileCode2 size={14} className="file-icon-r" aria-hidden="true" />;
  }
  if (lower.endsWith(".py")) {
    return <FileCode2 size={14} className="file-icon-py" aria-hidden="true" />;
  }
  if (lower.endsWith(".bib")) {
    return <BookOpen size={14} className="file-icon-bib" aria-hidden="true" />;
  }
  return <FileText size={14} className="file-icon-dir" aria-hidden="true" />;
}

function flattenQmdFiles(entries: ProjectFileEntry[]): string[] {
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.type === "file" && (entry.name.endsWith(".qmd") || entry.name.endsWith(".Rmd"))) {
      out.push(entry.path);
    } else if (entry.type === "directory" && entry.children) {
      out.push(...flattenQmdFiles(entry.children));
    }
  }
  return out;
}

function ToolchainCard({ info }: { info: ToolchainInfo }) {
  return (
    <article className="tool-card">
      <div className="tool-card-top">
        <h3 className="tool-card-name">{info.name}</h3>
        <span className={`badge ${info.available ? "badge-ok" : "badge-warn"}`}>
          {info.available ? info.source : "Missing"}
        </span>
      </div>
      <p className="tool-card-meta">{info.version ?? "Not detected"}</p>
      <p className="tool-card-meta">{info.path ?? info.notes ?? "Unavailable"}</p>
    </article>
  );
}

function FileTree({
  entries,
  selectedPath,
  onSelect,
  onRename,
  onDelete,
  nested = false,
}: {
  entries: ProjectFileEntry[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
  onRename: (path: string) => void;
  onDelete: (path: string) => void;
  nested?: boolean;
}) {
  return (
    <ul className={`file-tree ${nested ? "file-tree-nested" : ""}`} role="list">
      {entries.map((entry) => (
        <li key={entry.path}>
          {entry.type === "directory" ? (
            <>
              <div className="file-row">
                <div className="file-item-btn" style={{ cursor: "default", fontWeight: 600 }}>
                  <Folder size={14} className="file-icon-dir" aria-hidden="true" />
                  <span className="file-item-name">{entry.name}</span>
                </div>
                <div className="file-row-actions">
                  <button
                    type="button"
                    className="ol-icon-btn ol-icon-btn-sm"
                    aria-label={`Delete folder ${entry.path}`}
                    onClick={() => onDelete(entry.path)}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {entry.children && entry.children.length > 0 ? (
                <FileTree
                  entries={entry.children}
                  selectedPath={selectedPath}
                  onSelect={onSelect}
                  onRename={onRename}
                  onDelete={onDelete}
                  nested
                />
              ) : null}
            </>
          ) : (
            <div
              className={`file-row ${selectedPath === entry.path ? "file-row-active" : ""}`}
            >
              <button
                type="button"
                className="file-item-btn"
                aria-current={selectedPath === entry.path ? "true" : undefined}
                onClick={() => onSelect(entry.path)}
              >
                {fileIconFor(entry.name)}
                <span className="file-item-name">{entry.name}</span>
              </button>
              <div className="file-row-actions">
                <button
                  type="button"
                  className="ol-icon-btn ol-icon-btn-sm"
                  aria-label={`Rename ${entry.path}`}
                  onClick={() => onRename(entry.path)}
                >
                  <Pencil size={12} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ol-icon-btn ol-icon-btn-sm"
                  aria-label={`Delete ${entry.path}`}
                  onClick={() => onDelete(entry.path)}
                >
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function App() {
  const { preference, systemScheme, resolvedScheme, setPreference, toggleScheme } =
    useColorScheme();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [project, setProject] = useState<ProjectSummaryResponse | null>(null);
  const [projectsData, setProjectsData] = useState<ProjectsListResponse | null>(null);
  const [gitStatus, setGitStatus] = useState<GitStatusResponse | null>(null);
  const [bibEntries, setBibEntries] = useState<BibEntry[]>([]);

  const [activePath, setActivePath] = useState<string | null>(null);
  const [mainDocument, setMainDocument] = useState<string>("MainText.qmd");
  const [savedContent, setSavedContent] = useState<string>("");
  const [draftContent, setDraftContent] = useState<string>("");
  const [saving, setSaving] = useState(false);

  const [editorMode, setEditorMode] = useState<EditorMode>("code");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("split");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(235);
  const [editorRatio, setEditorRatio] = useState(50);
  const [utilityTab, setUtilityTab] = useState<UtilityTab>(null);

  const [fontSize, setFontSize] = useState<number>(13);
  const [wordWrap, setWordWrap] = useState<boolean>(true);
  const [autoCompileOnSave, setAutoCompileOnSave] = useState<boolean>(false);

  const [format, setFormat] = useState<RenderFormat>("pdf");
  const [rendering, setRendering] = useState(false);
  const [lastRender, setLastRender] = useState<RenderResult | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFileName, setPdfFileName] = useState<string | null>(null);
  const [showLogsView, setShowLogsView] = useState(false);

  const [compileMenuOpen, setCompileMenuOpen] = useState(false);
  const [citeMenuOpen, setCiteMenuOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [historyEvents, setHistoryEvents] = useState<SessionEvent[]>([]);

  const [runningSmoke, setRunningSmoke] = useState<SmokeRuntime | null>(null);
  const [smokeResults, setSmokeResults] = useState<Partial<Record<SmokeRuntime, SmokeTestResult>>>(
    {}
  );

  // Create file/folder modal state
  const [createKind, setCreateKind] = useState<"file" | "directory">("file");
  const [createPath, setCreatePath] = useState("");
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const menuDialogRef = useRef<HTMLDialogElement | null>(null);
  const projectsDialogRef = useRef<HTMLDialogElement | null>(null);
  const githubDialogRef = useRef<HTMLDialogElement | null>(null);
  const toolchainDialogRef = useRef<HTMLDialogElement | null>(null);
  const wordCountDialogRef = useRef<HTMLDialogElement | null>(null);
  const shareDialogRef = useRef<HTMLDialogElement | null>(null);
  const createDialogRef = useRef<HTMLDialogElement | null>(null);
  const renameDialogRef = useRef<HTMLDialogElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const isDirty = activePath !== null && draftContent !== savedContent;

  const qmdFiles = useMemo(
    () => (project ? flattenQmdFiles(project.files) : ["MainText.qmd"]),
    [project]
  );

  const outlineItems = useMemo(() => parseDocumentOutline(draftContent), [draftContent]);
  const docStats = useMemo(() => computeDocumentStats(draftContent), [draftContent]);

  const renderTarget =
    activePath && (activePath.endsWith(".qmd") || activePath.endsWith(".Rmd"))
      ? activePath
      : mainDocument;

  const recordEvent = useCallback((label: string, detail: string) => {
    setHistoryEvents((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label,
        detail,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      },
      ...prev.slice(0, 29),
    ]);
  }, []);

  const loadFile = useCallback(async (relPath: string) => {
    try {
      const res = await fetch(`/api/project/file?path=${encodeURIComponent(relPath)}`);
      if (!res.ok) throw new Error(`Could not read ${relPath}`);
      const data = (await res.json()) as FilePayload;
      setActivePath(data.path);
      setSavedContent(data.content);
      setDraftContent(data.content);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load file");
    }
  }, []);

  const refreshBib = useCallback(async () => {
    try {
      const res = await fetch("/api/project/bib");
      if (res.ok) {
        const data = (await res.json()) as { entries: BibEntry[] };
        setBibEntries(data.entries);
      }
    } catch {
      // Ignore optional bib load failures
    }
  }, []);

  const refreshHealth = useCallback(async (force = false) => {
    const res = await fetch(force ? "/api/health?refresh=1" : "/api/health");
    if (!res.ok) throw new Error("FirstDraft server health check failed.");
    const data = (await res.json()) as HealthResponse;
    setHealth(data);
  }, []);

  const refreshProject = useCallback(async () => {
    const res = await fetch("/api/project");
    if (!res.ok) throw new Error("Could not load project workspace.");
    const projectData = (await res.json()) as ProjectSummaryResponse;
    setProject(projectData);
    return projectData;
  }, []);

  const refreshProjectsList = useCallback(async () => {
    try {
      const res = await fetch("/api/projects");
      if (res.ok) {
        const data = (await res.json()) as ProjectsListResponse;
        setProjectsData(data);
      }
    } catch {
      // Optional
    }
  }, []);

  const refreshGitStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/git/status");
      if (res.ok) {
        const data = (await res.json()) as GitStatusResponse;
        setGitStatus(data);
      }
    } catch {
      // Optional
    }
  }, []);

  const loadWorkspaceForActiveProject = useCallback(async () => {
    setLastRender(null);
    setShowLogsView(false);
    const [projectData] = await Promise.all([
      refreshProject(),
      refreshBib(),
      refreshGitStatus(),
    ]);

    if (projectData.entryFile) {
      setMainDocument(projectData.entryFile);
      await loadFile(projectData.entryFile);
    } else {
      const firstFile = projectData.files.find((f) => f.type === "file")?.path ?? null;
      if (firstFile) {
        await loadFile(firstFile);
      } else {
        setActivePath(null);
        setSavedContent("");
        setDraftContent("");
      }
    }

    if (projectData.existingPdf) {
      setPdfFileName(projectData.existingPdf);
      setPdfUrl(
        `/api/project/output?path=${encodeURIComponent(projectData.existingPdf)}&rev=${Date.now()}`
      );
    } else {
      setPdfFileName(null);
      setPdfUrl(null);
    }
  }, [loadFile, refreshBib, refreshGitStatus, refreshProject]);

  const handleProjectActivated = useCallback(
    async (updated: ProjectsListResponse, label: string) => {
      setProjectsData(updated);
      await loadWorkspaceForActiveProject();
      recordEvent("Project", label);
      setAnnouncement(label);
    },
    [loadWorkspaceForActiveProject, recordEvent]
  );

  const bootstrap = useCallback(async () => {
    setError(null);
    try {
      await Promise.all([
        loadWorkspaceForActiveProject(),
        refreshHealth(false),
        refreshProjectsList(),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to connect to FirstDraft server.");
    }
  }, [loadWorkspaceForActiveProject, refreshHealth, refreshProjectsList]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Close dropdown menus when clicking outside
  useEffect(() => {
    if (!compileMenuOpen && !citeMenuOpen) return;
    const onDocClick = () => {
      setCompileMenuOpen(false);
      setCiteMenuOpen(false);
    };
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [compileMenuOpen, citeMenuOpen]);

  const handleCompile = useCallback(
    async (overrideFormat?: RenderFormat, overrideFile?: string) => {
      const targetFormat = overrideFormat ?? format;
      const targetFile = overrideFile ?? renderTarget;

      if (activePath && draftContent !== savedContent) {
        setSaving(true);
        try {
          const saveRes = await fetch("/api/project/file", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: activePath, content: draftContent }),
          });
          if (!saveRes.ok) throw new Error(`Failed to save ${activePath}`);
          setSavedContent(draftContent);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed to save before compiling.");
          setSaving(false);
          return;
        } finally {
          setSaving(false);
        }
      }

      setRendering(true);
      setError(null);
      setAnnouncement(`Compiling ${targetFile} (${targetFormat})…`);

      try {
        const res = await fetch("/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: targetFile, format: targetFormat }),
        });
        const result = (await res.json()) as RenderResult;
        setLastRender(result);

        if (result.ok && result.outputUrl) {
          if (targetFormat === "docx") {
            window.location.href = `${result.outputUrl}&download=1`;
            recordEvent("Exported DOCX", `${result.outputFile ?? targetFile} (${(result.durationMs / 1000).toFixed(1)}s)`);
            setAnnouncement(`Exported ${result.outputFile ?? "document.docx"}.`);
          } else {
            setPdfUrl(result.outputUrl);
            setPdfFileName(result.outputFile);
            setShowLogsView(false);
            recordEvent(
              `Compiled (${targetFormat.toUpperCase()})`,
              `${result.outputFile ?? targetFile} in ${(result.durationMs / 1000).toFixed(1)}s`
            );
            setAnnouncement(
              `Compiled ${result.outputFile ?? targetFile} in ${(result.durationMs / 1000).toFixed(1)}s.`
            );
          }
        } else {
          setShowLogsView(true);
          if (layoutMode === "editor") setLayoutMode("split");
          recordEvent("Compile Failed", `${result.file} (${targetFormat})`);
          setError(`Quarto compile failed for ${result.file}. Inspect Logs for details.`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Render request failed.");
        setShowLogsView(true);
      } finally {
        setRendering(false);
      }
    },
    [activePath, draftContent, format, layoutMode, recordEvent, renderTarget, savedContent]
  );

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
      if (!res.ok) throw new Error(`Failed to save ${activePath}`);
      setSavedContent(draftContent);
      recordEvent("Saved file", activePath);
      setAnnouncement(`Saved ${activePath}.`);
      void refreshGitStatus();
      if (activePath.toLowerCase().endsWith(".bib")) {
        void refreshBib();
      }
      if (autoCompileOnSave) {
        void handleCompile();
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save file.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [activePath, autoCompileOnSave, draftContent, handleCompile, recordEvent, refreshBib, refreshGitStatus]);

  const handleSelectFile = useCallback(
    async (relPath: string) => {
      if (relPath === activePath) return;
      if (isDirty) {
        const ok = await saveCurrentFile();
        if (!ok) return;
      }
      await loadFile(relPath);
    },
    [activePath, isDirty, loadFile, saveCurrentFile]
  );

  const openCreateModal = (kind: "file" | "directory") => {
    setCreateKind(kind);
    setCreatePath(kind === "file" ? "sections/new-section.qmd" : "R");
    createDialogRef.current?.showModal();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = createPath.trim();
    if (!target) return;
    try {
      const defaultContent =
        createKind === "file" && target.endsWith(".qmd")
          ? `---\ntitle: "Untitled Section"\nformat: pdf\n---\n\n## Section\n\n`
          : "";
      const res = await fetch("/api/project/entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: target, type: createKind, content: defaultContent }),
      });
      if (!res.ok) {
        const errBody = (await res.json()) as { error?: string };
        throw new Error(errBody.error ?? "Failed to create entry");
      }
      await refreshProject();
      createDialogRef.current?.close();
      recordEvent(`Created ${createKind}`, target);
      if (createKind === "file") {
        await loadFile(target);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create item");
    }
  };

  const openRenameModal = (relPath: string) => {
    setRenameTarget(relPath);
    setRenameValue(relPath);
    renameDialogRef.current?.showModal();
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim() || renameTarget === renameValue.trim()) {
      renameDialogRef.current?.close();
      return;
    }
    try {
      const res = await fetch("/api/project/entry", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: renameTarget, to: renameValue.trim() }),
      });
      if (!res.ok) throw new Error("Rename failed");
      await refreshProject();
      if (activePath === renameTarget) {
        await loadFile(renameValue.trim());
      }
      recordEvent("Renamed", `${renameTarget} → ${renameValue.trim()}`);
      renameDialogRef.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not rename item");
    }
  };

  const handleDeleteEntry = async (relPath: string) => {
    if (!window.confirm(`Delete "${relPath}" from this project?`)) return;
    try {
      const res = await fetch(`/api/project/entry?path=${encodeURIComponent(relPath)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(`Could not delete ${relPath}`);
      const updated = await refreshProject();
      recordEvent("Deleted", relPath);
      if (activePath === relPath) {
        if (updated.entryFile) {
          await loadFile(updated.entryFile);
        } else {
          setActivePath(null);
          setDraftContent("");
          setSavedContent("");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete entry");
    }
  };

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
      recordEvent(
        `${runtime.toUpperCase()} Smoke Test`,
        result.ok ? `Passed (${result.durationMs}ms)` : "Failed"
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run smoke test.");
    } finally {
      setRunningSmoke(null);
    }
  };

  // Drag-to-resize Sidebar
  const startSidebarResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initial = sidebarWidth;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(175, Math.min(380, initial + (ev.clientX - startX)));
      setSidebarWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Drag-to-resize Editor <-> PDF split
  const startSplitResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setEditorRatio(Math.max(25, Math.min(75, pct)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const jumpToLine = (line: number) => {
    if (editorMode !== "code") {
      setEditorMode("code");
      setTimeout(() => editorRef.current?.scrollToLine(line), 30);
    } else {
      editorRef.current?.scrollToLine(line);
    }
  };

  const downloadPdfHref = pdfFileName
    ? `/api/project/output?path=${encodeURIComponent(pdfFileName)}&download=1`
    : null;

  const warningCount = useMemo(() => {
    if (!lastRender) return 0;
    const text = `${lastRender.stdout}\n${lastRender.stderr}`;
    const matches = text.match(/warning|warn:/gi);
    return matches ? matches.length : 0;
  }, [lastRender]);

  const handleWorkspaceMutated = useCallback(
    async (pdfUpdated?: string | null) => {
      await Promise.all([refreshProject(), refreshBib(), refreshGitStatus()]);
      if (activePath && !isDirty) {
        await loadFile(activePath);
      }
      if (pdfUpdated) {
        setPdfFileName(pdfUpdated);
        setPdfUrl(
          `/api/project/output?path=${encodeURIComponent(pdfUpdated)}&rev=${Date.now()}`
        );
        setShowLogsView(false);
      }
    },
    [activePath, isDirty, loadFile, refreshBib, refreshGitStatus, refreshProject]
  );

  const toggleUtility = (tab: Exclude<UtilityTab, null>) => {
    setUtilityTab((cur) => (cur === tab ? null : tab));
  };

  return (
    <div className="ide-shell">
      <a href="#source-editor" className="skip-link visually-hidden">
        Skip to editor
      </a>

      <div className="visually-hidden" aria-live="polite">
        {announcement}
      </div>

      {/* ================= OVERLEAF TOP HEADER BAR ================= */}
      <header className="ol-header">
        <div className="ol-header-left">
          <button
            type="button"
            className="ol-menu-btn"
            onClick={() => menuDialogRef.current?.showModal()}
          >
            <Menu size={15} aria-hidden="true" />
            <span>Menu</span>
          </button>

          <button
            type="button"
            className="ol-header-btn"
            onClick={() => {
              void refreshProjectsList();
              projectsDialogRef.current?.showModal();
            }}
          >
            <FolderOpen size={14} aria-hidden="true" />
            <span>Projects</span>
          </button>

          <span className="ol-brand-pill">
            <span className="ol-brand-dot" aria-hidden="true" />
            FirstDraft
          </span>
        </div>

        <div className="ol-header-center">
          <h1 className="ol-project-title">{project?.name ?? "sample-project"}</h1>
          {activePath ? <span className="ol-project-sub">{activePath}</span> : null}
        </div>

        <div className="ol-header-right">
          <button
            type="button"
            className="ol-header-btn"
            onClick={() => {
              void refreshGitStatus();
              githubDialogRef.current?.showModal();
            }}
          >
            <GitBranch size={14} aria-hidden="true" />
            <span>GitHub</span>
            {gitStatus && gitStatus.isStandaloneRepo && gitStatus.changedFiles.length > 0 ? (
              <span className="status-dot" aria-label="Uncommitted changes" />
            ) : null}
          </button>

          <button
            type="button"
            className="ol-header-btn"
            aria-pressed={utilityTab === "review"}
            onClick={() => toggleUtility("review")}
          >
            <CheckCircle2 size={14} aria-hidden="true" />
            <span>Review</span>
          </button>

          <button
            type="button"
            className="ol-header-btn"
            onClick={() => shareDialogRef.current?.showModal()}
          >
            <Share2 size={14} aria-hidden="true" />
            <span>Share</span>
          </button>

          <button
            type="button"
            className="ol-header-btn"
            aria-pressed={utilityTab === "history"}
            onClick={() => toggleUtility("history")}
          >
            <History size={14} aria-hidden="true" />
            <span>History</span>
          </button>

          <button
            type="button"
            className="ol-header-btn"
            aria-pressed={utilityTab === "chat"}
            onClick={() => toggleUtility("chat")}
          >
            <MessageSquare size={14} aria-hidden="true" />
            <span>AI Chat</span>
          </button>

          <span className="ol-header-divider" aria-hidden="true" />

          <div className="ol-layout-group" role="group" aria-label="Workspace layout">
            <button
              type="button"
              className="ol-layout-btn"
              aria-label="Editor only"
              aria-pressed={layoutMode === "editor"}
              onClick={() => setLayoutMode("editor")}
            >
              <PanelLeft size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ol-layout-btn"
              aria-label="Split editor and PDF"
              aria-pressed={layoutMode === "split"}
              onClick={() => setLayoutMode("split")}
            >
              <Columns2 size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ol-layout-btn"
              aria-label="PDF preview only"
              aria-pressed={layoutMode === "pdf"}
              onClick={() => setLayoutMode("pdf")}
            >
              <PanelRight size={14} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className="ol-header-btn"
            aria-label={resolvedScheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            onClick={toggleScheme}
          >
            {resolvedScheme === "dark" ? (
              <Sun size={15} aria-hidden="true" />
            ) : (
              <Moon size={15} aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {error ? (
        <div role="alert" className="error-toast">
          <span>{error}</span>
          <button
            type="button"
            className="ol-icon-btn ol-icon-btn-sm"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* ================= MAIN IDE BODY ================= */}
      <div className="ide-body">
        {/* LEFT SIDEBAR: FILE TREE + FILE OUTLINE */}
        {sidebarOpen ? (
          <>
            <nav
              className="ol-sidebar"
              style={{ inlineSize: `${sidebarWidth}px` }}
              aria-label="Project files and outline"
            >
              <div className="ol-sidebar-toolbar">
                <div className="ol-sidebar-actions">
                  <button
                    type="button"
                    className="ol-icon-btn ol-icon-btn-sm"
                    aria-label="New file"
                    onClick={() => openCreateModal("file")}
                  >
                    <FilePlus size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ol-icon-btn ol-icon-btn-sm"
                    aria-label="New folder"
                    onClick={() => openCreateModal("directory")}
                  >
                    <FolderPlus size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ol-icon-btn ol-icon-btn-sm"
                    aria-label="Refresh files"
                    onClick={() => void refreshProject()}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  className="ol-icon-btn ol-icon-btn-sm"
                  aria-label="Collapse sidebar"
                  onClick={() => setSidebarOpen(false)}
                >
                  <PanelLeftClose size={15} aria-hidden="true" />
                </button>
              </div>

              <div className="ol-files-section">
                {project && project.files.length > 0 ? (
                  <FileTree
                    entries={project.files}
                    selectedPath={activePath}
                    onSelect={(p) => void handleSelectFile(p)}
                    onRename={openRenameModal}
                    onDelete={(p) => void handleDeleteEntry(p)}
                  />
                ) : (
                  <p style={{ padding: "0.5rem", color: "var(--text-muted)" }}>Loading files…</p>
                )}
              </div>

              <div className="ol-outline-section" aria-label="File outline">
                <div className="ol-outline-header">
                  <span>File Outline</span>
                  <span>{outlineItems.length}</span>
                </div>
                <ul className="ol-outline-list" role="list">
                  {outlineItems.length === 0 ? (
                    <li style={{ padding: "0.4rem", color: "var(--text-muted)", fontSize: "12px" }}>
                      No headings or code chunks detected.
                    </li>
                  ) : (
                    outlineItems.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="ol-outline-btn"
                          style={{
                            paddingInlineStart:
                              item.kind === "heading" ? `${0.4 + (item.level - 1) * 0.65}rem` : "0.75rem",
                          }}
                          onClick={() => jumpToLine(item.line)}
                        >
                          {item.kind === "chunk" ? (
                            <span className="ol-chunk-tag">
                              {(item.language ?? "code").toUpperCase()}
                            </span>
                          ) : (
                            <Hash size={11} style={{ opacity: 0.55, flexShrink: 0 }} aria-hidden="true" />
                          )}
                          <span className="ol-outline-label">{item.label}</span>
                          <span className="ol-outline-line">:{item.line}</span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            </nav>

            <div
              className="split-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize file sidebar"
              onPointerDown={startSidebarResize}
            />
          </>
        ) : (
          <div className="ol-sidebar-collapsed">
            <button
              type="button"
              className="ol-icon-btn"
              aria-label="Expand sidebar"
              onClick={() => setSidebarOpen(true)}
            >
              <PanelLeftOpen size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* CENTER + RIGHT SPLIT WORKSPACE */}
        <div
          ref={splitContainerRef}
          style={{
            flex: "1 1 0",
            minInlineSize: 0,
            minBlockSize: 0,
            display: "flex",
            overflow: "hidden",
          }}
        >
          {/* CENTER EDITOR PANE */}
          {layoutMode !== "pdf" ? (
            <main
              className="ol-editor-pane"
              style={
                layoutMode === "split"
                  ? { flex: `0 0 ${editorRatio}%` }
                  : { flex: "1 1 100%" }
              }
              aria-label="Document editor"
            >
              <div className="ol-editor-toolbar">
                <div className="ol-segmented" role="group" aria-label="Editor mode">
                  <button
                    type="button"
                    className="ol-seg-btn"
                    aria-pressed={editorMode === "code"}
                    onClick={() => setEditorMode("code")}
                  >
                    <Code2 size={13} aria-hidden="true" />
                    Code Editor
                  </button>
                  <button
                    type="button"
                    className="ol-seg-btn"
                    aria-pressed={editorMode === "visual"}
                    onClick={() => setEditorMode("visual")}
                  >
                    <Eye size={13} aria-hidden="true" />
                    Visual
                  </button>
                </div>

                {editorMode === "code" ? (
                  <>
                    <span className="ol-tool-sep" aria-hidden="true" />
                    <button
                      type="button"
                      className="ol-icon-btn"
                      aria-label="Undo"
                      onClick={() => editorRef.current?.undo()}
                    >
                      <Undo2 size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="ol-icon-btn"
                      aria-label="Redo"
                      onClick={() => editorRef.current?.redo()}
                    >
                      <Redo2 size={14} aria-hidden="true" />
                    </button>

                    <span className="ol-tool-sep" aria-hidden="true" />

                    <button
                      type="button"
                      className="ol-icon-btn"
                      aria-label="Bold"
                      onClick={() => editorRef.current?.wrapSelection("**", "**", "bold text")}
                    >
                      <Bold size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="ol-icon-btn"
                      aria-label="Italic"
                      onClick={() => editorRef.current?.wrapSelection("*", "*", "italic text")}
                    >
                      <Italic size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="ol-icon-btn"
                      aria-label="Insert section heading"
                      onClick={() => editorRef.current?.insertSnippet("\n## New Section\n\n")}
                    >
                      <Hash size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="ol-icon-btn"
                      aria-label="Insert equation"
                      onClick={() =>
                        editorRef.current?.insertSnippet("\n$$\nE = mc^2\n$$\n")
                      }
                    >
                      <Sigma size={14} aria-hidden="true" />
                    </button>

                    {/* Citation Picker Dropdown */}
                    <div className="dropdown-anchor" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="ol-icon-btn"
                        aria-expanded={citeMenuOpen}
                        onClick={() => setCiteMenuOpen((o) => !o)}
                      >
                        <Quote size={14} aria-hidden="true" />
                        <span>Cite</span>
                      </button>
                      {citeMenuOpen ? (
                        <div className="ol-dropdown" role="menu">
                          <div className="ol-dropdown-heading">
                            Insert Citation ({bibEntries.length})
                          </div>
                          {bibEntries.length === 0 ? (
                            <div style={{ padding: "0.5rem", fontSize: "12px", color: "var(--text-muted)" }}>
                              No `.bib` entries found.
                            </div>
                          ) : (
                            bibEntries.map((entry) => (
                              <button
                                key={entry.key}
                                type="button"
                                className="ol-dropdown-item"
                                role="menuitem"
                                onClick={() => {
                                  editorRef.current?.insertSnippet(`[@${entry.key}]`);
                                  setCiteMenuOpen(false);
                                }}
                              >
                                <strong>@{entry.key}</strong>
                                <span className="ol-dropdown-meta">
                                  {entry.title ?? entry.author ?? entry.sourceFile}
                                  {entry.year ? ` (${entry.year})` : ""}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      ) : null}
                    </div>

                    <span className="ol-tool-sep" aria-hidden="true" />

                    <button
                      type="button"
                      className="ol-icon-btn"
                      onClick={() =>
                        editorRef.current?.insertSnippet(
                          '\n```{r}\n#| label: chunk-r\ncat("Hello from R!\\n")\n```\n'
                        )
                      }
                    >
                      <Terminal size={13} aria-hidden="true" />
                      <span>+ R</span>
                    </button>
                    <button
                      type="button"
                      className="ol-icon-btn"
                      onClick={() =>
                        editorRef.current?.insertSnippet(
                          '\n```{python}\n#| label: chunk-py\nprint("Hello from Python!")\n```\n'
                        )
                      }
                    >
                      <Terminal size={13} aria-hidden="true" />
                      <span>+ Py</span>
                    </button>

                    <button
                      type="button"
                      className="ol-icon-btn"
                      aria-label="Find and replace"
                      onClick={() => editorRef.current?.openSearch()}
                    >
                      <Search size={14} aria-hidden="true" />
                    </button>
                  </>
                ) : null}

                <div className="ol-toolbar-right">
                  {isDirty ? (
                    <span className="badge badge-warn">Unsaved</span>
                  ) : (
                    <span className="badge badge-ok">Saved</span>
                  )}
                  <button
                    type="button"
                    className="ol-icon-btn"
                    aria-label="Save current file"
                    disabled={!isDirty || saving}
                    onClick={() => void saveCurrentFile()}
                  >
                    <Save size={14} aria-hidden="true" />
                    <span>{saving ? "Saving…" : "Save"}</span>
                  </button>
                </div>
              </div>

              {editorMode === "code" ? (
                <CodeEditor
                  ref={editorRef}
                  filePath={activePath}
                  value={draftContent}
                  onChange={setDraftContent}
                  colorScheme={resolvedScheme}
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  onSave={() => void saveCurrentFile()}
                  onCompile={() => void handleCompile()}
                />
              ) : (
                <VisualPreview
                  filePath={activePath}
                  content={draftContent}
                  onJumpToCodeLine={jumpToLine}
                />
              )}
            </main>
          ) : null}

          {layoutMode === "split" ? (
            <div
              className="split-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize editor and PDF preview"
              onPointerDown={startSplitResize}
            />
          ) : null}

          {/* RIGHT PDF PREVIEW PANE */}
          {layoutMode !== "editor" ? (
            <section className="ol-pdf-pane" aria-label="Compiled PDF preview">
              <div className="ol-pdf-toolbar">
                {/* Overleaf Blue Split Recompile Button */}
                <div className="ol-recompile-group" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="ol-btn-primary ol-recompile-main"
                    disabled={rendering}
                    onClick={() => void handleCompile()}
                  >
                    <RefreshCw
                      size={14}
                      className={rendering ? "spin" : undefined}
                      aria-hidden="true"
                    />
                    <span>{rendering ? "Compiling…" : "Recompile"}</span>
                  </button>
                  <button
                    type="button"
                    className="ol-btn-primary ol-recompile-caret"
                    aria-label="Compile engine options"
                    aria-expanded={compileMenuOpen}
                    disabled={rendering}
                    onClick={() => setCompileMenuOpen((o) => !o)}
                  >
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>

                  {compileMenuOpen ? (
                    <div className="ol-dropdown" role="menu">
                      <div className="ol-dropdown-heading">Compiler Engine</div>
                      <button
                        type="button"
                        className="ol-dropdown-item ol-dropdown-item-row"
                        role="menuitem"
                        onClick={() => {
                          setFormat("pdf");
                          setCompileMenuOpen(false);
                          void handleCompile("pdf");
                        }}
                      >
                        <span>LaTeX PDF (TinyTeX)</span>
                        {format === "pdf" ? <span className="badge badge-blue">Active</span> : null}
                      </button>
                      <button
                        type="button"
                        className="ol-dropdown-item ol-dropdown-item-row"
                        role="menuitem"
                        onClick={() => {
                          setFormat("typst");
                          setCompileMenuOpen(false);
                          void handleCompile("typst");
                        }}
                      >
                        <span>Typst PDF (Fast Draft)</span>
                        {format === "typst" ? <span className="badge badge-blue">Active</span> : null}
                      </button>
                      <div className="ol-dropdown-heading">Export</div>
                      <button
                        type="button"
                        className="ol-dropdown-item"
                        role="menuitem"
                        onClick={() => {
                          setCompileMenuOpen(false);
                          void handleCompile("docx");
                        }}
                      >
                        Export Word (.docx)
                      </button>
                      <div className="ol-dropdown-heading">Behavior</div>
                      <button
                        type="button"
                        className="ol-dropdown-item ol-dropdown-item-row"
                        role="menuitem"
                        onClick={() => setAutoCompileOnSave((v) => !v)}
                      >
                        <span>Auto-compile on Save</span>
                        <span className={`badge ${autoCompileOnSave ? "badge-ok" : "badge-blue"}`}>
                          {autoCompileOnSave ? "On" : "Off"}
                        </span>
                      </button>
                    </div>
                  ) : null}
                </div>

                <span className="badge badge-blue">
                  {format === "pdf" ? "LaTeX" : "Typst"} · {renderTarget}
                </span>

                <button
                  type="button"
                  className="ol-btn-secondary"
                  aria-pressed={showLogsView}
                  onClick={() => setShowLogsView((v) => !v)}
                >
                  {lastRender && !lastRender.ok ? (
                    <AlertTriangle size={14} style={{ color: "var(--err-fg)" }} aria-hidden="true" />
                  ) : (
                    <FileText size={14} aria-hidden="true" />
                  )}
                  <span>Logs</span>
                  {lastRender && !lastRender.ok ? (
                    <span className="badge badge-err">Error</span>
                  ) : warningCount > 0 ? (
                    <span className="badge badge-warn">{warningCount}</span>
                  ) : null}
                </button>

                <div className="ol-toolbar-right">
                  {lastRender?.ok ? (
                    <span style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
                      {(lastRender.durationMs / 1000).toFixed(1)}s
                    </span>
                  ) : null}
                  {downloadPdfHref ? (
                    <a
                      className="ol-icon-btn"
                      href={downloadPdfHref}
                      download
                      aria-label="Download PDF"
                    >
                      <Download size={15} aria-hidden="true" />
                    </a>
                  ) : null}
                  {pdfUrl ? (
                    <a
                      className="ol-icon-btn"
                      href={pdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open PDF in new tab"
                    >
                      <ExternalLink size={15} aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              </div>

              <div className="ol-pdf-stage">
                {showLogsView ? (
                  <div className="ol-logs-view">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.75rem",
                      }}
                    >
                      <h2 style={{ margin: 0, fontSize: "15px" }}>Logs &amp; Output Files</h2>
                      <button
                        type="button"
                        className="ol-btn-secondary"
                        onClick={() => setShowLogsView(false)}
                      >
                        Back to PDF
                      </button>
                    </div>

                    {lastRender ? (
                      <>
                        <div className="ol-log-card">
                          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                            <span className={`badge ${lastRender.ok ? "badge-ok" : "badge-err"}`}>
                              {lastRender.ok ? "Compile Succeeded" : "Compile Failed"}
                            </span>
                            <strong>{lastRender.file}</strong>
                            <span style={{ color: "var(--text-secondary)" }}>
                              ({lastRender.format.toUpperCase()} ·{" "}
                              {(lastRender.durationMs / 1000).toFixed(2)}s)
                            </span>
                          </div>
                          <code style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
                            {lastRender.command}
                          </code>
                        </div>
                        <pre className="ol-log-pre">
                          {[lastRender.stdout, lastRender.stderr]
                            .filter(Boolean)
                            .join("\n\n") || "(No compiler output)"}
                        </pre>
                      </>
                    ) : (
                      <p style={{ color: "var(--text-secondary)" }}>
                        No compile logs yet. Click <strong>Recompile</strong> to run Quarto.
                      </p>
                    )}
                  </div>
                ) : pdfUrl ? (
                  <PdfViewer url={pdfUrl} fileName={pdfFileName ?? renderTarget} />
                ) : (
                  <div className="ol-pdf-empty">
                    <h2>No PDF Compiled Yet</h2>
                    <p>
                      Click <strong>Recompile</strong> to execute R/Python chunks via Quarto and
                      display the PDF here.
                    </p>
                    <button
                      type="button"
                      className="ol-btn-primary"
                      disabled={rendering}
                      onClick={() => void handleCompile()}
                    >
                      <Play size={14} aria-hidden="true" />
                      <span>{rendering ? "Compiling…" : `Compile ${renderTarget}`}</span>
                    </button>
                  </div>
                )}
              </div>
            </section>
          ) : null}
        </div>

        {/* OPTIONAL RIGHT UTILITY DRAWER (REVIEW / HISTORY / FREEHAND AI CHAT) */}
        {utilityTab === "chat" ? (
          <AgentChatPanel
            projectName={project?.name ?? "sample-project"}
            onClose={() => setUtilityTab(null)}
            onWorkspaceMutated={handleWorkspaceMutated}
            onRecordEvent={recordEvent}
          />
        ) : utilityTab ? (
          <aside className="ol-utility-drawer" aria-label={`${utilityTab} panel`}>
            <div className="ol-utility-header">
              <span>
                {utilityTab === "review" ? "Review & Track Changes" : "Session History"}
              </span>
              <button
                type="button"
                className="ol-icon-btn ol-icon-btn-sm"
                aria-label="Close side panel"
                onClick={() => setUtilityTab(null)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <div className="ol-utility-body">
              {utilityTab === "review" ? (
                <>
                  <p style={{ margin: 0 }}>
                    Anchored inline comments and non-destructive tracked suggestions (Accept /
                    Reject) will live right here once Yjs multiplayer is enabled.
                  </p>
                  <span className="badge badge-blue" style={{ justifySelf: "start" }}>
                    Phase 3 — Coauthor Review Layer
                  </span>
                </>
              ) : historyEvents.length === 0 ? (
                <p style={{ margin: 0 }}>
                  No saves or compiles in this session yet. Actions will appear here as you work.
                </p>
              ) : (
                historyEvents.map((ev) => (
                  <div key={ev.id} className="ol-history-item">
                    <strong>{ev.label}</strong>
                    <span>{ev.detail}</span>
                    <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                      {ev.time}
                    </span>
                  </div>
                ))
              )}
            </div>
          </aside>
        ) : null}
      </div>

      {/* ================= OVERLEAF SLIDE-OVER MENU DRAWER ================= */}
      <dialog ref={menuDialogRef} className="ol-menu-dialog" aria-labelledby="ol-menu-title">
        <div className="ol-menu-inner">
          <div className="ol-menu-header">
            <strong id="ol-menu-title" style={{ fontSize: "14px" }}>
              FirstDraft Project Menu
            </strong>
            <button
              type="button"
              className="ol-header-btn"
              aria-label="Close project menu"
              onClick={() => menuDialogRef.current?.close()}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="ol-menu-body">
            <section className="ol-menu-section">
              <h2 className="ol-menu-section-title">Download &amp; Export</h2>
              <div className="ol-menu-grid-2">
                <a className="ol-btn-secondary" href="/api/project/export-zip" download>
                  <FileArchive size={14} aria-hidden="true" />
                  <span>Source (.zip)</span>
                </a>
                {downloadPdfHref ? (
                  <a className="ol-btn-secondary" href={downloadPdfHref} download>
                    <Download size={14} aria-hidden="true" />
                    <span>PDF</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    className="ol-btn-secondary"
                    onClick={() => {
                      menuDialogRef.current?.close();
                      void handleCompile();
                    }}
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>Build PDF</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() => {
                  menuDialogRef.current?.close();
                  void handleCompile("docx");
                }}
              >
                <FileText size={14} aria-hidden="true" />
                <span>Export Word (.docx)</span>
              </button>
            </section>

            <section className="ol-menu-section">
              <h2 className="ol-menu-section-title">Sync</h2>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() => {
                  menuDialogRef.current?.close();
                  void refreshGitStatus();
                  githubDialogRef.current?.showModal();
                }}
              >
                <FolderGit2 size={14} aria-hidden="true" />
                <span>GitHub Sync &amp; Replication Repo</span>
              </button>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() => {
                  menuDialogRef.current?.close();
                  void refreshProjectsList();
                  projectsDialogRef.current?.showModal();
                }}
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>Switch / Clone Project…</span>
              </button>
            </section>

            <section className="ol-menu-section">
              <h2 className="ol-menu-section-title">Actions</h2>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() => {
                  menuDialogRef.current?.close();
                  wordCountDialogRef.current?.showModal();
                }}
              >
                <BookOpen size={14} aria-hidden="true" />
                <span>Word Count &amp; Stats</span>
              </button>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() => {
                  menuDialogRef.current?.close();
                  toolchainDialogRef.current?.showModal();
                }}
              >
                <Wrench size={14} aria-hidden="true" />
                <span>Toolchains &amp; R/Python Tests</span>
              </button>
            </section>

            <section className="ol-menu-section">
              <h2 className="ol-menu-section-title">Compiler Settings</h2>
              <div className="ol-menu-field">
                <label htmlFor="menu-compiler">PDF Engine</label>
                <select
                  id="menu-compiler"
                  className="ol-select"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as RenderFormat)}
                >
                  <option value="pdf">Quarto LaTeX PDF (TinyTeX)</option>
                  <option value="typst">Quarto Typst PDF (Fast Draft)</option>
                </select>
              </div>

              <div className="ol-menu-field">
                <label htmlFor="menu-main-doc">Main Document</label>
                <select
                  id="menu-main-doc"
                  className="ol-select"
                  value={mainDocument}
                  onChange={(e) => setMainDocument(e.target.value)}
                >
                  {qmdFiles.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            <section className="ol-menu-section">
              <h2 className="ol-menu-section-title">Appearance &amp; Editor</h2>

              <div className="ol-menu-field">
                <label htmlFor="menu-theme">Theme</label>
                <select
                  id="menu-theme"
                  className="ol-select"
                  value={preference}
                  onChange={(e) => setPreference(e.target.value as ColorSchemePreference)}
                >
                  <option value="system">System (Currently {systemScheme})</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>

              <div className="ol-menu-field">
                <label htmlFor="menu-font-size">Editor Font Size</label>
                <select
                  id="menu-font-size"
                  className="ol-select"
                  value={fontSize}
                  onChange={(e) => setFontSize(Number(e.target.value))}
                >
                  {[12, 13, 14, 15, 16, 18].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}px
                    </option>
                  ))}
                </select>
              </div>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  fontSize: "12.5px",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={wordWrap}
                  onChange={(e) => setWordWrap(e.target.checked)}
                />
                <span>Soft wrap long lines in Code Editor</span>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  fontSize: "12.5px",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={autoCompileOnSave}
                  onChange={(e) => setAutoCompileOnSave(e.target.checked)}
                />
                <span>Auto-compile PDF on Ctrl+S save</span>
              </label>
            </section>
          </div>
        </div>
      </dialog>

      {/* ================= PROJECTS & GITHUB SYNC MODALS ================= */}
      <ProjectsModal
        dialogRef={projectsDialogRef}
        projectsData={projectsData}
        onProjectActivated={handleProjectActivated}
        onRefreshProjects={refreshProjectsList}
      />

      <GitHubSyncModal
        dialogRef={githubDialogRef}
        status={gitStatus}
        onRefreshStatus={refreshGitStatus}
        onPullCompleted={loadWorkspaceForActiveProject}
        onProjectActivated={handleProjectActivated}
        onRecordEvent={recordEvent}
      />

      {/* ================= TOOLCHAINS & R/PYTHON SMOKE TEST MODAL ================= */}
      <dialog
        ref={toolchainDialogRef}
        className="ol-modal-dialog"
        aria-labelledby="toolchain-modal-title"
      >
        <div className="ol-modal-inner">
          <div className="ol-modal-header">
            <h2 id="toolchain-modal-title">Local Toolchains &amp; R/Python Diagnostics</h2>
            <div style={{ display: "flex", gap: "0.4rem" }}>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() => void refreshHealth(true)}
              >
                Re-check
              </button>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() => toolchainDialogRef.current?.close()}
              >
                Close
              </button>
            </div>
          </div>
          <div className="ol-modal-body">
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
              <p>Loading toolchain status…</p>
            )}

            <div style={{ display: "grid", gap: "0.65rem" }}>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                }}
              >
                <strong>R &amp; Python Parity Smoke Tests</strong>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button
                    type="button"
                    className="ol-btn-primary"
                    disabled={runningSmoke !== null}
                    onClick={() => void runSmoke("r")}
                  >
                    {runningSmoke === "r" ? "Running R…" : "Run R Hello World"}
                  </button>
                  <button
                    type="button"
                    className="ol-btn-secondary"
                    disabled={runningSmoke !== null}
                    onClick={() => void runSmoke("python")}
                  >
                    {runningSmoke === "python" ? "Running Python…" : "Run Python Hello World"}
                  </button>
                </div>
              </div>

              {smokeResults.r || smokeResults.python ? (
                <div className="toolchain-grid">
                  {(["r", "python"] as const).map((rt) => {
                    const res = smokeResults[rt];
                    if (!res) return null;
                    return (
                      <article key={rt} className="tool-card">
                        <div className="tool-card-top">
                          <h3 className="tool-card-name">
                            {rt === "r" ? "R Runtime" : "Python Runtime"}
                          </h3>
                          <span className={`badge ${res.ok ? "badge-ok" : "badge-err"}`}>
                            {res.ok ? `Passed · ${res.durationMs}ms` : "Failed"}
                          </span>
                        </div>
                        <pre className="ol-log-pre" style={{ maxBlockSize: "8rem" }}>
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

      {/* ================= WORD COUNT MODAL ================= */}
      <dialog
        ref={wordCountDialogRef}
        className="ol-modal-dialog ol-modal-sm"
        aria-labelledby="wordcount-title"
      >
        <div className="ol-modal-inner">
          <div className="ol-modal-header">
            <h2 id="wordcount-title">Word Count — {activePath ?? "Document"}</h2>
            <button
              type="button"
              className="ol-icon-btn ol-icon-btn-sm"
              aria-label="Close word count"
              onClick={() => wordCountDialogRef.current?.close()}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="ol-modal-body">
            <div className="stats-grid">
              <div className="stat-box">
                <div className="stat-value">{docStats.proseWords}</div>
                <div className="stat-label">Prose Words</div>
              </div>
              <div className="stat-box">
                <div className="stat-value">{docStats.headings}</div>
                <div className="stat-label">Headings</div>
              </div>
              <div className="stat-box">
                <div className="stat-value">{docStats.chunks}</div>
                <div className="stat-label">Code Chunks</div>
              </div>
              <div className="stat-box">
                <div className="stat-value">{docStats.codeLines}</div>
                <div className="stat-label">Code Lines</div>
              </div>
              <div className="stat-box">
                <div className="stat-value">{docStats.citations}</div>
                <div className="stat-label">Citations</div>
              </div>
            </div>
          </div>
        </div>
      </dialog>

      {/* ================= SHARE MODAL ================= */}
      <dialog
        ref={shareDialogRef}
        className="ol-modal-dialog ol-modal-sm"
        aria-labelledby="share-title"
      >
        <div className="ol-modal-inner">
          <div className="ol-modal-header">
            <h2 id="share-title">Share Project</h2>
            <button
              type="button"
              className="ol-icon-btn ol-icon-btn-sm"
              aria-label="Close share dialog"
              onClick={() => shareDialogRef.current?.close()}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="ol-modal-body">
            <p style={{ margin: 0, color: "var(--text-secondary)" }}>
              FirstDraft is running locally on this workstation. Real-time Yjs multiplayer rooms and
              coauthor invite links will plug directly into this Share modal in the next phase.
            </p>
            <div className="ol-menu-field">
              <label htmlFor="share-local-url">Local Workspace URL</label>
              <input
                id="share-local-url"
                className="ol-input"
                type="text"
                readOnly
                value={typeof window !== "undefined" ? window.location.href : "http://127.0.0.1:5173"}
              />
            </div>
          </div>
          <div className="ol-modal-footer">
            <button
              type="button"
              className="ol-btn-primary"
              onClick={() => shareDialogRef.current?.close()}
            >
              Done
            </button>
          </div>
        </div>
      </dialog>

      {/* ================= NEW FILE / FOLDER MODAL ================= */}
      <dialog
        ref={createDialogRef}
        className="ol-modal-dialog ol-modal-sm"
        aria-labelledby="create-entry-title"
      >
        <form className="ol-modal-inner" onSubmit={(e) => void handleCreateSubmit(e)}>
          <div className="ol-modal-header">
            <h2 id="create-entry-title">
              {createKind === "file" ? "New File" : "New Folder"}
            </h2>
            <button
              type="button"
              className="ol-icon-btn ol-icon-btn-sm"
              aria-label="Close dialog"
              onClick={() => createDialogRef.current?.close()}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="ol-modal-body">
            <div className="ol-menu-field">
              <label htmlFor="create-entry-path">Relative Path Inside Project</label>
              <input
                id="create-entry-path"
                className="ol-input"
                type="text"
                required
                value={createPath}
                onChange={(e) => setCreatePath(e.target.value)}
                placeholder={createKind === "file" ? "R/helpers.R" : "figures"}
              />
            </div>
          </div>
          <div className="ol-modal-footer">
            <button
              type="button"
              className="ol-btn-secondary"
              onClick={() => createDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="ol-btn-primary">
              Create
            </button>
          </div>
        </form>
      </dialog>

      {/* ================= RENAME MODAL ================= */}
      <dialog
        ref={renameDialogRef}
        className="ol-modal-dialog ol-modal-sm"
        aria-labelledby="rename-entry-title"
      >
        <form className="ol-modal-inner" onSubmit={(e) => void handleRenameSubmit(e)}>
          <div className="ol-modal-header">
            <h2 id="rename-entry-title">Rename File</h2>
            <button
              type="button"
              className="ol-icon-btn ol-icon-btn-sm"
              aria-label="Close dialog"
              onClick={() => renameDialogRef.current?.close()}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="ol-modal-body">
            <div className="ol-menu-field">
              <label htmlFor="rename-entry-input">New Path</label>
              <input
                id="rename-entry-input"
                className="ol-input"
                type="text"
                required
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
              />
            </div>
          </div>
          <div className="ol-modal-footer">
            <button
              type="button"
              className="ol-btn-secondary"
              onClick={() => renameDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="ol-btn-primary">
              Rename
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
