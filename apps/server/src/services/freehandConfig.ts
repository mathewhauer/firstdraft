import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  AgentConfigPublic,
  AgentConfigUpdateRequest,
  AgentProvider,
} from "@firstdraft/shared";
import { REPO_ROOT } from "../config.js";

export interface StoredAgentConfig {
  provider?: AgentProvider;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  contextWindowTokens?: number;
}

export interface ResolvedAgentConfig {
  provider: AgentProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
  apiKeySource: "login" | "env" | "config" | "none";
  antigravityBinary: string | null;
  contextWindowTokens: number;
}

export const PROVIDER_DEFAULTS: Record<
  AgentProvider,
  {
    model: string;
    baseUrl: string;
    contextWindowTokens: number;
    envKey: string;
    suggestedModels: string[];
  }
> = {
  antigravity: {
    model: "gemini-4-neon-high",
    baseUrl: "local://antigravity-cli",
    contextWindowTokens: 1_000_000,
    envKey: "",
    suggestedModels: [
      "gemini-4-neon-high",
      "gemini-4-neon-medium",
      "gemini-4-carbon-high",
      "gemini-4-hydrogen-high",
      "claude-sonnet-5-5-medium",
      "claude-opus-5-5-high",
    ],
  },
  gemini: {
    model: "gemini-4-neon",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    contextWindowTokens: 1_000_000,
    envKey: "GEMINI_API_KEY",
    suggestedModels: [
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-argon",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
    ],
  },
  anthropic: {
    model: "claude-sonnet-5-5",
    baseUrl: "https://api.anthropic.com/v1",
    contextWindowTokens: 200_000,
    envKey: "ANTHROPIC_API_KEY",
    suggestedModels: [
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-fable-5-2",
      "claude-haiku-5-5",
    ],
  },
  openai: {
    model: "gpt-6.2-sol",
    baseUrl: "https://api.openai.com/v1",
    contextWindowTokens: 1_000_000,
    envKey: "OPENAI_API_KEY",
    suggestedModels: [
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6-luna",
    ],
  },
};

const CONFIG_PATH = path.join(REPO_ROOT, "firstdraft.config.json");

export function detectAntigravityBinary(): string | null {
  const candidates: string[] = [];
  if (process.env.FIRSTDRAFT_AGY_BIN) {
    candidates.push(process.env.FIRSTDRAFT_AGY_BIN);
  }

  const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, process.platform === "win32" ? "agy.exe" : "agy"));
  }

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    candidates.push(path.join(localAppData, "agy", "bin", "agy.exe"));
  } else {
    candidates.push(
      path.join(os.homedir(), ".local", "bin", "agy"),
      "/usr/local/bin/agy",
      "/opt/homebrew/bin/agy"
    );
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Ignore permission errors
    }
  }
  return null;
}

function loadDotEnv(): Record<string, string> {
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return {};
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    const out: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    }
    return out;
  } catch {
    return {};
  }
}

function readRawConfig(): Record<string, unknown> {
  if (!fs.existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function resolveAgentConfig(): ResolvedAgentConfig {
  const dotEnv = loadDotEnv();
  const getEnv = (key: string) => process.env[key] ?? dotEnv[key] ?? "";
  const antigravityBinary = detectAntigravityBinary();

  const raw = readRawConfig();
  const stored = (raw.agent ?? {}) as StoredAgentConfig;

  let provider: AgentProvider = stored.provider ?? (antigravityBinary ? "antigravity" : "gemini");
  const envProvider = getEnv("FIRSTDRAFT_AGENT_PROVIDER").toLowerCase();
  if (
    envProvider === "antigravity" ||
    envProvider === "gemini" ||
    envProvider === "anthropic" ||
    envProvider === "openai"
  ) {
    provider = envProvider;
  } else if (!stored.provider) {
    if (antigravityBinary) provider = "antigravity";
    else if (getEnv("GEMINI_API_KEY")) provider = "gemini";
    else if (getEnv("ANTHROPIC_API_KEY")) provider = "anthropic";
    else if (getEnv("OPENAI_API_KEY")) provider = "openai";
  }

  const defaults = PROVIDER_DEFAULTS[provider];
  const model = stored.model?.trim() || getEnv("FIRSTDRAFT_AGENT_MODEL") || defaults.model;
  const baseUrl = (
    stored.baseUrl?.trim() ||
    getEnv("FIRSTDRAFT_AGENT_BASE_URL") ||
    defaults.baseUrl
  ).replace(/\/+$/, "");

  const envApiKey = defaults.envKey
    ? getEnv(defaults.envKey) || (provider === "gemini" ? getEnv("GOOGLE_API_KEY") : "")
    : "";
  const configApiKey = stored.apiKey?.trim() ?? "";

  const apiKey = provider === "antigravity" ? "" : configApiKey || envApiKey;
  const apiKeySource: "login" | "env" | "config" | "none" =
    provider === "antigravity"
      ? antigravityBinary
        ? "login"
        : "none"
      : configApiKey
        ? "config"
        : envApiKey
          ? "env"
          : "none";

  const contextWindowTokens =
    stored.contextWindowTokens && stored.contextWindowTokens > 4_000
      ? stored.contextWindowTokens
      : defaults.contextWindowTokens;

  return {
    provider,
    model,
    baseUrl,
    apiKey,
    apiKeySource,
    antigravityBinary,
    contextWindowTokens,
  };
}

export function toPublicAgentConfig(
  resolved: ResolvedAgentConfig,
  shellKind: "bash" | "powershell"
): AgentConfigPublic {
  const ready =
    resolved.provider === "antigravity"
      ? Boolean(resolved.antigravityBinary)
      : Boolean(resolved.apiKey) ||
        resolved.baseUrl.includes("127.0.0.1") ||
        resolved.baseUrl.includes("localhost");

  return {
    provider: resolved.provider,
    model: resolved.model,
    baseUrl: resolved.baseUrl,
    hasApiKey: ready,
    apiKeySource: resolved.apiKeySource,
    antigravityAvailable: Boolean(resolved.antigravityBinary),
    shellKind,
    contextWindowTokens: resolved.contextWindowTokens,
  };
}

export async function saveAgentConfig(
  update: AgentConfigUpdateRequest
): Promise<ResolvedAgentConfig> {
  const raw = readRawConfig();
  const prev = (raw.agent ?? {}) as StoredAgentConfig;
  const nextProvider = update.provider ?? prev.provider ?? "antigravity";
  const providerChanged = Boolean(update.provider && update.provider !== prev.provider);
  const defaults = PROVIDER_DEFAULTS[nextProvider];

  const next: StoredAgentConfig = {
    ...prev,
    provider: nextProvider,
    model:
      update.model !== undefined
        ? update.model.trim() || defaults.model
        : providerChanged
          ? defaults.model
          : prev.model,
    baseUrl:
      update.baseUrl !== undefined
        ? update.baseUrl.trim() || defaults.baseUrl
        : providerChanged
          ? defaults.baseUrl
          : prev.baseUrl,
    contextWindowTokens:
      update.contextWindowTokens !== undefined
        ? update.contextWindowTokens
        : providerChanged
          ? defaults.contextWindowTokens
          : prev.contextWindowTokens,
  };

  if (update.apiKey !== undefined) {
    const trimmed = update.apiKey.trim();
    if (trimmed) {
      next.apiKey = trimmed;
    } else {
      delete next.apiKey;
    }
  }

  raw.agent = next;
  await fsp.writeFile(CONFIG_PATH, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
  return resolveAgentConfig();
}
