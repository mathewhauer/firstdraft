import { Code2, Lock } from "lucide-react";

interface VisualPreviewProps {
  filePath: string | null;
  content: string;
  onJumpToCodeLine: (line: number) => void;
}

type PreviewBlock =
  | { kind: "heading"; level: number; text: string; line: number }
  | { kind: "paragraph"; text: string; line: number }
  | { kind: "math"; latex: string; line: number }
  | { kind: "chunk"; language: string; label: string; lineCount: number; line: number };

function parsePreviewBlocks(content: string): { title?: string; blocks: PreviewBlock[] } {
  const lines = content.split(/\r?\n/);
  const blocks: PreviewBlock[] = [];
  let title: string | undefined;
  let i = 0;

  // Skip YAML frontmatter while extracting title
  if (lines[0]?.trim() === "---") {
    i = 1;
    while (i < lines.length && lines[i]?.trim() !== "---") {
      const m = lines[i]?.match(/^title:\s*["']?(.+?)["']?\s*$/);
      if (m?.[1]) title = m[1];
      i += 1;
    }
    i += 1;
  }

  let paragraphLines: string[] = [];
  let paragraphStart = 1;

  const flushParagraph = () => {
    const joined = paragraphLines.join(" ").trim();
    if (joined) {
      blocks.push({ kind: "paragraph", text: joined, line: paragraphStart });
    }
    paragraphLines = [];
  };

  while (i < lines.length) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();

    // Executable chunk
    const chunkMatch = trimmed.match(/^```+\s*\{([a-zA-Z0-9_-]+)([^}]*)\}/);
    if (chunkMatch) {
      flushParagraph();
      const startLine = i + 1;
      const lang = (chunkMatch[1] ?? "code").toLowerCase();
      let label = (chunkMatch[2] ?? "").split(",")[0]?.trim() || `${lang} chunk`;
      i += 1;
      let codeLines = 0;
      while (i < lines.length && !/^```+\s*$/.test((lines[i] ?? "").trim())) {
        const l = (lines[i] ?? "").trim();
        const labelM = l.match(/^#\|\s*label:\s*(.+)$/);
        if (labelM?.[1]) label = labelM[1].trim();
        else if (l && !l.startsWith("#|")) codeLines += 1;
        i += 1;
      }
      blocks.push({ kind: "chunk", language: lang, label, lineCount: codeLines, line: startLine });
      i += 1;
      continue;
    }

    // Display math block
    if (trimmed.startsWith("$$")) {
      flushParagraph();
      const startLine = i + 1;
      const mathLines: string[] = [];
      if (trimmed !== "$$" && trimmed.endsWith("$$") && trimmed.length > 4) {
        mathLines.push(trimmed.slice(2, -2).trim());
        i += 1;
      } else {
        i += 1;
        while (i < lines.length && !(lines[i] ?? "").trim().startsWith("$$")) {
          mathLines.push(lines[i] ?? "");
          i += 1;
        }
        i += 1;
      }
      blocks.push({ kind: "math", latex: mathLines.join("\n").trim(), line: startLine });
      continue;
    }

    // Headings
    const headingMatch = raw.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch?.[1] && headingMatch[2]) {
      flushParagraph();
      blocks.push({
        kind: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2].replace(/\{#[^}]+\}\s*$/, "").trim(),
        line: i + 1,
      });
      i += 1;
      continue;
    }

    if (!trimmed) {
      flushParagraph();
    } else {
      if (paragraphLines.length === 0) paragraphStart = i + 1;
      paragraphLines.push(trimmed);
    }
    i += 1;
  }

  flushParagraph();
  return { title, blocks };
}

export function VisualPreview({ filePath, content, onJumpToCodeLine }: VisualPreviewProps) {
  const { title, blocks } = parsePreviewBlocks(content);

  return (
    <div className="visual-preview">
      <div className="visual-doc">
        <div className="visual-banner">
          <span>
            <strong>Visual Mode Preview</strong> — Executable R/Python chunks stay safely locked for
            coauthors. Live collaborative editing arrives in the next phase.
          </span>
          <button
            type="button"
            className="ol-btn-secondary"
            onClick={() => onJumpToCodeLine(1)}
          >
            <Code2 size={14} aria-hidden="true" />
            Edit Source
          </button>
        </div>

        {title ? <h1 className="visual-h1">{title}</h1> : null}

        {blocks.length === 0 ? (
          <p className="visual-p">
            Viewing <code>{filePath ?? "document"}</code>. Switch to Code Editor to edit this file.
          </p>
        ) : (
          blocks.map((block, idx) => {
            if (block.kind === "heading") {
              if (block.level === 1) {
                return (
                  <h1 key={idx} className="visual-h1">
                    {block.text}
                  </h1>
                );
              }
              if (block.level === 2) {
                return (
                  <h2 key={idx} className="visual-h2">
                    {block.text}
                  </h2>
                );
              }
              return (
                <h3 key={idx} className="visual-h3">
                  {block.text}
                </h3>
              );
            }

            if (block.kind === "chunk") {
              return (
                <div key={idx} className="visual-chunk-pill">
                  <div className="visual-chunk-meta">
                    <Lock size={14} aria-hidden="true" />
                    <span className="ol-chunk-tag">{block.language.toUpperCase()}</span>
                    <span>{block.label}</span>
                    <span className="ol-outline-line">({block.lineCount} lines)</span>
                  </div>
                  <button
                    type="button"
                    className="ol-btn-secondary"
                    onClick={() => onJumpToCodeLine(block.line)}
                  >
                    Inspect in Code
                  </button>
                </div>
              );
            }

            if (block.kind === "math") {
              return (
                <div key={idx} className="visual-math-box">
                  {block.latex}
                </div>
              );
            }

            return (
              <p key={idx} className="visual-p">
                {block.text}
              </p>
            );
          })
        )}
      </div>
    </div>
  );
}
