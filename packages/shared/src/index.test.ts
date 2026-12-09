import { describe, expect, it } from "vitest";
import type { CodeChunkBlock, HealthResponse } from "./index.js";

describe("@firstdraft/shared contracts", () => {
  it("supports typed code chunk blocks for both R and Python", () => {
    const rChunk: CodeChunkBlock = {
      id: "blk-1",
      type: "code_chunk",
      language: "r",
      label: "hello-r",
      options: { echo: true },
      code: 'cat("Hello from FirstDraft (R)!\\n")',
    };
    const pyChunk: CodeChunkBlock = {
      id: "blk-2",
      type: "code_chunk",
      language: "python",
      label: "hello-python",
      options: { echo: true },
      code: 'print("Hello from FirstDraft (Python)!")',
    };

    expect(rChunk.language).toBe("r");
    expect(pyChunk.language).toBe("python");
  });

  it("models HealthResponse with all expected runtimes", () => {
    const sample: HealthResponse = {
      status: "ok",
      service: "firstdraft-server",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      platform: "win32",
      projectDir: "./sample-project",
      node: {
        name: "Node.js",
        available: true,
        path: "node",
        version: "26.14.0",
        source: "path",
      },
      toolchains: {
        r: { name: "Rscript", available: true, path: "Rscript", version: "4.6.2", source: "autodetect" },
        quarto: { name: "Quarto", available: true, path: "quarto", version: "1.10.19", source: "autodetect" },
        python: { name: "Python", available: true, path: "python", version: "3.12", source: "path" },
        uv: { name: "uv", available: true, path: "uv", version: "0.5.14", source: "path" },
        latex: { name: "TinyTeX / LaTeX", available: true, path: "xelatex", version: "TinyTeX", source: "autodetect" },
      },
    };

    expect(sample.toolchains.r.available).toBe(true);
    expect(sample.toolchains.python.available).toBe(true);
  });
});
