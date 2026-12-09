import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FirstDraftConfig } from "@firstdraft/shared";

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

function readConfigFile(filePath: string): FirstDraftConfig {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw) as FirstDraftConfig;
  } catch {
    return {};
  }
}

export function loadServerConfig(): ResolvedServerConfig {
  const fileConfig = readConfigFile(path.join(REPO_ROOT, "firstdraft.config.json"));

  const port = Number(process.env.PORT ?? fileConfig.port ?? 4173);
  const host = process.env.HOST ?? "127.0.0.1";

  const rawProjectDir =
    process.env.FIRSTDRAFT_PROJECT_DIR ??
    fileConfig.projectDir ??
    path.join(REPO_ROOT, "sample-project");

  const projectDir = path.isAbsolute(rawProjectDir)
    ? rawProjectDir
    : path.resolve(REPO_ROOT, rawProjectDir);

  const rawProjectsRoot =
    process.env.FIRSTDRAFT_PROJECTS_ROOT ??
    fileConfig.projectsRoot ??
    path.resolve(REPO_ROOT, "..", "firstdraft-projects");

  const projectsRoot = path.isAbsolute(rawProjectsRoot)
    ? rawProjectsRoot
    : path.resolve(REPO_ROOT, rawProjectsRoot);

  return {
    port: Number.isFinite(port) && port > 0 ? port : 4173,
    host,
    projectDir,
    projectsRoot,
    toolchains: {
      rscript: process.env.FIRSTDRAFT_RSCRIPT ?? fileConfig.toolchains?.rscript ?? null,
      quarto: process.env.FIRSTDRAFT_QUARTO ?? fileConfig.toolchains?.quarto ?? null,
      python: process.env.FIRSTDRAFT_PYTHON ?? fileConfig.toolchains?.python ?? null,
      uv: process.env.FIRSTDRAFT_UV ?? fileConfig.toolchains?.uv ?? null,
      latex: process.env.FIRSTDRAFT_LATEX ?? fileConfig.toolchains?.latex ?? null,
    },
  };
}
