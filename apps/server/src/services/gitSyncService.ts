import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  CreateGitHubRepoRequest,
  GitActionResult,
  GitChangedFile,
  GitHubRepoSummary,
  GitPushRequest,
  GitStatusResponse,
  LinkRemoteRequest,
} from "@firstdraft/shared";
import { REPO_ROOT } from "../config.js";

const execFileAsync = promisify(execFile);

const GITIGNORE_START = "# >>> FirstDraft Replication Defaults >>>";
const GITIGNORE_END = "# <<< FirstDraft Replication Defaults <<<";

interface CmdOutcome {
  ok: boolean;
  stdout: string;
  stderr: string;
}

async function execTool(
  bin: string,
  args: string[],
  cwd?: string,
  timeoutMs = 30_000
): Promise<CmdOutcome> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (err.stdout ?? "").trim(),
      stderr: (err.stderr ?? err.message ?? "Command failed").trim(),
    };
  }
}

export function isInsideFirstDraftAppRepo(dirPath: string): boolean {
  const resolved = path.resolve(dirPath);
  const rel = path.relative(REPO_ROOT, resolved);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function buildAcademicGitignoreBlock(includePdf: boolean): string {
  const lines = [
    GITIGNORE_START,
    ".firstdraft/",
    ".quarto/",
    "*_files/",
    "*_cache/",
    ".Rhistory",
    ".RData",
    ".Rproj.user/",
    "*.aux",
    "*.log",
    "*.out",
    "*.toc",
    "*.fls",
    "*.fdb_latexmk",
    "*.synctex.gz",
    "__pycache__/",
    "*.pyc",
    ".venv/",
    ".DS_Store",
    "Thumbs.db",
  ];
  if (!includePdf) {
    lines.push("*.pdf");
  }
  lines.push(GITIGNORE_END);
  return lines.join("\n");
}

export function detectIncludePdfFromGitignore(projectDir: string): boolean {
  const giPath = path.join(projectDir, ".gitignore");
  if (!fs.existsSync(giPath)) {
    return false;
  }
  try {
    const content = fs.readFileSync(giPath, "utf8");
    const lines = content.split(/\r?\n/).map((l) => l.trim());
    return !lines.includes("*.pdf");
  } catch {
    return false;
  }
}

export async function updateAcademicGitignore(
  projectDir: string,
  includePdf: boolean
): Promise<void> {
  const giPath = path.join(projectDir, ".gitignore");
  const block = buildAcademicGitignoreBlock(includePdf);

  let existing = "";
  if (fs.existsSync(giPath)) {
    existing = await fsp.readFile(giPath, "utf8");
  }

  const startIdx = existing.indexOf(GITIGNORE_START);
  const endIdx = existing.indexOf(GITIGNORE_END);

  let updated: string;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existing.slice(0, startIdx).trimEnd();
    const after = existing.slice(endIdx + GITIGNORE_END.length).trimStart();
    updated = [before, block, after].filter(Boolean).join("\n\n") + "\n";
  } else {
    const trimmed = existing.trim();
    updated = trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  }

  await fsp.writeFile(giPath, updated, "utf8");
}

export function parseGitPorcelainStatus(output: string): {
  branch: string | null;
  ahead: number;
  behind: number;
  changedFiles: GitChangedFile[];
} {
  const lines = output.split(/\r?\n/).filter(Boolean);
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  const changedFiles: GitChangedFile[] = [];

  for (const line of lines) {
    if (line.startsWith("## ")) {
      const header = line.slice(3).trim();
      const noCommitsMatch = header.match(/^No commits yet on (.+)$/);
      if (noCommitsMatch?.[1]) {
        branch = noCommitsMatch[1].trim();
        continue;
      }
      const branchPart = header.split("...")[0]?.split(" ")[0]?.trim();
      branch = branchPart || null;

      const aheadMatch = header.match(/ahead (\d+)/);
      const behindMatch = header.match(/behind (\d+)/);
      if (aheadMatch?.[1]) ahead = Number.parseInt(aheadMatch[1], 10);
      if (behindMatch?.[1]) behind = Number.parseInt(behindMatch[1], 10);
      continue;
    }

    if (line.length >= 4) {
      const status = line.slice(0, 2).trim() || "M";
      const filePath = line.slice(3).trim();
      changedFiles.push({ status, path: filePath });
    }
  }

  return { branch, ahead, behind, changedFiles };
}

export function sanitizeRepoName(input: string): string {
  return input
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export class GitSyncService {
  private cachedGhUser: { checkedAt: number; available: boolean; user: string | null } | null =
    null;

  private async checkGitAvailable(): Promise<boolean> {
    const res = await execTool("git", ["--version"]);
    return res.ok;
  }

  private async checkGhAuth(force = false): Promise<{ available: boolean; user: string | null }> {
    const now = Date.now();
    if (!force && this.cachedGhUser && now - this.cachedGhUser.checkedAt < 60_000) {
      return { available: this.cachedGhUser.available, user: this.cachedGhUser.user };
    }
    const ver = await execTool("gh", ["--version"]);
    if (!ver.ok) {
      this.cachedGhUser = { checkedAt: now, available: false, user: null };
      return { available: false, user: null };
    }
    const auth = await execTool("gh", ["auth", "status"]);
    const combined = `${auth.stdout}\n${auth.stderr}`;
    const match = combined.match(/account\s+([^\s(]+)/i);
    const user = auth.ok ? (match?.[1] ?? "authenticated") : null;
    this.cachedGhUser = { checkedAt: now, available: true, user };
    return { available: true, user };
  }

  public async getRemoteUrlQuick(projectDir: string): Promise<string | null> {
    if (!fs.existsSync(path.join(projectDir, ".git"))) {
      return null;
    }
    const res = await execTool("git", ["remote", "get-url", "origin"], projectDir, 5_000);
    return res.ok && res.stdout ? res.stdout : null;
  }

  public async getStatus(projectDir: string): Promise<GitStatusResponse> {
    const resolvedDir = path.resolve(projectDir);
    const [gitAvailable, ghInfo] = await Promise.all([
      this.checkGitAvailable(),
      this.checkGhAuth(false),
    ]);

    const nestedInsideParentRepo = isInsideFirstDraftAppRepo(resolvedDir);
    const isStandaloneRepo = !nestedInsideParentRepo && fs.existsSync(path.join(resolvedDir, ".git"));
    const includePdfInGit = detectIncludePdfFromGitignore(resolvedDir);

    if (nestedInsideParentRepo) {
      return {
        projectDir: resolvedDir,
        projectName: path.basename(resolvedDir),
        gitAvailable,
        ghAvailable: ghInfo.available,
        ghUser: ghInfo.user,
        isStandaloneRepo: false,
        nestedInsideParentRepo: true,
        branch: null,
        remoteName: null,
        remoteUrl: null,
        ahead: 0,
        behind: 0,
        changedFiles: [],
        includePdfInGit,
        notes:
          "This built-in sample folder lives inside the FirstDraft app repository. Create a standalone copy to link and push its own GitHub replication repository.",
      };
    }

    if (!gitAvailable || !isStandaloneRepo) {
      return {
        projectDir: resolvedDir,
        projectName: path.basename(resolvedDir),
        gitAvailable,
        ghAvailable: ghInfo.available,
        ghUser: ghInfo.user,
        isStandaloneRepo: false,
        nestedInsideParentRepo: false,
        branch: null,
        remoteName: null,
        remoteUrl: null,
        ahead: 0,
        behind: 0,
        changedFiles: [],
        includePdfInGit,
      };
    }

    const [statusOut, remoteOut] = await Promise.all([
      execTool("git", ["status", "--porcelain=v1", "-b"], resolvedDir),
      execTool("git", ["remote", "get-url", "origin"], resolvedDir),
    ]);

    const parsed = parseGitPorcelainStatus(statusOut.stdout);

    return {
      projectDir: resolvedDir,
      projectName: path.basename(resolvedDir),
      gitAvailable,
      ghAvailable: ghInfo.available,
      ghUser: ghInfo.user,
      isStandaloneRepo: true,
      nestedInsideParentRepo: false,
      branch: parsed.branch,
      remoteName: remoteOut.ok && remoteOut.stdout ? "origin" : null,
      remoteUrl: remoteOut.ok && remoteOut.stdout ? remoteOut.stdout : null,
      ahead: parsed.ahead,
      behind: parsed.behind,
      changedFiles: parsed.changedFiles,
      includePdfInGit,
    };
  }

  public async setIncludePdf(projectDir: string, includePdf: boolean): Promise<GitActionResult> {
    if (isInsideFirstDraftAppRepo(projectDir)) {
      return {
        ok: false,
        message: "Cannot modify .gitignore inside the built-in sample project.",
        stdout: "",
        stderr: "",
      };
    }
    await updateAcademicGitignore(projectDir, includePdf);
    const status = await this.getStatus(projectDir);
    return {
      ok: true,
      message: includePdf
        ? "Compiled PDFs will be included in Git commits."
        : "Compiled PDFs will be ignored in Git commits.",
      stdout: "",
      stderr: "",
      status,
    };
  }

  public async createAndLinkGitHubRepo(
    projectDir: string,
    req: CreateGitHubRepoRequest
  ): Promise<GitActionResult> {
    const resolvedDir = path.resolve(projectDir);
    if (isInsideFirstDraftAppRepo(resolvedDir)) {
      return {
        ok: false,
        message: "Create a standalone project first before linking to GitHub.",
        stdout: "",
        stderr: "",
      };
    }

    const repoName = sanitizeRepoName(req.repoName);
    if (!repoName) {
      return { ok: false, message: "Repository name is required.", stdout: "", stderr: "" };
    }

    const includePdf = Boolean(req.includePdf);
    await updateAcademicGitignore(resolvedDir, includePdf);

    if (!fs.existsSync(path.join(resolvedDir, ".git"))) {
      const initRes = await execTool("git", ["init", "-b", "main"], resolvedDir);
      if (!initRes.ok) {
        return {
          ok: false,
          message: "Failed to initialize Git repository.",
          stdout: initRes.stdout,
          stderr: initRes.stderr,
        };
      }
    }

    const hasHead = await execTool("git", ["rev-parse", "--verify", "HEAD"], resolvedDir);
    if (!hasHead.ok) {
      await execTool("git", ["add", "-A"], resolvedDir);
      const commitRes = await execTool(
        "git",
        ["commit", "-m", "Initial reproducible manuscript commit"],
        resolvedDir
      );
      if (!commitRes.ok) {
        return {
          ok: false,
          message: "Failed to create initial commit.",
          stdout: commitRes.stdout,
          stderr: commitRes.stderr,
        };
      }
    }

    const ghArgs = [
      "repo",
      "create",
      repoName,
      req.visibility === "public" ? "--public" : "--private",
      "--source=.",
      "--remote=origin",
      "--push",
    ];
    if (req.description?.trim()) {
      ghArgs.push("--description", req.description.trim());
    }

    const createRes = await execTool("gh", ghArgs, resolvedDir, 60_000);
    const status = await this.getStatus(resolvedDir);
    if (!createRes.ok) {
      return {
        ok: false,
        message: "GitHub repository creation failed.",
        stdout: createRes.stdout,
        stderr: createRes.stderr,
        status,
      };
    }

    return {
      ok: true,
      message: `Created and pushed ${repoName} on GitHub.`,
      stdout: createRes.stdout,
      stderr: createRes.stderr,
      status,
    };
  }

  public async linkExistingRemote(
    projectDir: string,
    req: LinkRemoteRequest
  ): Promise<GitActionResult> {
    const resolvedDir = path.resolve(projectDir);
    if (isInsideFirstDraftAppRepo(resolvedDir)) {
      return {
        ok: false,
        message: "Create a standalone project first before linking a remote.",
        stdout: "",
        stderr: "",
      };
    }

    const rawUrl = req.remoteUrl.trim();
    if (!rawUrl) {
      return { ok: false, message: "Remote repository URL is required.", stdout: "", stderr: "" };
    }

    const normalizedUrl = /^https?:\/\/|^git@/i.test(rawUrl)
      ? rawUrl
      : `https://github.com/${rawUrl.replace(/^\/+/, "")}.git`;

    await updateAcademicGitignore(resolvedDir, Boolean(req.includePdf));

    if (!fs.existsSync(path.join(resolvedDir, ".git"))) {
      const initRes = await execTool("git", ["init", "-b", "main"], resolvedDir);
      if (!initRes.ok) {
        return {
          ok: false,
          message: "Failed to initialize Git repository.",
          stdout: initRes.stdout,
          stderr: initRes.stderr,
        };
      }
    }

    const existingRemote = await execTool("git", ["remote", "get-url", "origin"], resolvedDir);
    const remoteRes = existingRemote.ok
      ? await execTool("git", ["remote", "set-url", "origin", normalizedUrl], resolvedDir)
      : await execTool("git", ["remote", "add", "origin", normalizedUrl], resolvedDir);

    const status = await this.getStatus(resolvedDir);
    return {
      ok: remoteRes.ok,
      message: remoteRes.ok
        ? `Linked origin to ${normalizedUrl}`
        : "Failed to configure Git remote.",
      stdout: remoteRes.stdout,
      stderr: remoteRes.stderr,
      status,
    };
  }

  public async push(projectDir: string, req: GitPushRequest): Promise<GitActionResult> {
    const resolvedDir = path.resolve(projectDir);
    if (isInsideFirstDraftAppRepo(resolvedDir)) {
      return {
        ok: false,
        message: "Refusing to push inside the built-in sample project.",
        stdout: "",
        stderr: "",
      };
    }

    if (!fs.existsSync(path.join(resolvedDir, ".git"))) {
      return {
        ok: false,
        message: "Project is not linked to Git yet. Create or link a GitHub repo first.",
        stdout: "",
        stderr: "",
      };
    }

    if (typeof req.includePdf === "boolean") {
      await updateAcademicGitignore(resolvedDir, req.includePdf);
    }

    const stageRes = await execTool("git", ["add", "-A"], resolvedDir);
    if (!stageRes.ok) {
      return {
        ok: false,
        message: "Failed to stage project files.",
        stdout: stageRes.stdout,
        stderr: stageRes.stderr,
      };
    }

    const logs: string[] = [];
    const checkStaged = await execTool("git", ["status", "--porcelain"], resolvedDir);
    if (checkStaged.stdout.trim().length > 0) {
      const msg = req.message.trim() || `Update manuscript (${new Date().toISOString().slice(0, 10)})`;
      const commitRes = await execTool("git", ["commit", "-m", msg], resolvedDir);
      if (!commitRes.ok) {
        const status = await this.getStatus(resolvedDir);
        return {
          ok: false,
          message: "Git commit failed.",
          stdout: commitRes.stdout,
          stderr: commitRes.stderr,
          status,
        };
      }
      if (commitRes.stdout) logs.push(commitRes.stdout);
    }

    const branchRes = await execTool("git", ["rev-parse", "--abbrev-ref", "HEAD"], resolvedDir);
    const branch = branchRes.ok && branchRes.stdout && branchRes.stdout !== "HEAD" ? branchRes.stdout : "main";

    const pushRes = await execTool("git", ["push", "-u", "origin", branch], resolvedDir, 60_000);
    if (pushRes.stdout) logs.push(pushRes.stdout);

    const status = await this.getStatus(resolvedDir);
    return {
      ok: pushRes.ok,
      message: pushRes.ok
        ? `Pushed ${branch} to GitHub.`
        : "Git push failed — check remote permissions or pull remote changes first.",
      stdout: logs.join("\n"),
      stderr: pushRes.stderr,
      status,
    };
  }

  public async pull(projectDir: string): Promise<GitActionResult> {
    const resolvedDir = path.resolve(projectDir);
    if (isInsideFirstDraftAppRepo(resolvedDir) || !fs.existsSync(path.join(resolvedDir, ".git"))) {
      return {
        ok: false,
        message: "Project is not a standalone Git repository.",
        stdout: "",
        stderr: "",
      };
    }

    const pullRes = await execTool("git", ["pull", "--ff-only"], resolvedDir, 60_000);
    const status = await this.getStatus(resolvedDir);
    return {
      ok: pullRes.ok,
      message: pullRes.ok
        ? "Pulled latest changes from GitHub."
        : "Git pull failed (working tree may have uncommitted changes or diverged commits).",
      stdout: pullRes.stdout,
      stderr: pullRes.stderr,
      status,
    };
  }

  public async listGitHubRepos(): Promise<GitHubRepoSummary[]> {
    const gh = await this.checkGhAuth(false);
    if (!gh.available || !gh.user) return [];

    const res = await execTool(
      "gh",
      [
        "repo",
        "list",
        "--limit",
        "30",
        "--json",
        "nameWithOwner,url,isPrivate,updatedAt,description",
      ],
      undefined,
      15_000
    );
    if (!res.ok || !res.stdout) return [];
    try {
      const parsed = JSON.parse(res.stdout) as Array<{
        nameWithOwner?: string;
        url?: string;
        isPrivate?: boolean;
        updatedAt?: string;
        description?: string;
      }>;
      return parsed
        .filter((r) => Boolean(r.nameWithOwner && r.url))
        .map((r) => ({
          nameWithOwner: r.nameWithOwner ?? "",
          url: r.url ?? "",
          isPrivate: Boolean(r.isPrivate),
          updatedAt: r.updatedAt ?? "",
          description: r.description ?? "",
        }));
    } catch {
      return [];
    }
  }

  public async cloneRepo(repoUrl: string, targetDir: string): Promise<CmdOutcome> {
    const cleaned = repoUrl.trim();
    const isFullUrl = /^https?:\/\/|^git@/i.test(cleaned);
    await fsp.mkdir(path.dirname(targetDir), { recursive: true });

    if (!isFullUrl && /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cleaned)) {
      const gh = await this.checkGhAuth(false);
      if (gh.available && gh.user) {
        return execTool("gh", ["repo", "clone", cleaned, targetDir], undefined, 90_000);
      }
      return execTool(
        "git",
        ["clone", `https://github.com/${cleaned}.git`, targetDir],
        undefined,
        90_000
      );
    }

    return execTool("git", ["clone", cleaned, targetDir], undefined, 90_000);
  }
}
