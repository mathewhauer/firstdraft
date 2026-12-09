import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../config.js";
import {
  buildAcademicGitignoreBlock,
  isInsideFirstDraftAppRepo,
  parseGitPorcelainStatus,
  sanitizeRepoName,
} from "./gitSyncService.js";

describe("GitSyncService helpers", () => {
  it("parses branch, ahead/behind counts, and changed files from porcelain status", () => {
    const sample = [
      "## main...origin/main [ahead 2, behind 1]",
      " M MainText.qmd",
      "?? R/new_script.R",
      "A  references.bib",
    ].join("\n");

    const parsed = parseGitPorcelainStatus(sample);
    expect(parsed.branch).toBe("main");
    expect(parsed.ahead).toBe(2);
    expect(parsed.behind).toBe(1);
    expect(parsed.changedFiles).toEqual([
      { status: "M", path: "MainText.qmd" },
      { status: "??", path: "R/new_script.R" },
      { status: "A", path: "references.bib" },
    ]);
  });

  it("protects the FirstDraft app repo from accidental per-project commits", () => {
    expect(isInsideFirstDraftAppRepo(path.join(REPO_ROOT, "sample-project"))).toBe(true);
    expect(isInsideFirstDraftAppRepo(path.resolve(REPO_ROOT, "..", "firstdraft-projects", "my-paper"))).toBe(
      false
    );
  });

  it("toggles *.pdf cleanly in the academic replication .gitignore block", () => {
    expect(buildAcademicGitignoreBlock(false)).toContain("*.pdf");
    expect(buildAcademicGitignoreBlock(true)).not.toContain("*.pdf");
    expect(sanitizeRepoName("My Paper 2026!")).toBe("My-Paper-2026");
  });
});
