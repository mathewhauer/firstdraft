import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { VellumConfig } from "@vellum/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../../..");

export interface ResolvedServerConfig {
  port: number;
  host: string;
  projectDir: string;
  projectsRoot: string;
  toolchains: {
    rscript?: string | null;
    quarto?: string | null;
    python?: string | null;
    uv?: string | null;
    latex?: string | null;
  };
}

function readConfigFile(filePath: string): VellumConfig {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw) as VellumConfig;
  } catch {
    return {};
  }
}

export function loadServerConfig(): ResolvedServerConfig {
  const fileConfig = readConfigFile(path.join(REPO_ROOT, "vellum.config.json"));

  const port = Number(process.env.PORT ?? fileConfig.port ?? 4173);
  const host = process.env.HOST ?? "127.0.0.1";

  const rawProjectDir =
    process.env.VELLUM_PROJECT_DIR ??
    fileConfig.projectDir ??
    path.join(REPO_ROOT, "sample-project");

  const projectDir = path.isAbsolute(rawProjectDir)
    ? rawProjectDir
    : path.resolve(REPO_ROOT, rawProjectDir);

  const rawProjectsRoot =
    process.env.VELLUM_PROJECTS_ROOT ??
    fileConfig.projectsRoot ??
    path.resolve(REPO_ROOT, "..", "vellum-projects");

  const projectsRoot = path.isAbsolute(rawProjectsRoot)
    ? rawProjectsRoot
    : path.resolve(REPO_ROOT, rawProjectsRoot);

  return {
    port: Number.isFinite(port) && port > 0 ? port : 4173,
    host,
    projectDir,
    projectsRoot,
    toolchains: {
      rscript: process.env.VELLUM_RSCRIPT ?? fileConfig.toolchains?.rscript ?? null,
      quarto: process.env.VELLUM_QUARTO ?? fileConfig.toolchains?.quarto ?? null,
      python: process.env.VELLUM_PYTHON ?? fileConfig.toolchains?.python ?? null,
      uv: process.env.VELLUM_UV ?? fileConfig.toolchains?.uv ?? null,
      latex: process.env.VELLUM_LATEX ?? fileConfig.toolchains?.latex ?? null,
    },
  };
}
