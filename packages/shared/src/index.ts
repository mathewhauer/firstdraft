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
  service: "firstdraft-server";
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

// --- Multi-Project & Per-Project GitHub Sync Contracts ---

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  isSample?: boolean;
  lastOpenedAt: string;
  hasGit: boolean;
  remoteUrl: string | null;
}

export interface ProjectsListResponse {
  projectsRoot: string;
  activeProjectId: string;
  projects: ProjectRecord[];
}

export interface CreateProjectRequest {
  name: string;
  template: "copy-sample" | "r-manuscript" | "blank";
}

export interface CloneProjectRequest {
  repoUrl: string;
  folderName?: string;
}

export interface OpenFolderRequest {
  path: string;
}

export interface GitChangedFile {
  status: string;
  path: string;
}

export interface GitStatusResponse {
  projectDir: string;
  projectName: string;
  gitAvailable: boolean;
  ghAvailable: boolean;
  ghUser: string | null;
  isStandaloneRepo: boolean;
  nestedInsideParentRepo: boolean;
  branch: string | null;
  remoteName: string | null;
  remoteUrl: string | null;
  ahead: number;
  behind: number;
  changedFiles: GitChangedFile[];
  includePdfInGit: boolean;
  notes?: string;
}

export interface GitHubRepoSummary {
  nameWithOwner: string;
  url: string;
  isPrivate: boolean;
  updatedAt: string;
  description: string;
}

export interface GitActionResult {
  ok: boolean;
  message: string;
  stdout: string;
  stderr: string;
  status?: GitStatusResponse;
}

export interface CreateGitHubRepoRequest {
  repoName: string;
  visibility: "private" | "public";
  description?: string;
  includePdf?: boolean;
}

export interface LinkRemoteRequest {
  remoteUrl: string;
  includePdf?: boolean;
}

export interface GitPushRequest {
  message: string;
  includePdf?: boolean;
}

// --- Freehand Minimal Agent Harness Contracts ---

export type AgentProvider = "antigravity" | "anthropic" | "openai" | "gemini";

export interface AgentConfigPublic {
  provider: AgentProvider;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeySource: "login" | "env" | "config" | "none";
  antigravityAvailable: boolean;
  shellKind: "bash" | "powershell";
  contextWindowTokens: number;
}

export interface AgentConfigUpdateRequest {
  provider?: AgentProvider;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  contextWindowTokens?: number;
}

export interface AgentMeter {
  turns: number;
  elapsedMs: number;
  inputTokens: number;
  outputTokens: number;
  contextTokensEstimate: number;
  contextWindowTokens: number;
  contextPercent: number;
  estimatedCostUsd: number;
}

export interface AgentToolCallRecord {
  id: string;
  name: "shell";
  command: string;
  timeoutSeconds?: number;
  ok?: boolean;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  durationMs?: number;
  running?: boolean;
}

export interface AgentContextMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  timestamp: string;
  toolCalls?: AgentToolCallRecord[];
  toolCallId?: string;
  command?: string;
  exitCode?: number | null;
  durationMs?: number;
}

export interface AgentContextFile {
  version: 1;
  projectDir: string;
  createdAt: string;
  updatedAt: string;
  antigravityConversationId?: string | null;
  meter: AgentMeter;
  messages: AgentContextMessage[];
}

export type AgentStreamEvent =
  | { type: "turn_start"; turn: number }
  | { type: "assistant_text"; text: string }
  | { type: "tool_start"; call: AgentToolCallRecord }
  | { type: "tool_result"; call: AgentToolCallRecord; filesMayHaveChanged: boolean; pdfUpdated?: string | null }
  | { type: "meter"; meter: AgentMeter }
  | { type: "done"; context: AgentContextFile }
  | { type: "error"; message: string };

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

export interface FirstDraftConfig {
  projectDir?: string;
  projectsRoot?: string;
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
