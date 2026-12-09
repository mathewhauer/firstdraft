import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type {
  CloneProjectRequest,
  CreateProjectRequest,
  ProjectRecord,
  ProjectsListResponse,
} from "@firstdraft/shared";
import { LocalProcessAdapter } from "../adapters/localProcessAdapter.js";
import { LocalStorageAdapter } from "../adapters/localStorageAdapter.js";
import { REPO_ROOT, type ResolvedServerConfig } from "../config.js";
import {
  GitSyncService,
  sanitizeRepoName,
  updateAcademicGitignore,
} from "./gitSyncService.js";

interface StoredProjectEntry {
  id: string;
  name: string;
  path: string;
  lastOpenedAt: string;
}

interface RegistryFile {
  activeProjectId: string;
  projects: StoredProjectEntry[];
}

const SAMPLE_PROJECT_ID = "sample-project";
const SAMPLE_PROJECT_DIR = path.join(REPO_ROOT, "sample-project");

const COPY_SKIP_NAMES = new Set([
  ".git",
  ".quarto",
  ".firstdraft",
  "node_modules",
  ".Rproj.user",
  "__pycache__",
  ".venv",
]);

function makeProjectId(absPath: string): string {
  const normalized = path.resolve(absPath).toLowerCase();
  if (normalized === path.resolve(SAMPLE_PROJECT_DIR).toLowerCase()) {
    return SAMPLE_PROJECT_ID;
  }
  const hash = crypto.createHash("sha1").update(normalized).digest("hex").slice(0, 8);
  const base = sanitizeRepoName(path.basename(absPath)).toLowerCase() || "project";
  return `${base}-${hash}`;
}

async function copyCleanDirectory(srcDir: string, destDir: string): Promise<void> {
  await fsp.mkdir(destDir, { recursive: true });
  const entries = await fsp.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (COPY_SKIP_NAMES.has(entry.name)) continue;
    if (entry.name.endsWith("_files") || entry.name.endsWith("_cache")) continue;
    const ext = path.extname(entry.name).toLowerCase();
    const isGeneratedQmdTex =
      ext === ".tex" &&
      fs.existsSync(path.join(srcDir, `${path.parse(entry.name).name}.qmd`));
    if (
      isGeneratedQmdTex ||
      ext === ".pdf" ||
      ext === ".aux" ||
      ext === ".log" ||
      ext === ".out" ||
      ext === ".toc" ||
      ext === ".html" ||
      ext === ".docx"
    ) {
      continue;
    }

    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyCleanDirectory(srcPath, destPath);
    } else if (entry.isFile()) {
      await fsp.copyFile(srcPath, destPath);
    }
  }
}

export class ProjectManager {
  private readonly baseConfig: ResolvedServerConfig;
  private readonly gitSync: GitSyncService;
  private readonly registryPath: string;

  private activeProjectId: string;
  private activeProjectDir: string;
  private customProjects: StoredProjectEntry[] = [];

  private storage: LocalStorageAdapter;
  private executor: LocalProcessAdapter;

  constructor(config: ResolvedServerConfig, gitSync: GitSyncService) {
    this.baseConfig = config;
    this.gitSync = gitSync;
    this.registryPath = path.join(config.projectsRoot, ".firstdraft-projects.json");

    this.activeProjectDir = path.resolve(config.projectDir);
    this.activeProjectId = makeProjectId(this.activeProjectDir);

    this.loadRegistrySync();

    // If a persisted active project exists and is valid, keep initial config.projectDir
    // unless config used default sample-project and registry points to a valid standalone project
    this.storage = new LocalStorageAdapter(this.activeProjectDir);
    this.executor = new LocalProcessAdapter({
      ...this.baseConfig,
      projectDir: this.activeProjectDir,
    });
  }

  private loadRegistrySync(): void {
    try {
      if (!fs.existsSync(this.registryPath)) return;
      const raw = fs.readFileSync(this.registryPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<RegistryFile>;
      if (Array.isArray(parsed.projects)) {
        this.customProjects = parsed.projects.filter(
          (p) => Boolean(p?.path) && fs.existsSync(p.path) && fs.statSync(p.path).isDirectory()
        );
      }
      if (parsed.activeProjectId) {
        const match = this.customProjects.find((p) => p.id === parsed.activeProjectId);
        if (match && fs.existsSync(match.path)) {
          this.activeProjectId = match.id;
          this.activeProjectDir = path.resolve(match.path);
        }
      }
    } catch {
      // Ignore malformed registry files
    }
  }

  private async saveRegistry(): Promise<void> {
    try {
      await fsp.mkdir(this.baseConfig.projectsRoot, { recursive: true });
      const payload: RegistryFile = {
        activeProjectId: this.activeProjectId,
        projects: this.customProjects,
      };
      await fsp.writeFile(this.registryPath, JSON.stringify(payload, null, 2), "utf8");
    } catch {
      // Best-effort persistence
    }
  }

  private setActiveDir(dirPath: string, name?: string): ProjectRecord {
    const resolved = path.resolve(dirPath);
    const id = makeProjectId(resolved);
    const displayName = name?.trim() || path.basename(resolved);
    const now = new Date().toISOString();

    if (id !== SAMPLE_PROJECT_ID) {
      const existing = this.customProjects.find((p) => p.id === id);
      if (existing) {
        existing.name = displayName;
        existing.lastOpenedAt = now;
      } else {
        this.customProjects.unshift({
          id,
          name: displayName,
          path: resolved,
          lastOpenedAt: now,
        });
      }
    }

    this.activeProjectId = id;
    this.activeProjectDir = resolved;
    this.storage = new LocalStorageAdapter(resolved);
    this.executor = new LocalProcessAdapter({
      ...this.baseConfig,
      projectDir: resolved,
    });

    return {
      id,
      name: displayName,
      path: resolved,
      isSample: id === SAMPLE_PROJECT_ID,
      lastOpenedAt: now,
      hasGit: id !== SAMPLE_PROJECT_ID && fs.existsSync(path.join(resolved, ".git")),
      remoteUrl: null,
    };
  }

  public getActiveProjectDir(): string {
    return this.activeProjectDir;
  }

  public getActiveProjectId(): string {
    return this.activeProjectId;
  }

  public getStorage(): LocalStorageAdapter {
    return this.storage;
  }

  public getExecutor(): LocalProcessAdapter {
    return this.executor;
  }

  public async listProjects(): Promise<ProjectsListResponse> {
    const byId = new Map<string, StoredProjectEntry & { isSample?: boolean }>();

    // Built-in sample project
    if (fs.existsSync(SAMPLE_PROJECT_DIR)) {
      byId.set(SAMPLE_PROJECT_ID, {
        id: SAMPLE_PROJECT_ID,
        name: "sample-project (Template)",
        path: SAMPLE_PROJECT_DIR,
        lastOpenedAt: new Date(0).toISOString(),
        isSample: true,
      });
    }

    // Auto-discover standalone folders inside projectsRoot
    try {
      if (fs.existsSync(this.baseConfig.projectsRoot)) {
        const entries = await fsp.readdir(this.baseConfig.projectsRoot, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
          const abs = path.join(this.baseConfig.projectsRoot, entry.name);
          const id = makeProjectId(abs);
          if (!byId.has(id)) {
            const stat = await fsp.stat(abs);
            byId.set(id, {
              id,
              name: entry.name,
              path: abs,
              lastOpenedAt: stat.mtime.toISOString(),
            });
          }
        }
      }
    } catch {
      // Ignore inaccessible projectsRoot
    }

    // Registered custom projects (may live anywhere on disk)
    for (const entry of this.customProjects) {
      if (fs.existsSync(entry.path)) {
        byId.set(entry.id, entry);
      }
    }

    // Ensure currently active project is included
    if (!byId.has(this.activeProjectId) && fs.existsSync(this.activeProjectDir)) {
      byId.set(this.activeProjectId, {
        id: this.activeProjectId,
        name: path.basename(this.activeProjectDir),
        path: this.activeProjectDir,
        lastOpenedAt: new Date().toISOString(),
        isSample: this.activeProjectId === SAMPLE_PROJECT_ID,
      });
    }

    const records: ProjectRecord[] = await Promise.all(
      [...byId.values()].map(async (item) => {
        const isSample = Boolean(item.isSample);
        const hasGit = !isSample && fs.existsSync(path.join(item.path, ".git"));
        const remoteUrl = hasGit ? await this.gitSync.getRemoteUrlQuick(item.path) : null;
        return {
          id: item.id,
          name: item.name,
          path: item.path,
          isSample,
          lastOpenedAt: item.lastOpenedAt,
          hasGit,
          remoteUrl,
        };
      })
    );

    records.sort((a, b) => {
      if (a.id === this.activeProjectId) return -1;
      if (b.id === this.activeProjectId) return 1;
      if (Boolean(a.isSample) !== Boolean(b.isSample)) return a.isSample ? 1 : -1;
      return b.lastOpenedAt.localeCompare(a.lastOpenedAt);
    });

    return {
      projectsRoot: this.baseConfig.projectsRoot,
      activeProjectId: this.activeProjectId,
      projects: records,
    };
  }

  public async switchProject(projectId: string): Promise<ProjectsListResponse> {
    const list = await this.listProjects();
    const target = list.projects.find((p) => p.id === projectId);
    if (!target) {
      throw new Error(`Project not found: ${projectId}`);
    }
    this.setActiveDir(target.path, target.name);
    await this.saveRegistry();
    return this.listProjects();
  }

  public async openExistingFolder(folderPath: string): Promise<ProjectsListResponse> {
    const resolved = path.resolve(folderPath.trim());
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Folder does not exist: ${resolved}`);
    }
    this.setActiveDir(resolved);
    await this.saveRegistry();
    return this.listProjects();
  }

  public async createProject(req: CreateProjectRequest): Promise<ProjectsListResponse> {
    const slug = sanitizeRepoName(req.name);
    if (!slug) {
      throw new Error("Project name must contain letters or numbers.");
    }
    const targetDir = path.join(this.baseConfig.projectsRoot, slug);
    if (fs.existsSync(targetDir)) {
      throw new Error(`A project folder named "${slug}" already exists in ${this.baseConfig.projectsRoot}`);
    }

    await fsp.mkdir(targetDir, { recursive: true });

    if (req.template === "copy-sample" || req.template === "r-manuscript") {
      await copyCleanDirectory(SAMPLE_PROJECT_DIR, targetDir);
    } else {
      const sampleTemplatePath = path.join(SAMPLE_PROJECT_DIR, "template", "asa-article.tex");
      if (fs.existsSync(sampleTemplatePath)) {
        await fsp.mkdir(path.join(targetDir, "template"), { recursive: true });
        await fsp.copyFile(sampleTemplatePath, path.join(targetDir, "template", "asa-article.tex"));
      }
      await fsp.writeFile(
        path.join(targetDir, "MainText.qmd"),
        `---\ntitle: "${req.name.trim()}"\nblinded: 0\nauthors:\n  - name: "Author Name"\n    affiliation: "Department, University"\nkeywords:\n  - Keyword One\n  - Keyword Two\nabstract: |\n  Write your manuscript abstract here.\nbibliography: references.bib\nformat:\n  pdf:\n    template: template/asa-article.tex\n    pdf-engine: pdflatex\n    cite-method: natbib\n    biblio-style: apalike\n    number-sections: true\n  typst:\n    toc: false\n---\n\n# Introduction\n\nStart writing your reproducible manuscript here.\n\n\`\`\`{r}\n#| label: hello-r\n#| echo: false\ncat("Hello from FirstDraft!\\n")\n\`\`\`\n`,
        "utf8"
      );
      await fsp.writeFile(path.join(targetDir, "references.bib"), "", "utf8");
    }

    await updateAcademicGitignore(targetDir, false);
    this.setActiveDir(targetDir, slug);
    await this.saveRegistry();
    return this.listProjects();
  }

  public async cloneFromGitHub(req: CloneProjectRequest): Promise<ProjectsListResponse> {
    const rawUrl = req.repoUrl.trim();
    if (!rawUrl) {
      throw new Error("GitHub repository URL or owner/repo is required.");
    }

    const inferredName =
      req.folderName?.trim() ||
      rawUrl
        .replace(/\.git$/i, "")
        .split(/[/:]/)
        .filter(Boolean)
        .pop() ||
      "cloned-project";

    const slug = sanitizeRepoName(inferredName);
    if (!slug) {
      throw new Error("Could not determine a valid folder name for cloned repository.");
    }

    const targetDir = path.join(this.baseConfig.projectsRoot, slug);
    if (fs.existsSync(targetDir)) {
      throw new Error(`Destination folder already exists: ${targetDir}`);
    }

    const res = await this.gitSync.cloneRepo(rawUrl, targetDir);
    if (!res.ok) {
      throw new Error(res.stderr || res.stdout || "Git clone failed.");
    }

    this.setActiveDir(targetDir, slug);
    await this.saveRegistry();
    return this.listProjects();
  }
}
