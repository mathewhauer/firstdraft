import { useEffect, useState } from "react";
import {
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import type { GitHubRepoSummary, ProjectsListResponse } from "@firstdraft/shared";

interface ProjectsModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  projectsData: ProjectsListResponse | null;
  onProjectActivated: (updated: ProjectsListResponse, actionLabel: string) => Promise<void>;
  onRefreshProjects: () => Promise<void>;
}

type ModalTab = "list" | "new" | "clone" | "open";

export function ProjectsModal({
  dialogRef,
  projectsData,
  onProjectActivated,
  onRefreshProjects,
}: ProjectsModalProps) {
  const [tab, setTab] = useState<ModalTab>("list");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New project form
  const [newName, setNewName] = useState("");
  const [template, setTemplate] = useState<"copy-sample" | "blank">("copy-sample");

  // Clone form
  const [repoUrl, setRepoUrl] = useState("");
  const [cloneFolderName, setCloneFolderName] = useState("");
  const [ghRepos, setGhRepos] = useState<GitHubRepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);

  // Open local folder form
  const [folderPath, setFolderPath] = useState("");

  useEffect(() => {
    if (tab === "clone" && ghRepos.length === 0 && !loadingRepos) {
      setLoadingRepos(true);
      fetch("/api/git/repos")
        .then((r) => (r.ok ? r.json() : { repos: [] }))
        .then((data: { repos?: GitHubRepoSummary[] }) => {
          setGhRepos(data.repos ?? []);
        })
        .catch(() => {})
        .finally(() => setLoadingRepos(false));
    }
  }, [ghRepos.length, loadingRepos, tab]);

  const close = () => {
    setError(null);
    dialogRef.current?.close();
  };

  const handleSwitch = async (id: string, name: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/projects/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = (await res.json()) as ProjectsListResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to switch project");
      await onProjectActivated(data, `Switched to ${name}`);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch project");
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/projects/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), template }),
      });
      const data = (await res.json()) as ProjectsListResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to create project");
      await onProjectActivated(data, `Created project ${newName.trim()}`);
      setNewName("");
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setBusy(false);
    }
  };

  const handleClone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrl.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/projects/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repoUrl: repoUrl.trim(),
          folderName: cloneFolderName.trim() || undefined,
        }),
      });
      const data = (await res.json()) as ProjectsListResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Git clone failed");
      await onProjectActivated(data, `Cloned ${repoUrl.trim()}`);
      setRepoUrl("");
      setCloneFolderName("");
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clone repository");
    } finally {
      setBusy(false);
    }
  };

  const handleOpenFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderPath.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/projects/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: folderPath.trim() }),
      });
      const data = (await res.json()) as ProjectsListResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not open folder");
      await onProjectActivated(data, `Opened ${folderPath.trim()}`);
      setFolderPath("");
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open folder");
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialogRef} className="ol-modal-dialog" aria-labelledby="projects-modal-title">
      <div className="ol-modal-inner">
        <div className="ol-modal-header">
          <h2 id="projects-modal-title">FirstDraft Projects</h2>
          <div style={{ display: "flex", gap: "0.4rem" }}>
            <button
              type="button"
              className="ol-btn-secondary"
              disabled={busy}
              onClick={() => void onRefreshProjects()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="ol-icon-btn ol-icon-btn-sm"
              aria-label="Close projects dialog"
              onClick={close}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="ol-modal-body">
          <div className="ol-segmented" role="tablist" aria-label="Project actions">
            <button
              type="button"
              role="tab"
              className="ol-seg-btn"
              aria-selected={tab === "list"}
              aria-pressed={tab === "list"}
              onClick={() => {
                setTab("list");
                setError(null);
              }}
            >
              <FolderOpen size={13} aria-hidden="true" />
              My Projects
            </button>
            <button
              type="button"
              role="tab"
              className="ol-seg-btn"
              aria-selected={tab === "new"}
              aria-pressed={tab === "new"}
              onClick={() => {
                setTab("new");
                setError(null);
              }}
            >
              <Plus size={13} aria-hidden="true" />
              New Project
            </button>
            <button
              type="button"
              role="tab"
              className="ol-seg-btn"
              aria-selected={tab === "clone"}
              aria-pressed={tab === "clone"}
              onClick={() => {
                setTab("clone");
                setError(null);
              }}
            >
              <FolderGit2 size={13} aria-hidden="true" />
              Clone from GitHub
            </button>
            <button
              type="button"
              role="tab"
              className="ol-seg-btn"
              aria-selected={tab === "open"}
              aria-pressed={tab === "open"}
              onClick={() => {
                setTab("open");
                setError(null);
              }}
            >
              <FolderPlus size={13} aria-hidden="true" />
              Open Local Folder
            </button>
          </div>

          {error ? (
            <div role="alert" className="error-toast" style={{ borderRadius: "6px" }}>
              <span>{error}</span>
            </div>
          ) : null}

          {tab === "list" ? (
            <div style={{ display: "grid", gap: "0.6rem" }}>
              {projectsData?.projectsRoot ? (
                <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                  Default standalone projects folder: <code>{projectsData.projectsRoot}</code>
                </p>
              ) : null}
              <div className="project-card-list">
                {(projectsData?.projects ?? []).map((proj) => {
                  const isActive = proj.id === projectsData?.activeProjectId;
                  return (
                    <div
                      key={proj.id}
                      className={`project-card ${isActive ? "project-card-active" : ""}`}
                    >
                      <div style={{ display: "grid", gap: "3px", minInlineSize: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                          <strong style={{ fontSize: "13px" }}>{proj.name}</strong>
                          {isActive ? <span className="badge badge-blue">Active</span> : null}
                          {proj.isSample ? <span className="badge badge-warn">Template</span> : null}
                          {proj.hasGit ? (
                            <span className="badge badge-ok">
                              <GitBranch size={10} aria-hidden="true" />
                              {proj.remoteUrl ? "GitHub Linked" : "Git Repo"}
                            </span>
                          ) : null}
                        </div>
                        <span className="tool-card-meta">{proj.path}</span>
                      </div>
                      <button
                        type="button"
                        className={isActive ? "ol-btn-secondary" : "ol-btn-primary"}
                        disabled={busy || isActive}
                        onClick={() => void handleSwitch(proj.id, proj.name)}
                      >
                        {isActive ? "Open" : "Switch"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {tab === "new" ? (
            <form onSubmit={(e) => void handleCreate(e)} style={{ display: "grid", gap: "0.85rem" }}>
              <div className="ol-menu-field">
                <label htmlFor="new-project-name">Project Name</label>
                <input
                  id="new-project-name"
                  className="ol-input"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="carbon-emissions-2026"
                />
              </div>

              <div className="ol-menu-field">
                <label htmlFor="new-project-template">Starter Template</label>
                <select
                  id="new-project-template"
                  className="ol-select"
                  value={template}
                  onChange={(e) => setTemplate(e.target.value as "copy-sample" | "blank")}
                >
                  <option value="copy-sample">
                    Full R + Python Starter (MainText.qmd + R/analyze.R + HelloR/HelloPython + bib)
                  </option>
                  <option value="blank">Minimal Blank Quarto Manuscript</option>
                </select>
              </div>

              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                Creates a standalone folder in <code>{projectsData?.projectsRoot}</code> with its
                own clean academic <code>.gitignore</code> ready to link and push to GitHub.
              </p>

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" className="ol-btn-primary" disabled={busy}>
                  {busy ? "Creating…" : "Create Standalone Project"}
                </button>
              </div>
            </form>
          ) : null}

          {tab === "clone" ? (
            <div style={{ display: "grid", gap: "0.9rem" }}>
              <form
                onSubmit={(e) => void handleClone(e)}
                style={{ display: "grid", gap: "0.75rem" }}
              >
                <div className="ol-menu-field">
                  <label htmlFor="clone-repo-url">GitHub URL or owner/repo</label>
                  <input
                    id="clone-repo-url"
                    className="ol-input"
                    type="text"
                    required
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="mathewhauer/my-replication-paper or https://github.com/..."
                  />
                </div>
                <div className="ol-menu-field">
                  <label htmlFor="clone-folder-name">Local Folder Name (optional)</label>
                  <input
                    id="clone-folder-name"
                    className="ol-input"
                    type="text"
                    value={cloneFolderName}
                    onChange={(e) => setCloneFolderName(e.target.value)}
                    placeholder="Defaults to repository name"
                  />
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button type="submit" className="ol-btn-primary" disabled={busy}>
                    {busy ? "Cloning…" : "Clone & Open Project"}
                  </button>
                </div>
              </form>

              <div style={{ display: "grid", gap: "0.45rem" }}>
                <strong style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Your GitHub Repositories {loadingRepos ? "(Loading…)" : `(${ghRepos.length})`}
                </strong>
                {ghRepos.length > 0 ? (
                  <div className="gh-repo-picker">
                    {ghRepos.map((repo) => (
                      <button
                        key={repo.nameWithOwner}
                        type="button"
                        className="ol-dropdown-item ol-dropdown-item-row"
                        onClick={() => setRepoUrl(repo.nameWithOwner)}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", minInlineSize: 0 }}>
                          {repo.isPrivate ? (
                            <Lock size={12} aria-hidden="true" />
                          ) : (
                            <Globe size={12} aria-hidden="true" />
                          )}
                          <span style={{ fontWeight: 600 }}>{repo.nameWithOwner}</span>
                        </div>
                        <span className="badge badge-blue">Select</span>
                      </button>
                    ))}
                  </div>
                ) : !loadingRepos ? (
                  <p style={{ margin: 0, fontSize: "12px", color: "var(--text-muted)" }}>
                    Paste any GitHub repository URL above to clone it locally.
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {tab === "open" ? (
            <form
              onSubmit={(e) => void handleOpenFolder(e)}
              style={{ display: "grid", gap: "0.85rem" }}
            >
              <div className="ol-menu-field">
                <label htmlFor="open-folder-path">Existing Local Project Folder Path</label>
                <input
                  id="open-folder-path"
                  className="ol-input"
                  type="text"
                  required
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="C:\Users\matth\OneDrive\Documents\projects\Global-Carbon-Emissions"
                />
              </div>
              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                Opens any existing folder on disk in place without copying files. If it already has
                a <code>.git</code> folder, FirstDraft will detect its GitHub remote automatically.
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" className="ol-btn-primary" disabled={busy}>
                  {busy ? "Opening…" : "Open Folder in FirstDraft"}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
