import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AgentContextFile,
  AgentContextMessage,
  AgentMeter,
  AgentStreamEvent,
  AgentToolCallRecord,
  HealthResponse,
} from "@firstdraft/shared";
import { resolveAgentConfig, type ResolvedAgentConfig } from "./freehandConfig.js";
import type { ProjectManager } from "./projectManager.js";
import { invokeFreehandModel } from "./freehandProviders.js";

const execFileAsync = promisify(execFile);

const MAX_TOOL_OUTPUT_CHARS = 24_000;
const MAX_AGENT_ROUNDS = 24;

export function buildFreehandSystemPrompt(options: {
  projectDir: string;
  shellKind: "bash" | "powershell";
  contextFileRelative: string;
}): string {
  // Minimalist Freehand prompt (~175 words): describes runtime, single shell tool, editable memory file, and meter.
  return [
    `You are an autonomous research and coding agent inside FirstDraft, working directly in the active scientific manuscript project.`,
    ``,
    `Runtime:`,
    `- Working directory: ${options.projectDir}`,
    `- Shell: ${options.shellKind} (your single tool is \`shell\`, accepting \`command\` and optional \`timeout_seconds\`).`,
    `- Available on PATH: Rscript, quarto, python, uv, pdflatex, bibtex, git, and standard CLI tools.`,
    `- All manuscript files (.qmd, R/, scripts, data, figures, references.bib) live inside this project directory. Keep all created files, downloaded data, and scripts inside the project directory.`,
    `- To verify or update the rendered manuscript PDF, run \`quarto render MainText.qmd --to pdf\` (or \`--to typst\` for fast drafts).`,
    ``,
    `Self-managed memory:`,
    `- Your conversation history is persisted at \`${options.contextFileRelative}\` and reloaded before every turn.`,
    `- You may inspect or edit \`${options.contextFileRelative}\` via \`shell\` to prune large stale command outputs whenever context grows.`,
    ``,
    `Meter:`,
    `- Every tool result appends a \`[meter: ...]\` line reporting turns, elapsed time, context usage, tokens, and estimated cost.`,
  ].join("\n");
}

export function estimateContextTokens(messages: AgentContextMessage[]): number {
  const serialized = JSON.stringify(messages);
  return Math.ceil(serialized.length / 4);
}

export function estimateCostUsd(
  provider: ResolvedAgentConfig["provider"],
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const lower = model.toLowerCase();
  let inPerM = 2.0;
  let outPerM = 8.0;

  if (lower.includes("flash") || lower.includes("hydrogen") || lower.includes("haiku") || lower.includes("luna")) {
    inPerM = 0.4;
    outPerM = 2.0;
  } else if (lower.includes("carbon") || lower.includes("astra") || lower.includes("fable") || lower.includes("opus")) {
    inPerM = 10.0;
    outPerM = 40.0;
  } else if (lower.includes("neon") || lower.includes("argon") || lower.includes("sonnet") || lower.includes("sol")) {
    inPerM = 2.5;
    outPerM = 12.0;
  }

  return Number(((inputTokens * inPerM + outputTokens * outPerM) / 1_000_000).toFixed(4));
}

export function formatMeterLine(meter: AgentMeter): string {
  const secs = (meter.elapsedMs / 1000).toFixed(1);
  const ctxK = (meter.contextTokensEstimate / 1000).toFixed(1);
  const winK = Math.round(meter.contextWindowTokens / 1000);
  return `[meter: turn=${meter.turns} | elapsed=${secs}s | context≈${ctxK}k/${winK}k (${meter.contextPercent.toFixed(1)}%) | tokens_in=${meter.inputTokens} tokens_out=${meter.outputTokens} | est_cost=$${meter.estimatedCostUsd.toFixed(4)}]`;
}

function truncateOutput(text: string): string {
  if (text.length <= MAX_TOOL_OUTPUT_CHARS) return text;
  const half = Math.floor(MAX_TOOL_OUTPUT_CHARS / 2);
  return `${text.slice(0, half)}\n\n... [truncated ${text.length - MAX_TOOL_OUTPUT_CHARS} chars] ...\n\n${text.slice(-half)}`;
}

function formatAgyToolLabel(
  toolName: string,
  params: Record<string, unknown> | undefined,
  projectDir: string
): string {
  const shortenPath = (raw: unknown): string => {
    if (typeof raw !== "string" || !raw.trim()) return "";
    const normalized = raw.trim();
    const rel = path.relative(projectDir, normalized);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return rel.replace(/\\/g, "/");
    }
    return path.basename(normalized);
  };

  if (toolName === "run_command") {
    const cmd = params?.CommandLine ?? params?.command;
    if (typeof cmd === "string" && cmd.trim()) {
      return cmd.trim();
    }
  }

  if (
    toolName === "view_file" ||
    toolName === "read_file" ||
    toolName === "write_to_file" ||
    toolName === "replace_file_content" ||
    toolName === "multi_replace_file_content" ||
    toolName === "sed_file"
  ) {
    const target = shortenPath(
      params?.TargetFile ?? params?.AbsolutePath ?? params?.Path ?? params?.path
    );
    const verb =
      toolName === "view_file" || toolName === "read_file"
        ? "read"
        : toolName === "write_to_file"
          ? "write"
          : "edit";
    return target ? `${verb}: ${target}` : verb;
  }

  if (toolName === "list_dir" || toolName === "find_by_name") {
    const dir = shortenPath(params?.DirectoryPath ?? params?.SearchDirectory);
    return dir ? `${toolName}: ${dir}` : toolName;
  }

  if (toolName === "grep_search" || toolName === "search_web") {
    const q = params?.Query ?? params?.query;
    if (typeof q === "string" && q.trim()) {
      return `${toolName}: ${q.trim()}`;
    }
  }

  return toolName.replace(/_/g, " ");
}

function snapshotPdfMtimes(projectDir: string): Map<string, number> {
  const out = new Map<string, number>();
  try {
    for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) {
        const stat = fs.statSync(path.join(projectDir, entry.name));
        out.set(entry.name, stat.mtimeMs);
      }
    }
  } catch {
    // Ignore
  }
  return out;
}

export class FreehandHarness {
  private readonly projectManager: ProjectManager;
  private cachedShell: { kind: "bash" | "powershell"; bin: string } | null = null;
  private activeAbort: AbortController | null = null;

  constructor(projectManager: ProjectManager) {
    this.projectManager = projectManager;
  }

  public async detectShell(): Promise<{ kind: "bash" | "powershell"; bin: string }> {
    if (this.cachedShell) return this.cachedShell;

    if (process.platform !== "win32") {
      this.cachedShell = { kind: "bash", bin: "/bin/bash" };
      return this.cachedShell;
    }

    const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
    if (fs.existsSync(gitBash)) {
      try {
        await execFileAsync(gitBash, ["-c", "echo ok"], { timeout: 4_000, windowsHide: true });
        this.cachedShell = { kind: "bash", bin: gitBash };
        return this.cachedShell;
      } catch {
        // Fallback to PowerShell when msys bash is blocked (e.g. restricted sandbox)
      }
    }

    this.cachedShell = { kind: "powershell", bin: "powershell.exe" };
    return this.cachedShell;
  }

  public getContextFilePath(projectDir: string): string {
    return path.join(projectDir, ".firstdraft", "agent-context.json");
  }

  public async loadContext(projectDir: string): Promise<AgentContextFile> {
    const config = resolveAgentConfig();
    const ctxPath = this.getContextFilePath(projectDir);
    const now = new Date().toISOString();

    if (fs.existsSync(ctxPath)) {
      try {
        const parsed = JSON.parse(await fsp.readFile(ctxPath, "utf8")) as Partial<AgentContextFile>;
        const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
        const ctxTokens = estimateContextTokens(messages);
        const win = parsed.meter?.contextWindowTokens ?? config.contextWindowTokens;
        return {
          version: 1,
          projectDir,
          createdAt: parsed.createdAt ?? now,
          updatedAt: parsed.updatedAt ?? now,
          antigravityConversationId: parsed.antigravityConversationId ?? null,
          messages,
          meter: {
            turns: parsed.meter?.turns ?? 0,
            elapsedMs: parsed.meter?.elapsedMs ?? 0,
            inputTokens: parsed.meter?.inputTokens ?? 0,
            outputTokens: parsed.meter?.outputTokens ?? 0,
            contextTokensEstimate: ctxTokens,
            contextWindowTokens: win,
            contextPercent: Number(((ctxTokens / win) * 100).toFixed(2)),
            estimatedCostUsd: parsed.meter?.estimatedCostUsd ?? 0,
          },
        };
      } catch {
        // Fall through to fresh context if corrupted
      }
    }

    return {
      version: 1,
      projectDir,
      createdAt: now,
      updatedAt: now,
      antigravityConversationId: null,
      messages: [],
      meter: {
        turns: 0,
        elapsedMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        contextTokensEstimate: 0,
        contextWindowTokens: config.contextWindowTokens,
        contextPercent: 0,
        estimatedCostUsd: 0,
      },
    };
  }

  public async saveContext(ctx: AgentContextFile): Promise<void> {
    const ctxPath = this.getContextFilePath(ctx.projectDir);
    await fsp.mkdir(path.dirname(ctxPath), { recursive: true });
    ctx.updatedAt = new Date().toISOString();
    ctx.meter.contextTokensEstimate = estimateContextTokens(ctx.messages);
    ctx.meter.contextPercent = Number(
      ((ctx.meter.contextTokensEstimate / ctx.meter.contextWindowTokens) * 100).toFixed(2)
    );
    await fsp.writeFile(ctxPath, `${JSON.stringify(ctx, null, 2)}\n`, "utf8");
  }

  public async clearContext(projectDir: string): Promise<AgentContextFile> {
    const ctxPath = this.getContextFilePath(projectDir);
    try {
      await fsp.unlink(ctxPath);
    } catch {
      // Ignore missing file
    }
    const fresh = await this.loadContext(projectDir);
    await this.saveContext(fresh);
    return fresh;
  }

  public abortActiveRun(): boolean {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
      return true;
    }
    return false;
  }

  private buildShellEnv(toolchains: HealthResponse["toolchains"]): NodeJS.ProcessEnv {
    const extraDirs: string[] = [];
    for (const info of [
      toolchains.quarto,
      toolchains.r,
      toolchains.latex,
      toolchains.python,
      toolchains.uv,
    ]) {
      if (info.path && fs.existsSync(info.path)) {
        const dir = path.dirname(info.path);
        if (!extraDirs.includes(dir)) extraDirs.push(dir);
      }
    }
    const currentPath = process.env.PATH ?? process.env.Path ?? "";
    const mergedPath =
      extraDirs.length > 0
        ? `${extraDirs.join(path.delimiter)}${path.delimiter}${currentPath}`
        : currentPath;
    return {
      ...process.env,
      PATH: mergedPath,
      Path: mergedPath,
    };
  }

  public async executeShell(
    projectDir: string,
    command: string,
    timeoutSeconds = 60,
    signal?: AbortSignal
  ): Promise<{
    ok: boolean;
    exitCode: number | null;
    stdout: string;
    stderr: string;
    durationMs: number;
    pdfUpdated: string | null;
  }> {
    const start = performance.now();
    const shell = await this.detectShell();
    const toolchains = await this.projectManager.getExecutor().detectToolchains();
    const env = this.buildShellEnv(toolchains);
    const timeoutMs = Math.max(1_000, Math.min(600_000, Math.round(timeoutSeconds * 1000)));
    const pdfBefore = snapshotPdfMtimes(projectDir);

    const args =
      shell.kind === "bash"
        ? ["-c", command]
        : ["-NoProfile", "-NonInteractive", "-Command", command];

    return new Promise((resolve) => {
      const child = spawn(shell.bin, args, {
        cwd: projectDir,
        env,
        windowsHide: true,
      });

      let stdout = "";
      let stderr = "";
      let settled = false;
      let timedOut = false;

      const finish = (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);

        const pdfAfter = snapshotPdfMtimes(projectDir);
        let pdfUpdated: string | null = null;
        for (const [name, mtime] of pdfAfter.entries()) {
          const prev = pdfBefore.get(name);
          if (prev === undefined || mtime > prev) {
            pdfUpdated = name;
            break;
          }
        }

        const outTrimmed = truncateOutput(stdout.trim());
        let errTrimmed = truncateOutput(stderr.trim());
        if (timedOut) {
          errTrimmed = `${errTrimmed}\n[Command timed out after ${timeoutSeconds}s]`.trim();
        }

        resolve({
          ok: exitCode === 0 && !timedOut,
          exitCode,
          stdout: outTrimmed,
          stderr: errTrimmed,
          durationMs: Math.round(performance.now() - start),
          pdfUpdated,
        });
      };

      const onAbort = () => {
        child.kill("SIGTERM");
        stderr += "\n[Aborted by user]";
        finish(-1);
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
      }, timeoutMs);

      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < MAX_TOOL_OUTPUT_CHARS * 2) {
          stdout += chunk.toString("utf8");
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < MAX_TOOL_OUTPUT_CHARS * 2) {
          stderr += chunk.toString("utf8");
        }
      });

      child.on("error", (err) => {
        stderr += `\n${err.message}`;
        finish(1);
      });

      child.on("close", (code) => {
        finish(code);
      });
    });
  }

  private async runAntigravityTurn(
    userPrompt: string,
    ctx: AgentContextFile,
    config: ResolvedAgentConfig,
    projectDir: string,
    emit: (event: AgentStreamEvent) => void,
    abortController: AbortController
  ): Promise<AgentContextFile> {
    if (!config.antigravityBinary) {
      throw new Error(
        "Antigravity CLI (agy) was not found. Install it via `irm https://antigravity.google/cli/install.ps1 | iex` and restart FirstDraft."
      );
    }

    const toolchains = await this.projectManager.getExecutor().detectToolchains();
    const env = this.buildShellEnv(toolchains);
    const pdfBefore = snapshotPdfMtimes(projectDir);
    const start = performance.now();

    const effectivePrompt = ctx.antigravityConversationId
      ? userPrompt
      : [
          `[FirstDraft Project Context: Working directory is ${projectDir}. Keep all files, scripts, and downloaded data inside this project folder. Rscript, quarto, python, uv, pdflatex, and git are on PATH. Run \`quarto render MainText.qmd --to pdf\` when compiling the manuscript.]`,
          ``,
          userPrompt,
        ].join("\n");

    const args = [
      "-p",
      effectivePrompt,
      "--output-format",
      "stream-json",
      "--dangerously-skip-permissions",
    ];
    if (config.model) {
      args.push("--model", config.model);
    }
    if (ctx.antigravityConversationId) {
      args.push("--conversation", ctx.antigravityConversationId);
    }

    const agyBin = config.antigravityBinary;

    return new Promise((resolve, reject) => {
      const child = spawn(agyBin, args, {
        cwd: projectDir,
        env,
        windowsHide: true,
      });

      let ndjsonBuf = "";
      let stderrBuf = "";
      let responseText = "";
      let finalResponseFromResult = "";
      const stepCalls = new Map<number, AgentToolCallRecord>();
      let settled = false;

      const checkPdfDelta = (): string | null => {
        const pdfAfter = snapshotPdfMtimes(projectDir);
        for (const [name, mtime] of pdfAfter.entries()) {
          const prev = pdfBefore.get(name);
          if (prev === undefined || mtime > prev) {
            pdfBefore.set(name, mtime);
            return name;
          }
        }
        return null;
      };

      const onAbort = () => {
        child.kill("SIGTERM");
        stderrBuf += "\n[Stopped by user]";
      };

      if (abortController.signal.aborted) {
        onAbort();
      } else {
        abortController.signal.addEventListener("abort", onAbort, { once: true });
      }

      const handleEventLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) return;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }

        const convId =
          typeof parsed.conversation_id === "string" ? parsed.conversation_id : undefined;
        if (convId) {
          ctx.antigravityConversationId = convId;
        }

        if (parsed.event === "init") {
          ctx.meter.turns += 1;
          emit({ type: "turn_start", turn: ctx.meter.turns });
          return;
        }

        if (parsed.event === "step_update" && typeof parsed.step_update === "object" && parsed.step_update) {
          const su = parsed.step_update as {
            conversation_id?: string;
            step_index?: number;
            state?: string;
            step_type?: string;
            text_delta?: string;
            summary?: string;
            tool_name?: string;
            command?: string;
            output?: string;
            duration_seconds?: number;
            tool_info?: {
              name?: string;
              parameters?: Record<string, unknown>;
              output?: string;
              error?: string;
            };
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              total_tokens?: number;
            };
          };

          if (su.conversation_id) {
            ctx.antigravityConversationId = su.conversation_id;
          }

          if (su.step_type === "agent_response") {
            if (su.text_delta) {
              responseText += su.text_delta;
            }
          } else if (su.step_type && su.step_type !== "user_input") {
            const idx = su.step_index ?? stepCalls.size + 1;
            const existing = stepCalls.get(idx);
            const toolName = su.tool_info?.name || su.tool_name || su.step_type;
            const label =
              su.command ||
              formatAgyToolLabel(toolName, su.tool_info?.parameters, projectDir) ||
              su.summary ||
              toolName.replace(/_/g, " ");

            if (!existing) {
              const record: AgentToolCallRecord = {
                id: `agy_step_${idx}_${crypto.randomBytes(3).toString("hex")}`,
                name: "shell",
                command: label,
                running: su.state !== "DONE",
              };
              stepCalls.set(idx, record);
              emit({ type: "tool_start", call: record });
            } else if (label && existing.command !== label) {
              existing.command = label;
            }

            if (su.state === "DONE" || su.state === "ERROR") {
              const rec = stepCalls.get(idx);
              if (rec) {
                const rawOutput = su.tool_info?.output ?? su.output ?? "";
                const rawError = su.tool_info?.error ?? "";
                const exitMatch = rawOutput.match(/Command exited with code (\d+)/i);
                const parsedExit = exitMatch?.[1] ? Number.parseInt(exitMatch[1], 10) : 0;

                rec.running = false;
                rec.exitCode = su.state === "ERROR" ? 1 : parsedExit;
                rec.ok = su.state !== "ERROR" && !rawError && parsedExit === 0;
                rec.durationMs = su.duration_seconds
                  ? Math.round(su.duration_seconds * 1000)
                  : undefined;
                if (rawOutput) rec.stdout = truncateOutput(rawOutput.trim());
                if (rawError) rec.stderr = truncateOutput(rawError.trim());
                const pdfUpdated = checkPdfDelta();
                emit({
                  type: "tool_result",
                  call: rec,
                  filesMayHaveChanged: true,
                  pdfUpdated,
                });
              }
            }
          }

          if (su.usage) {
            const inTok = su.usage.input_tokens ?? 0;
            const outTok = su.usage.output_tokens ?? 0;
            ctx.meter.inputTokens = Math.max(ctx.meter.inputTokens, inTok);
            ctx.meter.outputTokens += outTok;
            ctx.meter.contextTokensEstimate = su.usage.total_tokens ?? inTok + outTok;
            ctx.meter.contextPercent = Number(
              ((ctx.meter.contextTokensEstimate / ctx.meter.contextWindowTokens) * 100).toFixed(2)
            );
            ctx.meter.elapsedMs += Math.round(performance.now() - start);
            ctx.meter.estimatedCostUsd = 0; // Included in Google AI Pro / Antigravity login
            emit({ type: "meter", meter: ctx.meter });
          }
          return;
        }

        if (parsed.event === "result" && typeof parsed.result === "object" && parsed.result) {
          const res = parsed.result as {
            conversation_id?: string;
            status?: string;
            response?: string;
            duration_seconds?: number;
            num_turns?: number;
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              total_tokens?: number;
            };
          };
          if (res.conversation_id) ctx.antigravityConversationId = res.conversation_id;
          if (res.response) finalResponseFromResult = res.response;
          if (res.duration_seconds) {
            ctx.meter.elapsedMs += Math.round(res.duration_seconds * 1000);
          }
          if (res.usage) {
            const inTok = res.usage.input_tokens ?? 0;
            const outTok = res.usage.output_tokens ?? 0;
            ctx.meter.inputTokens = Math.max(ctx.meter.inputTokens, inTok);
            ctx.meter.outputTokens = Math.max(ctx.meter.outputTokens, outTok);
            ctx.meter.contextTokensEstimate = res.usage.total_tokens ?? inTok + outTok;
            ctx.meter.contextPercent = Number(
              ((ctx.meter.contextTokensEstimate / ctx.meter.contextWindowTokens) * 100).toFixed(2)
            );
            ctx.meter.estimatedCostUsd = 0;
          }
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        ndjsonBuf += chunk.toString("utf8");
        const lines = ndjsonBuf.split(/\r?\n/);
        ndjsonBuf = lines.pop() ?? "";
        for (const line of lines) {
          handleEventLine(line);
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderrBuf += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        abortController.signal.removeEventListener("abort", onAbort);
        reject(err);
      });

      child.on("close", async (code) => {
        if (settled) return;
        settled = true;
        abortController.signal.removeEventListener("abort", onAbort);
        if (ndjsonBuf.trim()) {
          handleEventLine(ndjsonBuf);
        }

        const finalText = (finalResponseFromResult || responseText).trim();
        const completedCalls = [...stepCalls.values()].map((c) => ({
          ...c,
          running: false,
          ok: c.ok ?? code === 0,
        }));

        if (code !== 0 && !finalText) {
          reject(
            new Error(
              stderrBuf.trim() || `Antigravity CLI exited with code ${code ?? -1}.`
            )
          );
          return;
        }

        const finalPdf = checkPdfDelta();
        if (finalPdf || completedCalls.length > 0) {
          emit({
            type: "tool_result",
            call: completedCalls[completedCalls.length - 1] ?? {
              id: `agy_sync_${Date.now()}`,
              name: "shell",
              command: "Antigravity workspace sync",
              ok: true,
              exitCode: 0,
              durationMs: Math.round(performance.now() - start),
            },
            filesMayHaveChanged: true,
            pdfUpdated: finalPdf,
          });
        }

        if (finalText) {
          emit({ type: "assistant_text", text: finalText });
        }

        ctx.messages.push({
          id: `msg_${crypto.randomBytes(4).toString("hex")}`,
          role: "assistant",
          content: finalText || "(Completed)",
          timestamp: new Date().toISOString(),
          toolCalls: completedCalls.length > 0 ? completedCalls : undefined,
        });

        await this.saveContext(ctx);
        emit({ type: "meter", meter: ctx.meter });
        emit({ type: "done", context: ctx });
        resolve(ctx);
      });
    });
  }

  public async runChatTurn(
    userPrompt: string,
    emit: (event: AgentStreamEvent) => void
  ): Promise<AgentContextFile> {
    const projectDir = this.projectManager.getActiveProjectDir();
    const config = resolveAgentConfig();
    const shell = await this.detectShell();
    const abortController = new AbortController();
    this.activeAbort = abortController;

    try {
      let ctx = await this.loadContext(projectDir);
      ctx.meter.contextWindowTokens = config.contextWindowTokens;

      ctx.messages.push({
        id: `msg_${crypto.randomBytes(4).toString("hex")}`,
        role: "user",
        content: userPrompt,
        timestamp: new Date().toISOString(),
      });
      await this.saveContext(ctx);

      if (config.provider === "antigravity") {
        return await this.runAntigravityTurn(
          userPrompt,
          ctx,
          config,
          projectDir,
          emit,
          abortController
        );
      }

      const systemPrompt = buildFreehandSystemPrompt({
        projectDir,
        shellKind: shell.kind,
        contextFileRelative: ".firstdraft/agent-context.json",
      });

      for (let round = 1; round <= MAX_AGENT_ROUNDS; round += 1) {
        if (abortController.signal.aborted) {
          throw new Error("Stopped by user.");
        }

        // Freehand core invariant: reload editable context file before every turn
        ctx = await this.loadContext(projectDir);
        ctx.meter.turns += 1;
        emit({ type: "turn_start", turn: ctx.meter.turns });

        const modelStart = performance.now();
        const modelRes = await invokeFreehandModel(
          config,
          systemPrompt,
          ctx.messages,
          abortController.signal
        );

        ctx.meter.inputTokens += modelRes.inputTokens;
        ctx.meter.outputTokens += modelRes.outputTokens;
        ctx.meter.elapsedMs += Math.round(performance.now() - modelStart);
        ctx.meter.estimatedCostUsd = estimateCostUsd(
          config.provider,
          config.model,
          ctx.meter.inputTokens,
          ctx.meter.outputTokens
        );

        const toolCallRecords: AgentToolCallRecord[] = modelRes.toolCalls.map((tc) => ({
          id: tc.id,
          name: "shell",
          command: tc.command,
          timeoutSeconds: tc.timeoutSeconds,
          running: true,
        }));

        if (modelRes.text) {
          emit({ type: "assistant_text", text: modelRes.text });
        }

        ctx.messages.push({
          id: `msg_${crypto.randomBytes(4).toString("hex")}`,
          role: "assistant",
          content: modelRes.text,
          timestamp: new Date().toISOString(),
          toolCalls: toolCallRecords.length > 0 ? toolCallRecords : undefined,
        });
        await this.saveContext(ctx);
        emit({ type: "meter", meter: ctx.meter });

        if (toolCallRecords.length === 0) {
          break;
        }

        for (const call of toolCallRecords) {
          emit({ type: "tool_start", call });

          const execRes = await this.executeShell(
            projectDir,
            call.command,
            call.timeoutSeconds ?? 60,
            abortController.signal
          );

          call.running = false;
          call.ok = execRes.ok;
          call.exitCode = execRes.exitCode;
          call.stdout = execRes.stdout;
          call.stderr = execRes.stderr;
          call.durationMs = execRes.durationMs;

          // Reload context in case the shell command itself pruned .firstdraft/agent-context.json
          ctx = await this.loadContext(projectDir);
          ctx.meter.elapsedMs += execRes.durationMs;
          ctx.meter.contextTokensEstimate = estimateContextTokens(ctx.messages);
          ctx.meter.contextPercent = Number(
            ((ctx.meter.contextTokensEstimate / ctx.meter.contextWindowTokens) * 100).toFixed(2)
          );

          const meterLine = formatMeterLine(ctx.meter);
          const formattedOutput = [
            `exit_code: ${execRes.exitCode ?? -1} (${execRes.durationMs}ms)`,
            execRes.stdout ? `stdout:\n${execRes.stdout}` : "",
            execRes.stderr ? `stderr:\n${execRes.stderr}` : "",
            meterLine,
          ]
            .filter(Boolean)
            .join("\n\n");

          ctx.messages.push({
            id: `tool_${crypto.randomBytes(4).toString("hex")}`,
            role: "tool",
            toolCallId: call.id,
            command: call.command,
            exitCode: execRes.exitCode,
            durationMs: execRes.durationMs,
            content: formattedOutput,
            timestamp: new Date().toISOString(),
          });

          await this.saveContext(ctx);
          emit({
            type: "tool_result",
            call,
            filesMayHaveChanged: true,
            pdfUpdated: execRes.pdfUpdated,
          });
          emit({ type: "meter", meter: ctx.meter });
        }
      }

      emit({ type: "done", context: ctx });
      return ctx;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Agent execution failed";
      emit({ type: "error", message });
      return this.loadContext(projectDir);
    } finally {
      if (this.activeAbort === abortController) {
        this.activeAbort = null;
      }
    }
  }
}
