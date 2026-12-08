import { describe, expect, it } from "vitest";
import { analyzeQuartoDocument } from "./quartoDecorations";

function toLineInfos(text: string) {
  const raw = text.split("\n");
  let offset = 0;
  return raw.map((line, i) => {
    const info = { number: i + 1, from: offset, to: offset + line.length, text: line };
    offset += line.length + 1;
    return info;
  });
}

describe("analyzeQuartoDocument", () => {
  it("classifies YAML, R/Python chunks, display math, inline R, citations, and inline math", () => {
    const doc = [
      "---",
      'title: "Test"',
      "---",
      "# Introduction",
      "Mean is `r stats$mean` and $E_t$ [@knuth1984].",
      "```{r}",
      "#| label: setup",
      'x <- 42 # answer',
      "```",
      "$$",
      "I_t = 100",
      "$$",
    ].join("\n");

    const { lineClasses, inlineSpans } = analyzeQuartoDocument(toLineInfos(doc), "qmd");

    expect(lineClasses.find((l) => l.lineNumber === 2)?.className).toContain("cm-q-yaml-line");
    expect(lineClasses.find((l) => l.lineNumber === 4)?.className).toContain("cm-q-heading");
    expect(lineClasses.find((l) => l.lineNumber === 6)?.className).toContain("cm-q-chunk-r");
    expect(lineClasses.find((l) => l.lineNumber === 7)?.className).toContain("cm-q-chunk-opt");
    expect(lineClasses.find((l) => l.lineNumber === 11)?.className).toContain("cm-q-math-block");

    const spanClasses = new Set(inlineSpans.map((s) => s.className));
    expect(spanClasses.has("cm-q-inline-exec")).toBe(true);
    expect(spanClasses.has("cm-q-math-inline")).toBe(true);
    expect(spanClasses.has("cm-q-citation")).toBe(true);
    expect(spanClasses.has("cm-q-r-operator")).toBe(true);
    expect(spanClasses.has("cm-q-r-number")).toBe(true);
    expect(spanClasses.has("cm-q-r-comment")).toBe(true);
  });
});
