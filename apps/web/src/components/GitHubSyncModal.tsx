import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ExternalLink,
  GitBranch,
  Globe,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import type {
  GitActionResult,
  GitStatusResponse,
  ProjectsListResponse,
} from "@firstdraft/shared";

interface GitHubSyncModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  status: GitStatusResponse | null;
  onRefreshStatus: () => Promise<void>;
  onPullCompleted: () => Promise<void>;
  onProjectActivated: (updated: ProjectsListResponse, label: string) => Promise<void>;
  onRecordEvent: (label: string, detail: string) => void;
}

export function GitHubSyncModal({
  dialogRef,
  status,
  onRefreshStatus,
  onPullCompleted,
  onProjectActivated,
  onRecordEvent,
}: GitHubSyncModalProps) {
  const [setupMode, setSetupMode] = useState<"create" | "link">("create");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string; log?: string } | null>(
    null
  );

  // Standalone fork form (when viewing built-in sample-project)
  const [forkName, setForkName] = useState("my-first-manuscript");

  // Create new GitHub repo form
  const [repoName, setRepoName] = useState("");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [description, setDescription] = useState("Reproducible manuscript and replication code");
  const [includePdf, setIncludePdf] = useState(false);

  // Link existing remote form
  const [remoteUrl, setRemoteUrl] = useState("");

  // Push commit message
  const [commitMessage, setCommitMessage] = useState("");

  useEffect(() => {
    if (status) {
      setRepoName((prev) => prev || status.projectName);
      setIncludePdf(status.includePdfInGit);
    }
  }, [status]);

  const close = () => {
    setFeedback(null);
    dialogRef.current?.close();
  };

  const handleForkSample = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forkName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/projects/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: forkName.trim(), template: "copy-sample" }),
      });
      const data = (await res.json()) as ProjectsListResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not create standalone copy");
      await onProjectActivated(data, `Created standalone project ${forkName.trim()}`);
      setRepoName(forkName.trim());
      setFeedback({
        ok: true,
        text: `Switched to standalone project "${forkName.trim()}". You can now create and push its GitHub replication repo below.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to create standalone copy",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGitHubRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/git/create-repo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repoName: repoName.trim(),
          visibility,
          description: description.trim(),
          includePdf,
        }),
      });
      const data = (await res.json()) as GitActionResult;
      await onRefreshStatus();
      setFeedback({
        ok: data.ok,
        text: data.message,
        log: [data.stdout, data.stderr].filter(Boolean).join("\n"),
      });
      if (data.ok) {
        onRecordEvent("Linked GitHub Repo", `${repoName.trim()} (${visibility})`);
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to create GitHub repo",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLinkRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remoteUrl.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/git/link-remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remoteUrl: remoteUrl.trim(), includePdf }),
      });
      const data = (await res.json()) as GitActionResult;
      await onRefreshStatus();
      setFeedback({
        ok: data.ok,
        text: data.message,
        log: [data.stdout, data.stderr].filter(Boolean).join("\n"),
      });
      if (data.ok) {
        onRecordEvent("Linked Remote", remoteUrl.trim());
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to link remote",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleIncludePdf = async (checked: boolean) => {
    setIncludePdf(checked);
    setBusy(true);
    try {
      const res = await fetch("/api/git/gitignore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includePdf: checked }),
      });
      const data = (await res.json()) as GitActionResult;
      await onRefreshStatus();
      setFeedback({ ok: data.ok, text: data.message });
    } finally {
      setBusy(false);
    }
  };

  const handlePush = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/git/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: commitMessage.trim() || "Update reproducible manuscript and scripts",
          includePdf,
        }),
      });
      const data = (await res.json()) as GitActionResult;
      await onRefreshStatus();
      setFeedback({
        ok: data.ok,
        text: data.message,
        log: [data.stdout, data.stderr].filter(Boolean).join("\n"),
      });
      if (data.ok) {
        setCommitMessage("");
        onRecordEvent("Pushed to GitHub", data.status?.remoteUrl ?? status?.projectName ?? "origin");
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Push failed",
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePull = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/git/pull", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json()) as GitActionResult;
      await onRefreshStatus();
      setFeedback({
        ok: data.ok,
        text: data.message,
        log: [data.stdout, data.stderr].filter(Boolean).join("\n"),
      });
      if (data.ok) {
        await onPullCompleted();
        onRecordEvent("Pulled from GitHub", status?.projectName ?? "project");
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Pull failed",
      });
    } finally {
      setBusy(false);
    }
  };

  const browseUrl = status?.remoteUrl
    ? status.remoteUrl
        .replace(/^git@github\.com:/i, "https://github.com/")
        .replace(/\.git$/i, "")
    : null;

  return (
    <dialog ref={dialogRef} className="ol-modal-dialog" aria-labelledby="github-sync-title">
      <div className="ol-modal-inner">
        <div className="ol-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <GitBranch size={16} aria-hidden="true" />
            <h2 id="github-sync-title">
              GitHub Sync — {status?.projectName ?? "Active Project"}
            </h2>
          </div>
          <div style={{ display: "flex", gap: "0.4rem" }}>
            <button
              type="button"
              className="ol-btn-secondary"
              disabled={busy}
              onClick={() => void onRefreshStatus()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="ol-icon-btn ol-icon-btn-sm"
              aria-label="Close GitHub Sync dialog"
              onClick={close}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="ol-modal-body">
          {/* Account Bar */}
          {status ? (
            <div className="ol-log-card">
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                  <span className={`badge ${status.gitAvailable ? "badge-ok" : "badge-err"}`}>
                    Git {status.gitAvailable ? "Ready" : "Missing"}
                  </span>
                  <span className={`badge ${status.ghUser ? "badge-ok" : "badge-warn"}`}>
                    {status.ghUser ? `GitHub CLI: ${status.ghUser}` : "GitHub CLI not logged in"}
                  </span>
                </div>
                <span className="tool-card-meta">{status.projectDir}</span>
              </div>
            </div>
          ) : (
            <p>Checking Git status…</p>
          )}

          {feedback ? (
            <div
              role="status"
              className="ol-log-card"
              style={{
                borderColor: feedback.ok ? "var(--ok-fg)" : "var(--err-fg)",
                background: feedback.ok ? "var(--ok-bg)" : "var(--err-bg)",
                color: feedback.ok ? "var(--ok-fg)" : "var(--err-fg)",
              }}
            >
              <strong>{feedback.text}</strong>
              {feedback.log ? (
                <pre className="ol-log-pre" style={{ maxBlockSize: "7rem" }}>
                  {feedback.log}
                </pre>
              ) : null}
            </div>
          ) : null}

          {/* Guard when inside built-in sample-project */}
          {status?.nestedInsideParentRepo ? (
            <form
              onSubmit={(e) => void handleForkSample(e)}
              className="ol-log-card"
              style={{ gap: "0.75rem" }}
            >
              <p style={{ margin: 0, fontSize: "13px" }}>
                <strong>Built-in Sample Template:</strong> <code>sample-project/</code> lives inside
                the FirstDraft app repository, so GitHub Sync is disabled here to prevent pushing to the
                FirstDraft app repo.
              </p>
              <p style={{ margin: 0, fontSize: "12.5px", color: "var(--text-secondary)" }}>
                Create a standalone copy below to give this manuscript its own independent GitHub
                replication repository:
              </p>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <input
                  className="ol-input"
                  style={{ flex: "1 1 200px" }}
                  type="text"
                  required
                  value={forkName}
                  onChange={(e) => setForkName(e.target.value)}
                  placeholder="my-replication-paper"
                />
                <button type="submit" className="ol-btn-primary" disabled={busy}>
                  <Plus size={14} aria-hidden="true" />
                  <span>{busy ? "Creating…" : "Create Standalone Copy"}</span>
                </button>
              </div>
            </form>
          ) : null}

          {/* Standalone project NOT yet linked to a remote */}
          {status && !status.nestedInsideParentRepo && !status.remoteUrl ? (
            <div style={{ display: "grid", gap: "0.85rem" }}>
              <div className="ol-segmented" role="tablist" aria-label="Link project to GitHub">
                <button
                  type="button"
                  role="tab"
                  className="ol-seg-btn"
                  aria-selected={setupMode === "create"}
                  aria-pressed={setupMode === "create"}
                  onClick={() => setSetupMode("create")}
                >
                  <Plus size={13} aria-hidden="true" />
                  Create New GitHub Repo
                </button>
                <button
                  type="button"
                  role="tab"
                  className="ol-seg-btn"
                  aria-selected={setupMode === "link"}
                  aria-pressed={setupMode === "link"}
                  onClick={() => setSetupMode("link")}
                >
                  <Link2 size={13} aria-hidden="true" />
                  Link Existing Repo URL
                </button>
              </div>

              {setupMode === "create" ? (
                <form
                  onSubmit={(e) => void handleCreateGitHubRepo(e)}
                  style={{ display: "grid", gap: "0.75rem" }}
                >
                  <div className="ol-menu-grid-2">
                    <div className="ol-menu-field">
                      <label htmlFor="gh-repo-name">GitHub Repository Name</label>
                      <input
                        id="gh-repo-name"
                        className="ol-input"
                        type="text"
                        required
                        value={repoName}
                        onChange={(e) => setRepoName(e.target.value)}
                      />
                    </div>
                    <div className="ol-menu-field">
                      <label htmlFor="gh-repo-vis">Visibility</label>
                      <select
                        id="gh-repo-vis"
                        className="ol-select"
                        value={visibility}
                        onChange={(e) => setVisibility(e.target.value as "private" | "public")}
                      >
                        <option value="private">Private</option>
                        <option value="public">Public (Replication Archive)</option>
                      </select>
                    </div>
                  </div>

                  <div className="ol-menu-field">
                    <label htmlFor="gh-repo-desc">Description</label>
                    <input
                      id="gh-repo-desc"
                      className="ol-input"
                      type="text"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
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
                      checked={includePdf}
                      onChange={(e) => setIncludePdf(e.target.checked)}
                    />
                    <span>Include compiled PDFs (<code>*.pdf</code>) in this replication repo</span>
                  </label>

                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="submit"
                      className="ol-btn-primary"
                      disabled={busy || !status.ghUser}
                    >
                      {visibility === "private" ? (
                        <Lock size={13} aria-hidden="true" />
                      ) : (
                        <Globe size={13} aria-hidden="true" />
                      )}
                      <span>
                        {busy ? "Creating & Pushing…" : "Create & Push Replication Repo"}
                      </span>
                    </button>
                  </div>
                </form>
              ) : (
                <form
                  onSubmit={(e) => void handleLinkRemote(e)}
                  style={{ display: "grid", gap: "0.75rem" }}
                >
                  <div className="ol-menu-field">
                    <label htmlFor="gh-link-url">Existing GitHub Repo URL or owner/repo</label>
                    <input
                      id="gh-link-url"
                      className="ol-input"
                      type="text"
                      required
                      value={remoteUrl}
                      onChange={(e) => setRemoteUrl(e.target.value)}
                      placeholder="https://github.com/mathewhauer/my-paper.git"
                    />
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
                      checked={includePdf}
                      onChange={(e) => setIncludePdf(e.target.checked)}
                    />
                    <span>Include compiled PDFs (<code>*.pdf</code>) in this replication repo</span>
                  </label>
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button type="submit" className="ol-btn-primary" disabled={busy}>
                      <Link2 size={14} aria-hidden="true" />
                      <span>{busy ? "Linking…" : "Link GitHub Remote"}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : null}

          {/* Linked standalone repo: Push / Pull / Changed Files */}
          {status && !status.nestedInsideParentRepo && status.remoteUrl ? (
            <div style={{ display: "grid", gap: "0.9rem" }}>
              <div className="ol-log-card">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <span className="badge badge-blue">
                      <GitBranch size={11} aria-hidden="true" />
                      {status.branch ?? "main"}
                    </span>
                    {status.ahead > 0 ? (
                      <span className="badge badge-warn">{status.ahead} ahead</span>
                    ) : null}
                    {status.behind > 0 ? (
                      <span className="badge badge-warn">{status.behind} behind</span>
                    ) : null}
                    {status.ahead === 0 && status.behind === 0 && status.changedFiles.length === 0 ? (
                      <span className="badge badge-ok">Up to date</span>
                    ) : null}
                  </div>
                  {browseUrl ? (
                    <a
                      href={browseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="ol-btn-secondary"
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                      <span>Open on GitHub</span>
                    </a>
                  ) : null}
                </div>
                <span className="tool-card-meta">{status.remoteUrl}</span>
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
                  checked={includePdf}
                  disabled={busy}
                  onChange={(e) => void handleToggleIncludePdf(e.target.checked)}
                />
                <span>Include compiled PDFs (<code>*.pdf</code>) when pushing replication repo</span>
              </label>

              <div style={{ display: "grid", gap: "0.35rem" }}>
                <strong style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Changed Files ({status.changedFiles.length})
                </strong>
                {status.changedFiles.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "12.5px", color: "var(--text-muted)" }}>
                    Working tree clean — no uncommitted changes.
                  </p>
                ) : (
                  <ul className="git-changes-list" role="list">
                    {status.changedFiles.map((f) => (
                      <li key={`${f.status}-${f.path}`} className="git-change-row">
                        <span className="ol-chunk-tag">{f.status}</span>
                        <code>{f.path}</code>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <form onSubmit={(e) => void handlePush(e)} style={{ display: "grid", gap: "0.65rem" }}>
                <div className="ol-menu-field">
                  <label htmlFor="git-commit-msg">Commit Message</label>
                  <input
                    id="git-commit-msg"
                    className="ol-input"
                    type="text"
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    placeholder="Update analysis scripts and manuscript results"
                  />
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="ol-btn-secondary"
                    disabled={busy}
                    onClick={() => void handlePull()}
                  >
                    <ArrowDownToLine size={14} aria-hidden="true" />
                    <span>Pull from GitHub</span>
                  </button>
                  <button
                    type="submit"
                    className="ol-btn-primary"
                    disabled={busy || (status.changedFiles.length === 0 && status.ahead === 0)}
                  >
                    <ArrowUpFromLine size={14} aria-hidden="true" />
                    <span>{busy ? "Syncing…" : "Commit & Push to GitHub"}</span>
                  </button>
                </div>
              </form>
            </div>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
