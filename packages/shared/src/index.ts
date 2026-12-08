export type ToolchainSource = "config" | "env" | "path" | "autodetect" | "missing";

export interface ToolchainInfo {
  name: string;
  available: boolean;
  path: string | null;
  version: string | null;
  source: ToolchainSource;
  notes?: string;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  service: "vellum-server";
  version: string;
  timestamp: string;
  platform: string;
  projectDir: string;
  node: ToolchainInfo;
  toolchains: {
    r: ToolchainInfo;
    quarto: ToolchainInfo;
    python: ToolchainInfo;
    uv: ToolchainInfo;
    latex: ToolchainInfo;
  };
}

export type SmokeRuntime = "r" | "python";

export interface SmokeTestResult {
  runtime: SmokeRuntime;
  ok: boolean;
  command: string;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export type RenderFormat = "pdf" | "typst" | "html" | "docx";

export interface RenderRequest {
  file?: string;
  format?: RenderFormat;
}

export interface RenderResult {
  ok: boolean;
  file: string;
  format: RenderFormat;
  outputFile: string | null;
  outputUrl: string | null;
  revision: number;
  durationMs: number;
  command: string;
  stdout: string;
  stderr: string;
  timestamp: string;
}

export interface SaveFileRequest {
  path: string;
  content: string;
}

export interface SaveFileResponse {
  ok: boolean;
  path: string;
  savedAt: string;
}

export interface CreateEntryRequest {
  path: string;
  type: "file" | "directory";
  content?: string;
}

export interface RenameEntryRequest {
  from: string;
  to: string;
}

export interface BibEntry {
  key: string;
  type: string;
  title?: string;
  author?: string;
  year?: string;
  sourceFile: string;
}

export interface ProjectFileEntry {
  path: string;
  name: string;
  type: "file" | "directory";
  size?: number;
  children?: ProjectFileEntry[];
}

export interface ProjectSummaryResponse {
  projectDir: string;
  name: string;
  entryFile: string | null;
  existingPdf: string | null;
  files: ProjectFileEntry[];
}

// --- Core Block AST & Adapter Contracts (Phases 1-6) ---

export type ChunkLanguage = "r" | "python";

export type BlockType =
  | "prose"
  | "code_chunk"
  | "equation"
  | "raw_latex"
  | "include";

export interface BaseBlock {
  id: string;
  type: BlockType;
}

export interface ProseBlock extends BaseBlock {
  type: "prose";
  markdown: string;
}

export interface ChunkArtifact {
  type: "image" | "table" | "value";
  path?: string;
  preview?: string;
}

export interface ChunkRunSummary {
  hash: string;
  status: "idle" | "running" | "success" | "error";
  durationMs?: number;
  stdout: string;
  stderr: string;
  artifacts: ChunkArtifact[];
}

export interface CodeChunkBlock extends BaseBlock {
  type: "code_chunk";
  language: ChunkLanguage;
  label?: string;
  options: Record<string, string | number | boolean>;
  code: string;
  lastRun?: ChunkRunSummary;
}

export interface EquationBlock extends BaseBlock {
  type: "equation";
  label?: string;
  latex: string;
}

export interface RawLatexBlock extends BaseBlock {
  type: "raw_latex";
  content: string;
}

export interface IncludeBlock extends BaseBlock {
  type: "include";
  target: string;
}

export type DocumentBlock =
  | ProseBlock
  | CodeChunkBlock
  | EquationBlock
  | RawLatexBlock
  | IncludeBlock;

export interface VellumConfig {
  projectDir?: string;
  port?: number;
  toolchains?: {
    rscript?: string | null;
    quarto?: string | null;
    python?: string | null;
    uv?: string | null;
    latex?: string | null;
  };
}

export interface StorageAdapter {
  readonly rootDir: string;
  listFiles(): Promise<ProjectFileEntry[]>;
  exists(relativePath: string): Promise<boolean>;
  readTextFile(relativePath: string): Promise<string>;
  readBinaryFile(relativePath: string): Promise<Uint8Array>;
  writeTextFile(relativePath: string, content: string): Promise<void>;
  createDirectory(relativePath: string): Promise<void>;
  deleteEntry(relativePath: string): Promise<void>;
  renameEntry(fromPath: string, toPath: string): Promise<void>;
}

export interface ExecutionAdapter {
  detectToolchains(): Promise<HealthResponse["toolchains"]>;
  runSmokeTest(runtime: SmokeRuntime): Promise<SmokeTestResult>;
  renderDocument(options: { file: string; format: RenderFormat }): Promise<RenderResult>;
}
