import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type {
  AgentConfigPublic,
  AgentConfigUpdateRequest,
  AgentProvider,
} from "@vellum/shared";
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
  apiKeySource: "env" | "config" | "none";
  contextWindowTokens: number;
}

export const PROVIDER_DEFAULTS: Record<
  AgentProvider,
  { model: string; baseUrl: string; contextWindowTokens: number; envKey: string; suggestedModels: string[] }
> = {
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

const CONFIG_PATH = path.join(REPO_ROOT, "vellum.config.json");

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

  const raw = readRawConfig();
  const stored = (raw.agent ?? {}) as StoredAgentConfig;

  let provider: AgentProvider = stored.provider ?? "gemini";
  const envProvider = getEnv("VELLUM_AGENT_PROVIDER").toLowerCase();
  if (envProvider === "gemini" || envProvider === "anthropic" || envProvider === "openai") {
    provider = envProvider;
  } else if (!stored.provider) {
    // Auto-select first provider that has an env key present
    if (getEnv("GEMINI_API_KEY")) provider = "gemini";
    else if (getEnv("ANTHROPIC_API_KEY")) provider = "anthropic";
    else if (getEnv("OPENAI_API_KEY")) provider = "openai";
  }

  const defaults = PROVIDER_DEFAULTS[provider];
  const model = stored.model?.trim() || getEnv("VELLUM_AGENT_MODEL") || defaults.model;
  const baseUrl = (
    stored.baseUrl?.trim() ||
    getEnv("VELLUM_AGENT_BASE_URL") ||
    defaults.baseUrl
  ).replace(/\/+$/, "");

  const envApiKey = getEnv(defaults.envKey) || (provider === "gemini" ? getEnv("GOOGLE_API_KEY") : "");
  const configApiKey = stored.apiKey?.trim() ?? "";

  const apiKey = configApiKey || envApiKey;
  const apiKeySource: "env" | "config" | "none" = configApiKey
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
    contextWindowTokens,
  };
}

export function toPublicAgentConfig(
  resolved: ResolvedAgentConfig,
  shellKind: "bash" | "powershell"
): AgentConfigPublic {
  return {
    provider: resolved.provider,
    model: resolved.model,
    baseUrl: resolved.baseUrl,
    hasApiKey: Boolean(resolved.apiKey) || resolved.baseUrl.includes("127.0.0.1") || resolved.baseUrl.includes("localhost"),
    apiKeySource: resolved.apiKeySource,
    shellKind,
    contextWindowTokens: resolved.contextWindowTokens,
  };
}

export async function saveAgentConfig(update: AgentConfigUpdateRequest): Promise<ResolvedAgentConfig> {
  const raw = readRawConfig();
  const prev = (raw.agent ?? {}) as StoredAgentConfig;
  const nextProvider = update.provider ?? prev.provider ?? "gemini";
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
