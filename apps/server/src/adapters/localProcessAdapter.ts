import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  ExecutionAdapter,
  HealthResponse,
  RenderFormat,
  RenderResult,
  SmokeRuntime,
  SmokeTestResult,
  ToolchainInfo,
  ToolchainSource,
} from "@firstdraft/shared";
import type { ResolvedServerConfig } from "../config.js";

const execFileAsync = promisify(execFile);

interface ExecOutcome {
  ok: boolean;
  stdout: string;
  stderr: string;
}

async function runCommand(
  binary: string,
  args: string[],
  options?: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv }
): Promise<ExecOutcome> {
  try {
    const { stdout, stderr } = await execFileAsync(binary, args, {
      cwd: options?.cwd,
      env: options?.env ?? process.env,
      timeout: options?.timeoutMs ?? 10_000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    return {
      ok: true,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
    };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (err.stdout ?? "").trim(),
      stderr: (err.stderr ?? err.message ?? "Command failed").trim(),
    };
  }
}

function fileExists(candidate: string | null | undefined): candidate is string {
  if (!candidate) return false;
  try {
    return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function findInPath(commandNames: string[]): string | null {
  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)
      : [""];

  for (const dir of dirs) {
    for (const cmd of commandNames) {
      const hasExt = path.extname(cmd).length > 0;
      const candidates = hasExt ? [path.join(dir, cmd)] : exts.map((ext) => path.join(dir, `${cmd}${ext}`));
      for (const candidate of candidates) {
        if (fileExists(candidate)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

function compareVersionNamesDesc(a: string, b: string): number {
  const pa = a.replace(/^R-/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^R-/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function extractFirstLine(text: string): string | null {
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  return line ?? null;
}

function discoverRscriptCandidates(): string[] {
  if (process.platform !== "win32") {
    return ["/usr/local/bin/Rscript", "/opt/homebrew/bin/Rscript", "/usr/bin/Rscript"];
  }

  const candidates: string[] = [];
  const rRoot = "C:\\Program Files\\R";
  try {
    if (fs.existsSync(rRoot)) {
      const dirs = fs
        .readdirSync(rRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort(compareVersionNamesDesc);
      for (const dir of dirs) {
        candidates.push(path.join(rRoot, dir, "bin", "Rscript.exe"));
        candidates.push(path.join(rRoot, dir, "bin", "x64", "Rscript.exe"));
      }
    }
  } catch {
    // Ignore permission errors probing Program Files
  }
  return candidates;
}

function discoverQuartoCandidates(): string[] {
  if (process.platform !== "win32") {
    return ["/usr/local/bin/quarto", "/opt/homebrew/bin/quarto", "/Applications/quarto/bin/quarto"];
  }
  const localAppData = process.env.LOCALAPPDATA ?? "";
  return [
    "C:\\Program Files\\Quarto\\bin\\quarto.exe",
    "C:\\Program Files\\RStudio\\resources\\app\\bin\\quarto\\bin\\quarto.exe",
    localAppData ? path.join(localAppData, "Programs", "Quarto", "bin", "quarto.exe") : "",
  ].filter(Boolean);
}

function discoverUvCandidates(): string[] {
  const home = os.homedir();
  if (process.platform !== "win32") {
    return [path.join(home, ".local", "bin", "uv"), path.join(home, ".cargo", "bin", "uv")];
  }
  return [
    path.join(home, ".local", "bin", "uv.exe"),
    path.join(home, ".cargo", "bin", "uv.exe"),
  ];
}

function discoverPythonCandidates(): string[] {
  if (process.platform !== "win32") {
    return ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"];
  }
  const candidates: string[] = [];
  const localAppData = process.env.LOCALAPPDATA ?? "";
  if (localAppData) {
    const pyRoot = path.join(localAppData, "Programs", "Python");
    try {
      if (fs.existsSync(pyRoot)) {
        const dirs = fs
          .readdirSync(pyRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort()
          .reverse();
        for (const dir of dirs) {
          candidates.push(path.join(pyRoot, dir, "python.exe"));
        }
      }
    } catch {
      // Ignore inaccessible dirs
    }
  }
  return candidates;
}

function discoverLatexCandidates(): string[] {
  if (process.platform !== "win32") {
    const home = os.homedir();
    return [
      path.join(home, "Library", "TinyTeX", "bin", "universal-darwin", "xelatex"),
      path.join(home, ".TinyTeX", "bin", "x86_64-linux", "xelatex"),
      "/Library/TeX/texbin/xelatex",
      "/usr/bin/xelatex",
    ];
  }
  const appData = process.env.APPDATA ?? "";
  const localAppData = process.env.LOCALAPPDATA ?? "";
  return [
    appData ? path.join(appData, "TinyTeX", "bin", "windows", "xelatex.exe") : "",
    appData ? path.join(appData, "TinyTeX", "bin", "windows", "pdflatex.exe") : "",
    appData ? path.join(appData, "TinyTeX", "bin", "win32", "xelatex.exe") : "",
    localAppData ? path.join(localAppData, "TinyTeX", "bin", "windows", "xelatex.exe") : "",
    "C:\\TinyTeX\\bin\\windows\\xelatex.exe",
  ].filter(Boolean);
}

interface Candidate {
  path: string;
  source: ToolchainSource;
}

function collectCandidates(
  overridePath: string | null | undefined,
  envVarName: string,
  pathNames: string[],
  autodetectPaths: string[]
): Candidate[] {
  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  const push = (candidatePath: string | null | undefined, source: ToolchainSource) => {
    if (!candidatePath) return;
    const key = candidatePath.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ path: candidatePath, source });
  };

  if (overridePath) {
    const source: ToolchainSource = process.env[envVarName] ? "env" : "config";
    push(overridePath, source);
  }

  const fromPath = findInPath(pathNames);
  if (fromPath) {
    push(fromPath, "path");
  }

  for (const detected of autodetectPaths) {
    if (fileExists(detected)) {
      push(detected, "autodetect");
    }
  }

  return candidates;
}

export class LocalProcessAdapter implements ExecutionAdapter {
  private readonly config: ResolvedServerConfig;
  private cachedToolchains: HealthResponse["toolchains"] | null = null;
  private renderRevision = 0;

  constructor(config: ResolvedServerConfig) {
    this.config = config;
  }

  public async detectToolchains(forceRefresh = false): Promise<HealthResponse["toolchains"]> {
    if (this.cachedToolchains && !forceRefresh) {
      return this.cachedToolchains;
    }

    const [r, quarto, uv] = await Promise.all([
      this.detectR(),
      this.detectQuarto(),
      this.detectUv(),
    ]);

    const [python, latex] = await Promise.all([
      this.detectPython(uv),
      this.detectLatex(quarto),
    ]);

    this.cachedToolchains = { r, quarto, python, uv, latex };
    return this.cachedToolchains;
  }

  private async detectR(): Promise<ToolchainInfo> {
    const candidates = collectCandidates(
      this.config.toolchains.rscript,
      "FIRSTDRAFT_RSCRIPT",
      ["Rscript"],
      discoverRscriptCandidates()
    );

    for (const candidate of candidates) {
      const res = await runCommand(candidate.path, ["--version"]);
      const versionLine = extractFirstLine(res.stdout || res.stderr);
      if (res.ok && versionLine) {
        return {
          name: "Rscript",
          available: true,
          path: candidate.path,
          version: versionLine,
          source: candidate.source,
        };
      }
    }

    return {
      name: "Rscript",
      available: false,
      path: null,
      version: null,
      source: "missing",
      notes: "Install R or set FIRSTDRAFT_RSCRIPT in firstdraft.config.json.",
    };
  }

  private async detectQuarto(): Promise<ToolchainInfo> {
    const candidates = collectCandidates(
      this.config.toolchains.quarto,
      "FIRSTDRAFT_QUARTO",
      ["quarto"],
      discoverQuartoCandidates()
    );

    for (const candidate of candidates) {
      const res = await runCommand(candidate.path, ["--version"]);
      const versionLine = extractFirstLine(res.stdout || res.stderr);
      if (res.ok && versionLine) {
        return {
          name: "Quarto",
          available: true,
          path: candidate.path,
          version: versionLine,
          source: candidate.source,
        };
      }
    }

    return {
      name: "Quarto",
      available: false,
      path: null,
      version: null,
      source: "missing",
      notes: "Install Quarto CLI or set FIRSTDRAFT_QUARTO in firstdraft.config.json.",
    };
  }

  private async detectUv(): Promise<ToolchainInfo> {
    const candidates = collectCandidates(
      this.config.toolchains.uv,
      "FIRSTDRAFT_UV",
      ["uv"],
      discoverUvCandidates()
    );

    for (const candidate of candidates) {
      const res = await runCommand(candidate.path, ["--version"]);
      const versionLine = extractFirstLine(res.stdout || res.stderr);
      if (res.ok && versionLine) {
        return {
          name: "uv",
          available: true,
          path: candidate.path,
          version: versionLine,
          source: candidate.source,
        };
      }
    }

    return {
      name: "uv",
      available: false,
      path: null,
      version: null,
      source: "missing",
      notes: "Optional fast Python package & runtime manager.",
    };
  }

  private async detectPython(uv: ToolchainInfo): Promise<ToolchainInfo> {
    const candidates = collectCandidates(
      this.config.toolchains.python,
      "FIRSTDRAFT_PYTHON",
      ["python3", "python"],
      discoverPythonCandidates()
    );

    for (const candidate of candidates) {
      // Skip WindowsApps alias stubs unless they actually execute Python
      const res = await runCommand(candidate.path, ["--version"]);
      const versionLine = extractFirstLine(res.stdout || res.stderr);
      if (res.ok && versionLine && /^Python\s+\d+/i.test(versionLine)) {
        return {
          name: "Python",
          available: true,
          path: candidate.path,
          version: versionLine,
          source: candidate.source,
        };
      }
    }

    // Fallback: check if `uv` can locate a managed/installed Python
    if (uv.available && uv.path) {
      const found = await runCommand(uv.path, ["python", "find"]);
      const pyPath = extractFirstLine(found.stdout);
      if (found.ok && pyPath && fileExists(pyPath)) {
        const ver = await runCommand(pyPath, ["--version"]);
        const versionLine = extractFirstLine(ver.stdout || ver.stderr);
        if (ver.ok && versionLine) {
          return {
            name: "Python",
            available: true,
            path: pyPath,
            version: versionLine,
            source: "autodetect",
            notes: "Resolved via uv python find",
          };
        }
      }
    }

    return {
      name: "Python",
      available: false,
      path: null,
      version: null,
      source: "missing",
      notes: uv.available
        ? "Run `uv python install 3.12` to enable Python execution."
        : "Install Python 3 or uv to enable Python execution.",
    };
  }

  private async detectLatex(quarto: ToolchainInfo): Promise<ToolchainInfo> {
    const candidates = collectCandidates(
      this.config.toolchains.latex,
      "FIRSTDRAFT_LATEX",
      ["xelatex", "pdflatex"],
      discoverLatexCandidates()
    );

    for (const candidate of candidates) {
      const res = await runCommand(candidate.path, ["--version"]);
      const versionLine = extractFirstLine(res.stdout || res.stderr);
      if (res.ok && versionLine) {
        return {
          name: "TinyTeX / LaTeX",
          available: true,
          path: candidate.path,
          version: versionLine,
          source: candidate.source,
        };
      }
    }

    // Fallback: ask Quarto if TinyTeX is registered externally
    if (quarto.available && quarto.path) {
      const res = await runCommand(quarto.path, ["tools"], { timeoutMs: 15_000 });
      const combined = `${res.stdout}\n${res.stderr}`;
      const match = combined.match(/tinytex\s+(Installed|External Installation)[^\r\n]*/i);
      if (res.ok && match) {
        return {
          name: "TinyTeX / LaTeX",
          available: true,
          path: "Managed via Quarto / TinyTeX",
          version: match[1] ?? "TinyTeX",
          source: "autodetect",
          notes: "Detected via `quarto tools`",
        };
      }
    }

    return {
      name: "TinyTeX / LaTeX",
      available: false,
      path: null,
      version: null,
      source: "missing",
      notes: "Run `quarto install tinytex` for LaTeX PDF compilation (Typst still works out of the box).",
    };
  }

  public async runSmokeTest(runtime: SmokeRuntime): Promise<SmokeTestResult> {
    const start = performance.now();

    if (runtime === "r") {
      const rToolchain = await this.detectR();
      if (!rToolchain.available || !rToolchain.path) {
        return {
          runtime: "r",
          ok: false,
          command: "Rscript",
          stdout: "",
          stderr: rToolchain.notes ?? "Rscript not found",
          durationMs: Math.round(performance.now() - start),
        };
      }
      const code =
        'cat("Hello from FirstDraft (R)!\\n"); vals <- c(10, 20, 30, 40); cat(sprintf("Mean value: %.1f\\n", mean(vals)))';
      const outcome = await runCommand(rToolchain.path, ["-e", code], {
        cwd: this.config.projectDir,
        timeoutMs: 15_000,
      });
      return {
        runtime: "r",
        ok: outcome.ok,
        command: `${rToolchain.path} -e '...'`,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        durationMs: Math.round(performance.now() - start),
      };
    }

    // Python parity smoke test
    const uvToolchain = await this.detectUv();
    const pythonToolchain = await this.detectPython(uvToolchain);
    const pyCode =
      'print("Hello from FirstDraft (Python)!"); vals = [10, 20, 30, 40]; print(f"Mean value: {sum(vals)/len(vals):.1f}")';

    if (pythonToolchain.available && pythonToolchain.path) {
      const outcome = await runCommand(pythonToolchain.path, ["-c", pyCode], {
        cwd: this.config.projectDir,
        timeoutMs: 15_000,
      });
      return {
        runtime: "python",
        ok: outcome.ok,
        command: `${pythonToolchain.path} -c '...'`,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        durationMs: Math.round(performance.now() - start),
      };
    }

    if (uvToolchain.available && uvToolchain.path) {
      const outcome = await runCommand(
        uvToolchain.path,
        ["run", "--no-project", "python", "-c", pyCode],
        { cwd: this.config.projectDir, timeoutMs: 25_000 }
      );
      return {
        runtime: "python",
        ok: outcome.ok,
        command: `${uvToolchain.path} run --no-project python -c '...'`,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        durationMs: Math.round(performance.now() - start),
      };
    }

    return {
      runtime: "python",
      ok: false,
      command: "python",
      stdout: "",
      stderr: pythonToolchain.notes ?? "Python not found",
      durationMs: Math.round(performance.now() - start),
    };
  }

  private buildExecutionEnv(toolchains: HealthResponse["toolchains"]): NodeJS.ProcessEnv {
    const extraDirs: string[] = [];
    const candidates = [
      toolchains.quarto.path,
      toolchains.r.path,
      toolchains.latex.path,
      toolchains.python.path,
      toolchains.uv.path,
    ];

    for (const binPath of candidates) {
      if (binPath && fileExists(binPath)) {
        const dir = path.dirname(binPath);
        if (!extraDirs.includes(dir)) {
          extraDirs.push(dir);
        }
      }
    }

    const currentPath = process.env.PATH ?? process.env.Path ?? "";
    const mergedPath =
      extraDirs.length > 0 ? `${extraDirs.join(path.delimiter)}${path.delimiter}${currentPath}` : currentPath;

    return {
      ...process.env,
      PATH: mergedPath,
      Path: mergedPath,
    };
  }

  public async renderDocument(options: {
    file: string;
    format: RenderFormat;
  }): Promise<RenderResult> {
    const start = performance.now();
    const { file, format } = options;
    const normalizedRel = file.replace(/\\/g, "/").replace(/^\/+/, "");
    const resolvedInput = path.resolve(this.config.projectDir, normalizedRel);
    const relativeCheck = path.relative(this.config.projectDir, resolvedInput);

    if (relativeCheck.startsWith("..") || path.isAbsolute(relativeCheck)) {
      return {
        ok: false,
        file: normalizedRel,
        format,
        outputFile: null,
        outputUrl: null,
        revision: this.renderRevision,
        durationMs: Math.round(performance.now() - start),
        command: "",
        stdout: "",
        stderr: `Refusing to render file outside project directory: ${file}`,
        timestamp: new Date().toISOString(),
      };
    }

    if (!fileExists(resolvedInput)) {
      return {
        ok: false,
        file: normalizedRel,
        format,
        outputFile: null,
        outputUrl: null,
        revision: this.renderRevision,
        durationMs: Math.round(performance.now() - start),
        command: "",
        stdout: "",
        stderr: `Source file not found: ${normalizedRel}`,
        timestamp: new Date().toISOString(),
      };
    }

    const toolchains = await this.detectToolchains();
    if (!toolchains.quarto.available || !toolchains.quarto.path) {
      return {
        ok: false,
        file: normalizedRel,
        format,
        outputFile: null,
        outputUrl: null,
        revision: this.renderRevision,
        durationMs: Math.round(performance.now() - start),
        command: "quarto render",
        stdout: "",
        stderr: toolchains.quarto.notes ?? "Quarto CLI not found.",
        timestamp: new Date().toISOString(),
      };
    }

    const args = ["render", normalizedRel, "--to", format];
    const command = `${toolchains.quarto.path} ${args.join(" ")}`;
    const env = this.buildExecutionEnv(toolchains);

    const outcome = await runCommand(toolchains.quarto.path, args, {
      cwd: this.config.projectDir,
      env,
      timeoutMs: 120_000,
    });

    const outExt = format === "typst" || format === "pdf" ? ".pdf" : `.${format}`;
    const parsed = path.parse(normalizedRel);
    const expectedOutput = parsed.dir
      ? `${parsed.dir}/${parsed.name}${outExt}`
      : `${parsed.name}${outExt}`;
    const expectedAbs = path.resolve(this.config.projectDir, expectedOutput);
    const outputExists = fileExists(expectedAbs);

    if (outcome.ok && outputExists) {
      this.renderRevision += 1;
      return {
        ok: true,
        file: normalizedRel,
        format,
        outputFile: expectedOutput,
        outputUrl: `/api/project/output?path=${encodeURIComponent(expectedOutput)}&rev=${this.renderRevision}`,
        revision: this.renderRevision,
        durationMs: Math.round(performance.now() - start),
        command,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        timestamp: new Date().toISOString(),
      };
    }

    return {
      ok: false,
      file: normalizedRel,
      format,
      outputFile: outputExists ? expectedOutput : null,
      outputUrl: null,
      revision: this.renderRevision,
      durationMs: Math.round(performance.now() - start),
      command,
      stdout: outcome.stdout,
      stderr: outcome.stderr || "Quarto render finished without producing the expected output file.",
      timestamp: new Date().toISOString(),
    };
  }
}
