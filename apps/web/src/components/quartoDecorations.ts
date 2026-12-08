import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

export interface QuartoLineClass {
  lineNumber: number;
  className: string;
}

export interface QuartoInlineSpan {
  from: number;
  to: number;
  className: string;
}

interface LineInfo {
  number: number;
  from: number;
  to: number;
  text: string;
}

const R_KEYWORDS =
  /\b(function|if|else|for|in|while|repeat|next|break|return|TRUE|FALSE|NULL|NA|NaN|Inf|library|require|source)\b/g;

function scanRCodeTokens(lineFrom: number, text: string, out: QuartoInlineSpan[]) {
  // Identify strings & comments first so keywords inside them aren't recolored
  const masked: Array<{ start: number; end: number; cls: string }> = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "#") {
      masked.push({ start: i, end: text.length, cls: "cm-q-r-comment" });
      break;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      masked.push({ start: i, end: j, cls: "cm-q-r-string" });
      i = j;
      continue;
    }
    i += 1;
  }

  const isMasked = (pos: number) => masked.some((m) => pos >= m.start && pos < m.end);

  for (const m of masked) {
    out.push({ from: lineFrom + m.start, to: lineFrom + m.end, className: m.cls });
  }

  // Keywords
  for (const match of text.matchAll(R_KEYWORDS)) {
    const idx = match.index ?? 0;
    if (!isMasked(idx)) {
      out.push({
        from: lineFrom + idx,
        to: lineFrom + idx + match[0].length,
        className: "cm-q-r-keyword",
      });
    }
  }

  // Assignment & pipe operators (<-, ->, |>, %>%)
  for (const match of text.matchAll(/(<-|->|\|>|%>%)/g)) {
    const idx = match.index ?? 0;
    if (!isMasked(idx)) {
      out.push({
        from: lineFrom + idx,
        to: lineFrom + idx + match[0].length,
        className: "cm-q-r-operator",
      });
    }
  }

  // Numeric literals
  for (const match of text.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
    const idx = match.index ?? 0;
    if (!isMasked(idx)) {
      out.push({
        from: lineFrom + idx,
        to: lineFrom + idx + match[0].length,
        className: "cm-q-r-number",
      });
    }
  }
}

function scanProseInlineTokens(lineFrom: number, text: string, out: QuartoInlineSpan[]) {
  // 1. Inline executable R / Python expressions: `r ...` or `python ...`
  for (const match of text.matchAll(/`(?:r|python)\s+[^`]+`/g)) {
    const idx = match.index ?? 0;
    out.push({
      from: lineFrom + idx,
      to: lineFrom + idx + match[0].length,
      className: "cm-q-inline-exec",
    });
  }

  // 2. Bracketed citations: [@knuth1984; @xie2015] or [see @knuth1984, p. 12]
  const citationRanges: Array<{ start: number; end: number }> = [];
  for (const match of text.matchAll(/\[[^\]\n]*@[a-zA-Z0-9_:-]+[^\]\n]*\]/g)) {
    const idx = match.index ?? 0;
    const end = idx + match[0].length;
    citationRanges.push({ start: idx, end });
    out.push({
      from: lineFrom + idx,
      to: lineFrom + end,
      className: "cm-q-citation",
    });
  }

  // 3. Standalone narrative citations: @knuth1984 (outside brackets/emails)
  for (const match of text.matchAll(/(^|[\s(])(@[a-zA-Z][a-zA-Z0-9_:-]*)/g)) {
    const prefixLen = match[1]?.length ?? 0;
    const idx = (match.index ?? 0) + prefixLen;
    const key = match[2] ?? "";
    const end = idx + key.length;
    const insideBracket = citationRanges.some((r) => idx >= r.start && end <= r.end);
    if (!insideBracket) {
      out.push({
        from: lineFrom + idx,
        to: lineFrom + end,
        className: "cm-q-citation",
      });
    }
  }

  // 4. Inline LaTeX math: $...$ (non-empty, not $$)
  for (const match of text.matchAll(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g)) {
    const idx = match.index ?? 0;
    out.push({
      from: lineFrom + idx,
      to: lineFrom + idx + match[0].length,
      className: "cm-q-math-inline",
    });
  }
}

export function analyzeQuartoDocument(
  lines: LineInfo[],
  mode: "qmd" | "r"
): { lineClasses: QuartoLineClass[]; inlineSpans: QuartoInlineSpan[] } {
  const lineClasses: QuartoLineClass[] = [];
  const inlineSpans: QuartoInlineSpan[] = [];

  if (mode === "r") {
    for (const line of lines) {
      scanRCodeTokens(line.from, line.text, inlineSpans);
    }
    return { lineClasses, inlineSpans };
  }

  let inYaml = false;
  let inChunk: string | null = null; // "r" | "python" | "generic"
  let inDisplayMath = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (!line) continue;
    const trimmed = line.text.trim();

    // YAML Frontmatter
    if (idx === 0 && trimmed === "---") {
      inYaml = true;
      lineClasses.push({ lineNumber: line.number, className: "cm-q-yaml-line cm-q-yaml-fence" });
      continue;
    }
    if (inYaml) {
      if (trimmed === "---" || trimmed === "...") {
        inYaml = false;
        lineClasses.push({ lineNumber: line.number, className: "cm-q-yaml-line cm-q-yaml-fence" });
      } else {
        lineClasses.push({ lineNumber: line.number, className: "cm-q-yaml-line" });
        const keyMatch = line.text.match(/^(\s*[a-zA-Z0-9_-]+)(:)/);
        if (keyMatch?.[1]) {
          inlineSpans.push({
            from: line.from,
            to: line.from + keyMatch[1].length + 1,
            className: "cm-q-yaml-key",
          });
        }
      }
      continue;
    }

    // Executable or generic fenced code chunks
    if (!inChunk && !inDisplayMath && /^```+/.test(trimmed)) {
      const execMatch = trimmed.match(/^```+\s*\{([a-zA-Z0-9_-]+)/);
      const lang = execMatch?.[1]?.toLowerCase() ?? "generic";
      inChunk = lang;
      const langClass =
        lang === "r"
          ? "cm-q-chunk-r"
          : lang === "python"
            ? "cm-q-chunk-py"
            : "cm-q-chunk-generic";
      lineClasses.push({
        lineNumber: line.number,
        className: `cm-q-chunk-line ${langClass} cm-q-chunk-fence cm-q-chunk-start`,
      });
      continue;
    }

    if (inChunk) {
      const langClass =
        inChunk === "r"
          ? "cm-q-chunk-r"
          : inChunk === "python"
            ? "cm-q-chunk-py"
            : "cm-q-chunk-generic";

      if (/^```+\s*$/.test(trimmed)) {
        lineClasses.push({
          lineNumber: line.number,
          className: `cm-q-chunk-line ${langClass} cm-q-chunk-fence cm-q-chunk-end`,
        });
        inChunk = null;
        continue;
      }

      if (trimmed.startsWith("#|")) {
        lineClasses.push({
          lineNumber: line.number,
          className: `cm-q-chunk-line ${langClass} cm-q-chunk-opt`,
        });
        continue;
      }

      lineClasses.push({
        lineNumber: line.number,
        className: `cm-q-chunk-line ${langClass}`,
      });

      if (inChunk === "r") {
        scanRCodeTokens(line.from, line.text, inlineSpans);
      }
      continue;
    }

    // Display LaTeX Equations ($$ ... $$)
    if (!inDisplayMath && trimmed.startsWith("$$")) {
      lineClasses.push({ lineNumber: line.number, className: "cm-q-math-block" });
      if (trimmed === "$$" || !trimmed.endsWith("$$") || trimmed.length <= 4) {
        inDisplayMath = true;
      }
      continue;
    }
    if (inDisplayMath) {
      lineClasses.push({ lineNumber: line.number, className: "cm-q-math-block" });
      if (trimmed.startsWith("$$") || trimmed.endsWith("$$")) {
        inDisplayMath = false;
      }
      continue;
    }

    // Markdown headings
    if (/^#{1,4}\s+/.test(line.text)) {
      lineClasses.push({ lineNumber: line.number, className: "cm-q-heading" });
    }

    // Inline prose highlights (inline R/Python, citations, inline $math$)
    scanProseInlineTokens(line.from, line.text, inlineSpans);
  }

  return { lineClasses, inlineSpans };
}

function buildDecorations(view: EditorView, mode: "qmd" | "r"): DecorationSet {
  const doc = view.state.doc;
  const lines: LineInfo[] = [];
  for (let n = 1; n <= doc.lines; n += 1) {
    const line = doc.line(n);
    lines.push({ number: n, from: line.from, to: line.to, text: line.text });
  }

  const { lineClasses, inlineSpans } = analyzeQuartoDocument(lines, mode);

  interface RawDeco {
    from: number;
    to: number;
    deco: Decoration;
    isLine: boolean;
  }

  const all: RawDeco[] = [];

  for (const lc of lineClasses) {
    const line = doc.line(lc.lineNumber);
    all.push({
      from: line.from,
      to: line.from,
      deco: Decoration.line({ class: lc.className }),
      isLine: true,
    });
  }

  for (const span of inlineSpans) {
    if (span.to > span.from) {
      all.push({
        from: span.from,
        to: span.to,
        deco: Decoration.mark({ class: span.className }),
        isLine: false,
      });
    }
  }

  // RangeSetBuilder requires decorations sorted by (from asc, line-before-mark, to asc)
  all.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from;
    if (a.isLine !== b.isLine) return a.isLine ? -1 : 1;
    return a.to - b.to;
  });

  const builder = new RangeSetBuilder<Decoration>();
  for (const item of all) {
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
}

export function createQuartoHighlighting(mode: "qmd" | "r" | "none"): Extension {
  if (mode === "none") return [];
  const activeMode: "qmd" | "r" = mode;

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildDecorations(view, activeMode);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.decorations = buildDecorations(update.view, activeMode);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}
