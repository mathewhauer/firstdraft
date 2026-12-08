import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LocalStorageAdapter } from "./localStorageAdapter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sampleProjectDir = path.resolve(__dirname, "../../../../sample-project");

describe("LocalStorageAdapter", () => {
  it("lists sample-project files including R and Python starter templates", async () => {
    const adapter = new LocalStorageAdapter(sampleProjectDir);
    const files = await adapter.listFiles();
    const names = files.map((f) => f.name);

    expect(names).toContain("MainText.qmd");
    expect(names).toContain("HelloR.qmd");
    expect(names).toContain("HelloPython.qmd");
    expect(names).toContain("references.bib");
    expect(names).toContain("R");
  });

  it("blocks path traversal outside the project root", async () => {
    const adapter = new LocalStorageAdapter(sampleProjectDir);
    await expect(adapter.readTextFile("../package.json")).rejects.toThrow(
      /escapes project directory/i
    );
  });
});
