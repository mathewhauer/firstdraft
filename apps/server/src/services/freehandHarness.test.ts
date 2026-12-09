import { describe, expect, it } from "vitest";
import {
  buildFreehandSystemPrompt,
  estimateCostUsd,
  formatMeterLine,
} from "./freehandHarness.js";

describe("Freehand minimal agent harness", () => {
  it("keeps the Freehand system prompt minimal (~150-220 words) and mentions shell, memory, and meter", () => {
    const prompt = buildFreehandSystemPrompt({
      projectDir: "/tmp/my-paper",
      shellKind: "bash",
      contextFileRelative: ".firstdraft/agent-context.json",
    });

    const words = prompt.trim().split(/\s+/).length;
    expect(words).toBeLessThan(230);
    expect(prompt).toContain("shell");
    expect(prompt).toContain(".firstdraft/agent-context.json");
    expect(prompt).toContain("[meter:");
  });

  it("formats live meter telemetry cleanly", () => {
    const cost = estimateCostUsd("gemini", "gemini-4-neon", 10_000, 1_000);
    expect(cost).toBeGreaterThan(0);

    const line = formatMeterLine({
      turns: 3,
      elapsedMs: 14_200,
      inputTokens: 10_000,
      outputTokens: 1_000,
      contextTokensEstimate: 4_800,
      contextWindowTokens: 200_000,
      contextPercent: 2.4,
      estimatedCostUsd: cost,
    });
    expect(line).toContain("turn=3");
    expect(line).toContain("elapsed=14.2s");
    expect(line).toContain("2.4%");
  });
});
