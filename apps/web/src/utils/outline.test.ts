import { describe, expect, it } from "vitest";
import { computeDocumentStats, parseDocumentOutline } from "./outline";

const SAMPLE_QMD = `---
title: "Sample Manuscript"
format: pdf
---

## Introduction

Hello world [@knuth1984; @xie2015].

\`\`\`{r}
#| label: setup-data
x <- 1 + 1
# Not a markdown heading
\`\`\`

## Results

\`\`\`{python}
#| label: hello-py
print("Hi")
\`\`\`
`;

describe("outline & stats parser", () => {
  it("extracts headings and labeled R/Python chunks while ignoring comments inside code", () => {
    const items = parseDocumentOutline(SAMPLE_QMD);
    expect(items.map((i) => `${i.kind}:${i.label}`)).toEqual([
      "heading:Introduction",
      "chunk:setup-data",
      "heading:Results",
      "chunk:hello-py",
    ]);
    expect(items[1]?.language).toBe("r");
    expect(items[3]?.language).toBe("python");
  });

  it("computes prose words, headings, chunks, and citation counts", () => {
    const stats = computeDocumentStats(SAMPLE_QMD);
    expect(stats.headings).toBe(2);
    expect(stats.chunks).toBe(2);
    expect(stats.citations).toBe(2);
    expect(stats.codeLines).toBe(3);
    expect(stats.proseWords).toBeGreaterThan(3);
  });
});
