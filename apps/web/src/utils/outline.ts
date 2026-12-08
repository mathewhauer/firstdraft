export interface OutlineItem {
  id: string;
  kind: "heading" | "chunk";
  level: number;
  label: string;
  language?: "r" | "python" | string;
  line: number;
}

export interface DocumentStats {
  proseWords: number;
  codeLines: number;
  chunks: number;
  citations: number;
  headings: number;
}

export function parseDocumentOutline(content: string): OutlineItem[] {
  const lines = content.split(/\r?\n/);
  const items: OutlineItem[] = [];
  let inYaml = false;
  let inFence = false;
  let pendingChunk: OutlineItem | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();

    if (i === 0 && trimmed === "---") {
      inYaml = true;
      continue;
    }
    if (inYaml) {
      if (trimmed === "---" || trimmed === "...") {
        inYaml = false;
      }
      continue;
    }

    if (!inFence && /^```+\s*\{([a-zA-Z0-9_-]+)([^}]*)\}/.test(trimmed)) {
      const m = trimmed.match(/^```+\s*\{([a-zA-Z0-9_-]+)([^}]*)\}/);
      const lang = (m?.[1] ?? "code").toLowerCase();
      const rest = (m?.[2] ?? "").trim();
      const inlineLabel = rest.split(",")[0]?.trim() || "";
      inFence = true;
      pendingChunk = {
        id: `chunk-${i + 1}`,
        kind: "chunk",
        level: 3,
        label: inlineLabel || `${lang.toUpperCase()} chunk (line ${i + 1})`,
        language: lang,
        line: i + 1,
      };
      items.push(pendingChunk);
      continue;
    }

    if (!inFence && /^```+/.test(trimmed)) {
      inFence = true;
      pendingChunk = null;
      continue;
    }

    if (inFence) {
      if (/^```+\s*$/.test(trimmed)) {
        inFence = false;
        pendingChunk = null;
        continue;
      }
      if (pendingChunk && /^#\|\s*label:\s*(.+)$/.test(trimmed)) {
        const labelMatch = trimmed.match(/^#\|\s*label:\s*(.+)$/);
        if (labelMatch?.[1]) {
          pendingChunk.label = labelMatch[1].trim();
        }
      }
      continue;
    }

    const headingMatch = raw.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (headingMatch?.[1] && headingMatch[2]) {
      items.push({
        id: `heading-${i + 1}`,
        kind: "heading",
        level: headingMatch[1].length,
        label: headingMatch[2].replace(/\{#[^}]+\}\s*$/, "").trim(),
        line: i + 1,
      });
    }
  }

  return items;
}

export function computeDocumentStats(content: string): DocumentStats {
  const lines = content.split(/\r?\n/);
  let inYaml = false;
  let inFence = false;
  let proseText = "";
  let codeLines = 0;
  let chunks = 0;
  let headings = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();

    if (i === 0 && trimmed === "---") {
      inYaml = true;
      continue;
    }
    if (inYaml) {
      if (trimmed === "---" || trimmed === "...") inYaml = false;
      continue;
    }
    if (!inFence && /^```+\s*\{/.test(trimmed)) {
      inFence = true;
      chunks += 1;
      continue;
    }
    if (!inFence && /^```+/.test(trimmed)) {
      inFence = true;
      continue;
    }
    if (inFence) {
      if (/^```+\s*$/.test(trimmed)) {
        inFence = false;
      } else if (trimmed.length > 0 && !trimmed.startsWith("#|")) {
        codeLines += 1;
      }
      continue;
    }

    if (/^#{1,6}\s+/.test(raw)) {
      headings += 1;
    }
    proseText += ` ${raw}`;
  }

  const citationMatches = proseText.match(/@[a-zA-Z0-9_:-]+/g) ?? [];
  const cleanedProse = proseText
    .replace(/`[^`]*`/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$[^$]*\$/g, " ")
    .replace(/[#*_~>\[\](){}]/g, " ")
    .trim();

  const proseWords = cleanedProse ? cleanedProse.split(/\s+/).filter(Boolean).length : 0;

  return {
    proseWords,
    codeLines,
    chunks,
    citations: citationMatches.length,
    headings,
  };
}
