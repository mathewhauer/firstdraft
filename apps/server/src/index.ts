import path from "node:path";
import cors from "@fastify/cors";
import Fastify from "fastify";
import { zipSync } from "fflate";
import type {
  AgentConfigUpdateRequest,
  BibEntry,
  CloneProjectRequest,
  CreateEntryRequest,
  CreateGitHubRepoRequest,
  CreateProjectRequest,
  GitPushRequest,
  HealthResponse,
  LinkRemoteRequest,
  OpenFolderRequest,
  ProjectFileEntry,
  ProjectSummaryResponse,
  RenameEntryRequest,
  RenderFormat,
  RenderRequest,
  SaveFileRequest,
  SaveFileResponse,
  SmokeRuntime,
} from "@firstdraft/shared";
import { loadServerConfig } from "./config.js";
import {
  resolveAgentConfig,
  saveAgentConfig,
  toPublicAgentConfig,
} from "./services/freehandConfig.js";
import { FreehandHarness } from "./services/freehandHarness.js";
import { listProviderModels } from "./services/freehandProviders.js";
import { GitSyncService } from "./services/gitSyncService.js";
import { ProjectManager } from "./services/projectManager.js";

const config = loadServerConfig();
const gitSync = new GitSyncService();
const projectManager = new ProjectManager(config, gitSync);
const freehand = new FreehandHarness(projectManager);

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? "info",
  },
});

await app.register(cors, {
  origin: true,
});

// Allow empty POST bodies regardless of client Content-Type (e.g., curl, PowerShell, fetch)
app.removeContentTypeParser("application/json");
app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
  const raw = typeof body === "string" ? body.trim() : "";
  if (!raw) {
    done(null, {});
    return;
  }
  try {
    done(null, JSON.parse(raw));
  } catch (err) {
    done(err as Error, undefined);
  }
});

app.addContentTypeParser(
  "application/x-www-form-urlencoded",
  { parseAs: "string" },
  (_req, body, done) => {
    done(null, typeof body === "string" ? body : "");
  }
);

app.get<{ Querystring: { refresh?: string } }>("/api/health", async (request): Promise<HealthResponse> => {
  const forceRefresh = request.query.refresh === "1" || request.query.refresh === "true";
  const toolchains = await projectManager.getExecutor().detectToolchains(forceRefresh);
  const coreReady = toolchains.r.available && toolchains.quarto.available;

  return {
    status: coreReady ? "ok" : "degraded",
    service: "firstdraft-server",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
    platform: `${process.platform}-${process.arch}`,
    projectDir: projectManager.getActiveProjectDir(),
    node: {
      name: "Node.js",
      available: true,
      path: process.execPath,
      version: process.version,
      source: "path",
    },
    toolchains,
  };
});

// --- Multi-Project Management ---

app.get("/api/projects", async () => {
  return projectManager.listProjects();
});

app.post<{ Body: { id?: string } }>("/api/projects/switch", async (request, reply) => {
  const id = request.body?.id;
  if (!id) {
    return reply.status(400).send({ error: "Missing required project id" });
  }
  try {
    return await projectManager.switchProject(id);
  } catch (error) {
    return reply.status(400).send({ error: error instanceof Error ? error.message : "Switch failed" });
  }
});

app.post<{ Body: CreateProjectRequest }>("/api/projects/create", async (request, reply) => {
  const body = request.body;
  if (!body?.name) {
    return reply.status(400).send({ error: "Missing project name" });
  }
  try {
    return await projectManager.createProject({
      name: body.name,
      template: body.template ?? "copy-sample",
    });
  } catch (error) {
    return reply.status(400).send({ error: error instanceof Error ? error.message : "Create failed" });
  }
});

app.post<{ Body: OpenFolderRequest }>("/api/projects/open", async (request, reply) => {
  const folderPath = request.body?.path;
  if (!folderPath) {
    return reply.status(400).send({ error: "Missing folder path" });
  }
  try {
    return await projectManager.openExistingFolder(folderPath);
  } catch (error) {
    return reply.status(400).send({ error: error instanceof Error ? error.message : "Open folder failed" });
  }
});

app.post<{ Body: CloneProjectRequest }>("/api/projects/clone", async (request, reply) => {
  const body = request.body;
  if (!body?.repoUrl) {
    return reply.status(400).send({ error: "Missing GitHub repository URL" });
  }
  try {
    return await projectManager.cloneFromGitHub(body);
  } catch (error) {
    return reply.status(400).send({ error: error instanceof Error ? error.message : "Clone failed" });
  }
});

// --- Per-Project GitHub Sync ---

app.get("/api/git/status", async () => {
  return gitSync.getStatus(projectManager.getActiveProjectDir());
});

app.get("/api/git/repos", async () => {
  const repos = await gitSync.listGitHubRepos();
  return { repos };
});

app.post<{ Body: CreateGitHubRepoRequest }>("/api/git/create-repo", async (request) => {
  return gitSync.createAndLinkGitHubRepo(projectManager.getActiveProjectDir(), request.body);
});

app.post<{ Body: LinkRemoteRequest }>("/api/git/link-remote", async (request) => {
  return gitSync.linkExistingRemote(projectManager.getActiveProjectDir(), request.body);
});

app.post<{ Body: GitPushRequest }>("/api/git/push", async (request) => {
  return gitSync.push(projectManager.getActiveProjectDir(), request.body ?? { message: "" });
});

app.post("/api/git/pull", async () => {
  return gitSync.pull(projectManager.getActiveProjectDir());
});

app.post<{ Body: { includePdf?: boolean } }>("/api/git/gitignore", async (request) => {
  return gitSync.setIncludePdf(
    projectManager.getActiveProjectDir(),
    Boolean(request.body?.includePdf)
  );
});

// --- Freehand Minimal Agent Harness Endpoints ---

app.get("/api/agent/config", async () => {
  const [resolved, shell] = await Promise.all([
    Promise.resolve(resolveAgentConfig()),
    freehand.detectShell(),
  ]);
  return toPublicAgentConfig(resolved, shell.kind);
});

app.put<{ Body: AgentConfigUpdateRequest }>("/api/agent/config", async (request) => {
  const [resolved, shell] = await Promise.all([
    saveAgentConfig(request.body ?? {}),
    freehand.detectShell(),
  ]);
  return toPublicAgentConfig(resolved, shell.kind);
});

app.get("/api/agent/models", async () => {
  const resolved = resolveAgentConfig();
  const models = await listProviderModels(resolved);
  return { provider: resolved.provider, models };
});

app.get("/api/agent/context", async () => {
  return freehand.loadContext(projectManager.getActiveProjectDir());
});

app.delete("/api/agent/context", async () => {
  return freehand.clearContext(projectManager.getActiveProjectDir());
});

app.post("/api/agent/abort", async () => {
  return { aborted: freehand.abortActiveRun() };
});

app.post<{ Body: { message?: string } }>("/api/agent/chat", async (request, reply) => {
  const message = request.body?.message?.trim();
  if (!message) {
    return reply.status(400).send({ error: "Missing required message" });
  }

  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const writeEvent = (event: unknown) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  };

  request.raw.on("close", () => {
    if (!res.writableEnded) {
      freehand.abortActiveRun();
    }
  });

  await freehand.runChatTurn(message, writeEvent);

  if (!res.writableEnded) {
    res.end();
  }
});

// --- Active Project File & Render Endpoints ---

app.get("/api/project", async (): Promise<ProjectSummaryResponse> => {
  const storage = projectManager.getStorage();
  const projectDir = projectManager.getActiveProjectDir();
  const files = await storage.listFiles();
  const entryFile =
    files.find((f) => f.type === "file" && f.name === "MainText.qmd")?.path ??
    files.find((f) => f.type === "file" && (f.name.endsWith(".qmd") || f.name.endsWith(".Rmd")))?.path ??
    null;

  let existingPdf: string | null = null;
  if (entryFile) {
    const parsed = path.parse(entryFile);
    const pdfCandidate = parsed.dir ? `${parsed.dir}/${parsed.name}.pdf` : `${parsed.name}.pdf`;
    if (await storage.exists(pdfCandidate)) {
      existingPdf = pdfCandidate;
    }
  }

  return {
    projectDir,
    name: path.basename(projectDir),
    entryFile,
    existingPdf,
    files,
  };
});

app.get<{ Querystring: { path?: string } }>("/api/project/file", async (request, reply) => {
  const relPath = request.query.path;
  if (!relPath) {
    return reply.status(400).send({ error: "Missing required query parameter: path" });
  }
  try {
    const content = await projectManager.getStorage().readTextFile(relPath);
    return { path: relPath, content };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to read file";
    return reply.status(404).send({ error: message });
  }
});

app.put<{ Body: SaveFileRequest }>("/api/project/file", async (request, reply): Promise<SaveFileResponse> => {
  const body = request.body;
  if (!body || typeof body.path !== "string" || typeof body.content !== "string") {
    return reply.status(400).send({ ok: false, path: "", savedAt: new Date().toISOString() });
  }
  try {
    await projectManager.getStorage().writeTextFile(body.path, body.content);
    return {
      ok: true,
      path: body.path,
      savedAt: new Date().toISOString(),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save file";
    return reply.status(400).send({ ok: false, path: body.path, savedAt: message });
  }
});

const VALID_FORMATS = new Set<RenderFormat>(["pdf", "typst", "html", "docx"]);

app.post<{ Body: RenderRequest }>("/api/render", async (request, reply) => {
  const body = request.body ?? {};
  const format: RenderFormat =
    body.format && VALID_FORMATS.has(body.format) ? body.format : "pdf";

  let file = body.file;
  if (!file) {
    const files = await projectManager.getStorage().listFiles();
    file =
      files.find((f) => f.type === "file" && f.name === "MainText.qmd")?.path ??
      files.find((f) => f.type === "file" && (f.name.endsWith(".qmd") || f.name.endsWith(".Rmd")))?.path;
  }

  if (!file) {
    return reply.status(400).send({ error: "No .qmd file specified or found in project." });
  }

  return projectManager.getExecutor().renderDocument({ file, format });
});

const OUTPUT_MIME_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".html": "text/html; charset=utf-8",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

app.get<{ Querystring: { path?: string; download?: string } }>(
  "/api/project/output",
  async (request, reply) => {
    const relPath = request.query.path;
    if (!relPath) {
      return reply.status(400).send({ error: "Missing required query parameter: path" });
    }

    try {
      const data = await projectManager.getStorage().readBinaryFile(relPath);
      const ext = path.extname(relPath).toLowerCase();
      const mime = OUTPUT_MIME_TYPES[ext] ?? "application/octet-stream";
      const fileName = path.basename(relPath);
      const disposition =
        request.query.download === "1"
          ? `attachment; filename="${fileName}"`
          : `inline; filename="${fileName}"`;

      return reply
        .header("Content-Type", mime)
        .header("Content-Disposition", disposition)
        .header("Cache-Control", "no-store")
        .send(data);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Output file not found";
      return reply.status(404).send({ error: message });
    }
  }
);

function parseBibTeX(content: string, sourceFile: string): BibEntry[] {
  const entries: BibEntry[] = [];
  const headerRegex = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/g;
  const matches = [...content.matchAll(headerRegex)];

  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    if (!current || current.index === undefined) continue;
    const type = (current[1] ?? "misc").toLowerCase();
    const key = (current[2] ?? "").trim();
    if (!key || type === "comment" || type === "preamble" || type === "string") continue;

    const startIdx = current.index + current[0].length;
    const endIdx = matches[i + 1]?.index ?? content.length;
    const body = content.slice(startIdx, endIdx);

    const extractField = (field: string): string | undefined => {
      const re = new RegExp(
        `\\b${field}\\s*=\\s*(?:\\{([^{}]*(?:\\{[^{}]*\\}[^{}]*)*)\\}|"([^"]*)"|(\\d+))`,
        "i"
      );
      const m = body.match(re);
      const raw = m?.[1] ?? m?.[2] ?? m?.[3];
      return raw ? raw.replace(/[{}]/g, "").replace(/\s+/g, " ").trim() : undefined;
    };

    entries.push({
      key,
      type,
      title: extractField("title"),
      author: extractField("author"),
      year: extractField("year"),
      sourceFile,
    });
  }

  return entries;
}

function flattenFilePaths(entries: ProjectFileEntry[]): string[] {
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.type === "file") {
      out.push(entry.path);
    } else if (entry.children) {
      out.push(...flattenFilePaths(entry.children));
    }
  }
  return out;
}

app.post<{ Body: CreateEntryRequest }>("/api/project/entry", async (request, reply) => {
  const body = request.body;
  if (!body || typeof body.path !== "string" || !body.path.trim()) {
    return reply.status(400).send({ error: "Missing required path" });
  }
  try {
    const storage = projectManager.getStorage();
    if (body.type === "directory") {
      await storage.createDirectory(body.path.trim());
    } else {
      await storage.writeTextFile(body.path.trim(), body.content ?? "");
    }
    const files = await storage.listFiles();
    return { ok: true, path: body.path.trim(), files };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create entry";
    return reply.status(400).send({ error: message });
  }
});

app.patch<{ Body: RenameEntryRequest }>("/api/project/entry", async (request, reply) => {
  const body = request.body;
  if (!body || typeof body.from !== "string" || typeof body.to !== "string") {
    return reply.status(400).send({ error: "Missing required from/to paths" });
  }
  try {
    const storage = projectManager.getStorage();
    await storage.renameEntry(body.from.trim(), body.to.trim());
    const files = await storage.listFiles();
    return { ok: true, from: body.from.trim(), to: body.to.trim(), files };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to rename entry";
    return reply.status(400).send({ error: message });
  }
});

app.delete<{ Querystring: { path?: string } }>("/api/project/entry", async (request, reply) => {
  const relPath = request.query.path;
  if (!relPath) {
    return reply.status(400).send({ error: "Missing required query parameter: path" });
  }
  try {
    const storage = projectManager.getStorage();
    await storage.deleteEntry(relPath);
    const files = await storage.listFiles();
    return { ok: true, path: relPath, files };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete entry";
    return reply.status(400).send({ error: message });
  }
});

app.get("/api/project/bib", async (): Promise<{ entries: BibEntry[] }> => {
  const storage = projectManager.getStorage();
  const tree = await storage.listFiles();
  const bibFiles = flattenFilePaths(tree).filter((p) => p.toLowerCase().endsWith(".bib"));
  const allEntries: BibEntry[] = [];
  for (const bibPath of bibFiles) {
    try {
      const content = await storage.readTextFile(bibPath);
      allEntries.push(...parseBibTeX(content, bibPath));
    } catch {
      // Ignore unreadable bib files
    }
  }
  return { entries: allEntries };
});

app.get("/api/project/export-zip", async (_request, reply) => {
  const storage = projectManager.getStorage();
  const sourceFiles = await storage.collectSourceFiles();
  const zipped = zipSync(sourceFiles, { level: 6 });
  const zipName = `${path.basename(projectManager.getActiveProjectDir())}.zip`;
  return reply
    .header("Content-Type", "application/zip")
    .header("Content-Disposition", `attachment; filename="${zipName}"`)
    .header("Cache-Control", "no-store")
    .send(Buffer.from(zipped));
});

app.post<{ Params: { runtime: string } }>("/api/smoke-test/:runtime", async (request, reply) => {
  const runtime = request.params.runtime;
  if (runtime !== "r" && runtime !== "python") {
    return reply.status(400).send({ error: "Runtime must be 'r' or 'python'" });
  }
  return projectManager.getExecutor().runSmokeTest(runtime as SmokeRuntime);
});

const start = async () => {
  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(
      `FirstDraft server ready at http://${config.host}:${config.port} (project: ${projectManager.getActiveProjectDir()})`
    );
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();
