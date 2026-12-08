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
} from "@vellum/shared";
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
    `You are an autonomous research and coding agent inside Vellum, working directly in the active scientific manuscript project.`,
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
    return path.join(projectDir, ".vellum", "agent-context.json");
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

      const systemPrompt = buildFreehandSystemPrompt({
        projectDir,
        shellKind: shell.kind,
        contextFileRelative: ".vellum/agent-context.json",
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

          // Reload context in case the shell command itself pruned .vellum/agent-context.json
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
