import path from "node:path";
import cors from "@fastify/cors";
import Fastify from "fastify";
import type { HealthResponse, ProjectSummaryResponse, SmokeRuntime } from "@vellum/shared";
import { LocalProcessAdapter } from "./adapters/localProcessAdapter.js";
import { LocalStorageAdapter } from "./adapters/localStorageAdapter.js";
import { loadServerConfig } from "./config.js";

const config = loadServerConfig();
const storage = new LocalStorageAdapter(config.projectDir);
const executor = new LocalProcessAdapter(config);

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

app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
  done(null, typeof body === "string" ? body : "");
});

app.get("/api/health", async (): Promise<HealthResponse> => {
  const toolchains = await executor.detectToolchains();
  const coreReady = toolchains.r.available && toolchains.quarto.available;

  return {
    status: coreReady ? "ok" : "degraded",
    service: "vellum-server",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
    platform: `${process.platform}-${process.arch}`,
    projectDir: config.projectDir,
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

app.get("/api/project", async (): Promise<ProjectSummaryResponse> => {
  const files = await storage.listFiles();
  const entryFile =
    files.find((f) => f.type === "file" && f.name === "MainText.qmd")?.path ??
    files.find((f) => f.type === "file" && f.name.endsWith(".qmd"))?.path ??
    null;

  return {
    projectDir: config.projectDir,
    name: path.basename(config.projectDir),
    entryFile,
    files,
  };
});

app.get<{ Querystring: { path?: string } }>("/api/project/file", async (request, reply) => {
  const relPath = request.query.path;
  if (!relPath) {
    return reply.status(400).send({ error: "Missing required query parameter: path" });
  }
  try {
    const content = await storage.readTextFile(relPath);
    return { path: relPath, content };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to read file";
    return reply.status(404).send({ error: message });
  }
});

app.post<{ Params: { runtime: string } }>("/api/smoke-test/:runtime", async (request, reply) => {
  const runtime = request.params.runtime;
  if (runtime !== "r" && runtime !== "python") {
    return reply.status(400).send({ error: "Runtime must be 'r' or 'python'" });
  }
  return executor.runSmokeTest(runtime as SmokeRuntime);
});

const start = async () => {
  try {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(
      `Vellum server ready at http://${config.host}:${config.port} (project: ${config.projectDir})`
    );
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();
