import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";
import type { AgentContextMessage } from "@firstdraft/shared";
import { PROVIDER_DEFAULTS, type ResolvedAgentConfig } from "./freehandConfig.js";

const execFileAsync = promisify(execFile);

export interface ProviderToolCall {
  id: string;
  command: string;
  timeoutSeconds?: number;
}

export interface ProviderTurnResponse {
  text: string;
  toolCalls: ProviderToolCall[];
  inputTokens: number;
  outputTokens: number;
}

const SHELL_TOOL_DESCRIPTION =
  "Run a shell command inside the active FirstDraft project directory. Use this single tool for reading/writing files, downloading data, running Rscript/Python scripts, compiling Quarto PDFs, or pruning .firstdraft/agent-context.json.";

function parseTimeout(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return val;
  }
  return undefined;
}

// --- 1. OpenAI / OpenAI-Compatible (OpenAI, OpenRouter, Ollama) ---
async function callOpenAI(
  config: ResolvedAgentConfig,
  systemPrompt: string,
  messages: AgentContextMessage[],
  signal?: AbortSignal
): Promise<ProviderTurnResponse> {
  const wireMessages: Array<Record<string, unknown>> = [
    { role: "system", content: systemPrompt },
  ];

  for (const msg of messages) {
    if (msg.role === "user") {
      wireMessages.push({ role: "user", content: msg.content });
    } else if (msg.role === "assistant") {
      const entry: Record<string, unknown> = {
        role: "assistant",
        content: msg.content || null,
      };
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: "shell",
            arguments: JSON.stringify({
              command: tc.command,
              ...(tc.timeoutSeconds ? { timeout_seconds: tc.timeoutSeconds } : {}),
            }),
          },
        }));
      }
      wireMessages.push(entry);
    } else if (msg.role === "tool") {
      wireMessages.push({
        role: "tool",
        tool_call_id: msg.toolCallId ?? "call_0",
        content: msg.content,
      });
    }
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: config.model,
      messages: wireMessages,
      tools: [
        {
          type: "function",
          function: {
            name: "shell",
            description: SHELL_TOOL_DESCRIPTION,
            parameters: {
              type: "object",
              properties: {
                command: { type: "string", description: "Shell command to execute" },
                timeout_seconds: {
                  type: "number",
                  description: "Optional command timeout in seconds (default 60, max 600)",
                },
              },
              required: ["command"],
            },
          },
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const choice = data.choices?.[0]?.message;
  const toolCalls: ProviderToolCall[] = [];
  for (const tc of choice?.tool_calls ?? []) {
    try {
      const args = JSON.parse(tc.function?.arguments ?? "{}") as {
        command?: string;
        timeout_seconds?: number;
      };
      if (typeof args.command === "string" && args.command.trim()) {
        toolCalls.push({
          id: tc.id || `call_${crypto.randomBytes(4).toString("hex")}`,
          command: args.command,
          timeoutSeconds: parseTimeout(args.timeout_seconds),
        });
      }
    } catch {
      // Skip malformed tool args
    }
  }

  return {
    text: (choice?.content ?? "").trim(),
    toolCalls,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
}

// --- 2. Anthropic Messages API ---
async function callAnthropic(
  config: ResolvedAgentConfig,
  systemPrompt: string,
  messages: AgentContextMessage[],
  signal?: AbortSignal
): Promise<ProviderTurnResponse> {
  const wireMessages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

  for (const msg of messages) {
    if (msg.role === "user") {
      wireMessages.push({ role: "user", content: msg.content });
    } else if (msg.role === "assistant") {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content) {
        blocks.push({ type: "text", text: msg.content });
      }
      for (const tc of msg.toolCalls ?? []) {
        blocks.push({
          type: "tool_use",
          id: tc.id,
          name: "shell",
          input: {
            command: tc.command,
            ...(tc.timeoutSeconds ? { timeout_seconds: tc.timeoutSeconds } : {}),
          },
        });
      }
      if (blocks.length > 0) {
        wireMessages.push({ role: "assistant", content: blocks });
      }
    } else if (msg.role === "tool") {
      const toolBlock = {
        type: "tool_result",
        tool_use_id: msg.toolCallId ?? "call_0",
        content: msg.content,
      };
      const prev = wireMessages[wireMessages.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        (prev.content as unknown[]).push(toolBlock);
      } else {
        wireMessages.push({ role: "user", content: [toolBlock] });
      }
    }
  }

  const res = await fetch(`${config.baseUrl}/messages`, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 4096,
      system: systemPrompt,
      messages: wireMessages,
      tools: [
        {
          name: "shell",
          description: SHELL_TOOL_DESCRIPTION,
          input_schema: {
            type: "object",
            properties: {
              command: { type: "string", description: "Shell command to execute" },
              timeout_seconds: {
                type: "number",
                description: "Optional command timeout in seconds (default 60, max 600)",
              },
            },
            required: ["command"],
          },
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic API error (${res.status}): ${errText.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    content?: Array<{
      type: string;
      text?: string;
      id?: string;
      name?: string;
      input?: { command?: string; timeout_seconds?: number };
    }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };

  const textParts: string[] = [];
  const toolCalls: ProviderToolCall[] = [];

  for (const block of data.content ?? []) {
    if (block.type === "text" && block.text) {
      textParts.push(block.text);
    } else if (block.type === "tool_use" && block.input?.command) {
      toolCalls.push({
        id: block.id || `toolu_${crypto.randomBytes(4).toString("hex")}`,
        command: block.input.command,
        timeoutSeconds: parseTimeout(block.input.timeout_seconds),
      });
    }
  }

  return {
    text: textParts.join("\n").trim(),
    toolCalls,
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
  };
}

// --- 3. Google Gemini GenerateContent API ---
async function callGemini(
  config: ResolvedAgentConfig,
  systemPrompt: string,
  messages: AgentContextMessage[],
  signal?: AbortSignal
): Promise<ProviderTurnResponse> {
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];

  for (const msg of messages) {
    if (msg.role === "user") {
      contents.push({ role: "user", parts: [{ text: msg.content }] });
    } else if (msg.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const tc of msg.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: "shell",
            args: {
              command: tc.command,
              ...(tc.timeoutSeconds ? { timeout_seconds: tc.timeoutSeconds } : {}),
            },
          },
        });
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts });
      }
    } else if (msg.role === "tool") {
      const part = {
        functionResponse: {
          name: "shell",
          response: { output: msg.content },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === "user" && prev.parts.some((p) => "functionResponse" in p)) {
        prev.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
    }
  }

  const endpoint = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      tools: [
        {
          functionDeclarations: [
            {
              name: "shell",
              description: SHELL_TOOL_DESCRIPTION,
              parameters: {
                type: "OBJECT",
                properties: {
                  command: { type: "STRING", description: "Shell command to execute" },
                  timeout_seconds: {
                    type: "NUMBER",
                    description: "Optional command timeout in seconds (default 60, max 600)",
                  },
                },
                required: ["command"],
              },
            },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          functionCall?: {
            name?: string;
            args?: { command?: string; timeout_seconds?: number };
          };
        }>;
      };
    }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const textParts: string[] = [];
  const toolCalls: ProviderToolCall[] = [];

  for (const part of parts) {
    if (part.text) textParts.push(part.text);
    if (part.functionCall?.name === "shell" && part.functionCall.args?.command) {
      toolCalls.push({
        id: `gem_${crypto.randomBytes(4).toString("hex")}`,
        command: part.functionCall.args.command,
        timeoutSeconds: parseTimeout(part.functionCall.args.timeout_seconds),
      });
    }
  }

  return {
    text: textParts.join("\n").trim(),
    toolCalls,
    inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
  };
}

export async function invokeFreehandModel(
  config: ResolvedAgentConfig,
  systemPrompt: string,
  messages: AgentContextMessage[],
  signal?: AbortSignal
): Promise<ProviderTurnResponse> {
  if (
    !config.apiKey &&
    !config.baseUrl.includes("127.0.0.1") &&
    !config.baseUrl.includes("localhost")
  ) {
    throw new Error(
      `No API key configured for ${config.provider}. Open the AI Chat settings gear or add ${config.provider.toUpperCase()}_API_KEY to .env.`
    );
  }

  if (config.provider === "anthropic") {
    return callAnthropic(config, systemPrompt, messages, signal);
  }
  if (config.provider === "openai") {
    return callOpenAI(config, systemPrompt, messages, signal);
  }
  return callGemini(config, systemPrompt, messages, signal);
}

export async function listProviderModels(config: ResolvedAgentConfig): Promise<string[]> {
  const defaults = PROVIDER_DEFAULTS[config.provider].suggestedModels;

  if (config.provider === "antigravity") {
    if (!config.antigravityBinary) return defaults;
    try {
      const { stdout } = await execFileAsync(config.antigravityBinary, ["models"], {
        timeout: 15_000,
        windowsHide: true,
      });
      const live = stdout
        .split(/\r?\n/)
        .map((line) => line.split("\t")[0]?.trim() ?? "")
        .filter((id) => Boolean(id) && !id.includes(" "));
      return live.length > 0 ? live : defaults;
    } catch {
      return defaults;
    }
  }

  const isLocal = config.baseUrl.includes("127.0.0.1") || config.baseUrl.includes("localhost");
  if (!config.apiKey && !isLocal) {
    return defaults;
  }

  try {
    if (config.provider === "gemini") {
      const res = await fetch(
        `${config.baseUrl}/models?key=${encodeURIComponent(config.apiKey)}&pageSize=100`
      );
      if (!res.ok) return defaults;
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const live = (data.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => (m.name ?? "").replace(/^models\//, ""))
        .filter((name) => name.startsWith("gemini-"));
      return live.length > 0 ? [...new Set([...defaults.filter((d) => live.includes(d)), ...live])] : defaults;
    }

    if (config.provider === "anthropic") {
      const res = await fetch(`${config.baseUrl}/models`, {
        headers: {
          "x-api-key": config.apiKey,
          "anthropic-version": "2023-06-01",
        },
      });
      if (!res.ok) return defaults;
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const live = (data.data ?? []).map((m) => m.id ?? "").filter(Boolean);
      return live.length > 0 ? live : defaults;
    }

    const headers: Record<string, string> = {};
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await fetch(`${config.baseUrl}/models`, { headers });
    if (!res.ok) return defaults;
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const live = (data.data ?? [])
      .map((m) => m.id ?? "")
      .filter((id) => Boolean(id) && !/embedding|whisper|tts|moderation|dall-e|image/i.test(id));
    return live.length > 0 ? live : defaults;
  } catch {
    return defaults;
  }
}
