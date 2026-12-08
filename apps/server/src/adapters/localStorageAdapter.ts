import fs from "node:fs/promises";
import path from "node:path";
import type { ProjectFileEntry, StorageAdapter } from "@vellum/shared";

const IGNORED_NAMES = new Set([
  ".git",
  ".quarto",
  ".vellum",
  "node_modules",
  ".Rproj.user",
  "__pycache__",
  ".venv",
]);

const IGNORED_EXTENSIONS = new Set([
  ".aux",
  ".log",
  ".out",
  ".toc",
  ".fls",
  ".fdb_latexmk",
  ".gz",
  ".pdf",
]);

function isIgnored(name: string): boolean {
  if (IGNORED_NAMES.has(name)) return true;
  if (name.endsWith("_files") || name.endsWith("_cache")) return true;
  if (name.endsWith(".synctex.gz")) return true;
  const ext = path.extname(name).toLowerCase();
  if (IGNORED_EXTENSIONS.has(ext)) return true;
  return false;
}

export class LocalStorageAdapter implements StorageAdapter {
  public readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  private resolveSafePath(relativePath: string): string {
    const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const resolved = path.resolve(this.rootDir, normalized);
    const relative = path.relative(this.rootDir, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error(`Path escapes project directory: ${relativePath}`);
    }
    return resolved;
  }

  public async listFiles(): Promise<ProjectFileEntry[]> {
    return this.walkDir(this.rootDir, "");
  }

  private async walkDir(absDir: string, relPrefix: string): Promise<ProjectFileEntry[]> {
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const sorted = entries
      .filter((entry) => !isIgnored(entry.name))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) {
          return a.isDirectory() ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });

    const results: ProjectFileEntry[] = [];
    for (const entry of sorted) {
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const absPath = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        const children = await this.walkDir(absPath, relPath);
        results.push({
          path: relPath,
          name: entry.name,
          type: "directory",
          children,
        });
      } else if (entry.isFile()) {
        const stat = await fs.stat(absPath);
        results.push({
          path: relPath,
          name: entry.name,
          type: "file",
          size: stat.size,
        });
      }
    }

    return results;
  }

  public async exists(relativePath: string): Promise<boolean> {
    try {
      const target = this.resolveSafePath(relativePath);
      const stat = await fs.stat(target);
      return stat.isFile();
    } catch {
      return false;
    }
  }

  public async readTextFile(relativePath: string): Promise<string> {
    const target = this.resolveSafePath(relativePath);
    return fs.readFile(target, "utf8");
  }

  public async readBinaryFile(relativePath: string): Promise<Buffer> {
    const target = this.resolveSafePath(relativePath);
    return fs.readFile(target);
  }

  public async writeTextFile(relativePath: string, content: string): Promise<void> {
    const target = this.resolveSafePath(relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf8");
  }
}
