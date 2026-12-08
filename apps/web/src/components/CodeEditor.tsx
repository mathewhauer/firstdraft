import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { openSearchPanel } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import type { ResolvedColorScheme } from "../hooks/useColorScheme";
import { createQuartoHighlighting } from "./quartoDecorations";

export interface CodeEditorHandle {
  scrollToLine: (lineNumber: number) => void;
  wrapSelection: (prefix: string, suffix: string, placeholder: string) => void;
  insertSnippet: (snippet: string) => void;
  undo: () => void;
  redo: () => void;
  openSearch: () => void;
  focus: () => void;
}

interface CodeEditorProps {
  filePath: string | null;
  value: string;
  onChange: (nextValue: string) => void;
  colorScheme: ResolvedColorScheme;
  fontSize: number;
  wordWrap: boolean;
  onSave: () => void;
  onCompile: () => void;
}

const overleafLightTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#ffffff",
      color: "#0f172a",
      height: "100%",
    },
    ".cm-content": {
      caretColor: "#2563eb",
      paddingBlock: "10px",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#2563eb",
      borderLeftWidth: "2px",
    },
    ".cm-activeLine": {
      backgroundColor: "rgb(37 99 235 / 6%)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#e2e8f0",
      color: "#0f172a",
      fontWeight: "600",
    },
    ".cm-gutters": {
      backgroundColor: "#f8fafc",
      color: "#64748b",
      borderRight: "1px solid #e2e8f0",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
      backgroundColor: "#bfdbfe",
    },
    ".cm-panels": {
      backgroundColor: "#f8fafc",
      color: "#0f172a",
      borderTop: "1px solid #cbd5e1",
    },
  },
  { dark: false }
);

const overleafDarkOverride = EditorView.theme(
  {
    "&": {
      backgroundColor: "#0d1117",
      height: "100%",
    },
    ".cm-content": {
      paddingBlock: "10px",
    },
    ".cm-gutters": {
      backgroundColor: "#0f172a",
      borderRight: "1px solid #1e293b",
    },
    ".cm-activeLine": {
      backgroundColor: "rgb(59 130 246 / 10%)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#1e293b",
      color: "#93c5fd",
    },
  },
  { dark: true }
);

function languageExtensionFor(filePath: string | null): Extension {
  const lower = (filePath ?? "").toLowerCase();
  if (lower.endsWith(".py")) {
    return python();
  }
  return markdown();
}

function quartoHighlightModeFor(filePath: string | null): "qmd" | "r" | "none" {
  const lower = (filePath ?? "").toLowerCase();
  if (lower.endsWith(".qmd") || lower.endsWith(".rmd") || lower.endsWith(".md")) {
    return "qmd";
  }
  if (lower.endsWith(".r")) {
    return "r";
  }
  return "none";
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { filePath, value, onChange, colorScheme, fontSize, wordWrap, onSave, onCompile },
  ref
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);

  const themeComp = useRef(new Compartment());
  const langComp = useRef(new Compartment());
  const quartoComp = useRef(new Compartment());
  const fontComp = useRef(new Compartment());
  const wrapComp = useRef(new Compartment());

  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onCompileRef = useRef(onCompile);

  useEffect(() => {
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;
    onCompileRef.current = onCompile;
  }, [onChange, onSave, onCompile]);

  useEffect(() => {
    if (!hostRef.current) return;

    const shortcuts = keymap.of([
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          onSaveRef.current();
          return true;
        },
      },
      {
        key: "Mod-Enter",
        preventDefault: true,
        run: () => {
          onCompileRef.current();
          return true;
        },
      },
    ]);

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        onChangeRef.current(update.state.doc.toString());
      }
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        shortcuts,
        updateListener,
        langComp.current.of(languageExtensionFor(filePath)),
        quartoComp.current.of(createQuartoHighlighting(quartoHighlightModeFor(filePath))),
        themeComp.current.of(
          colorScheme === "dark" ? [oneDark, overleafDarkOverride] : overleafLightTheme
        ),
        fontComp.current.of(
          EditorView.theme({
            ".cm-scroller": { fontSize: `${fontSize}px`, lineHeight: "1.6" },
          })
        ),
        wrapComp.current.of(wordWrap ? EditorView.lineWrapping : []),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; reconfigure compartments and sync doc in targeted effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external document updates (e.g. switching files) without recreating CodeMirror
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        langComp.current.reconfigure(languageExtensionFor(filePath)),
        quartoComp.current.reconfigure(createQuartoHighlighting(quartoHighlightModeFor(filePath))),
      ],
    });
  }, [filePath]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeComp.current.reconfigure(
        colorScheme === "dark" ? [oneDark, overleafDarkOverride] : overleafLightTheme
      ),
    });
  }, [colorScheme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: fontComp.current.reconfigure(
        EditorView.theme({
          ".cm-scroller": { fontSize: `${fontSize}px`, lineHeight: "1.6" },
        })
      ),
    });
  }, [fontSize]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapComp.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToLine(lineNumber: number) {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(1, Math.min(lineNumber, view.state.doc.lines));
        const line = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        view.focus();
      },
      wrapSelection(prefix: string, suffix: string, placeholder: string) {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        const selected = view.state.sliceDoc(from, to) || placeholder;
        const insert = `${prefix}${selected}${suffix}`;
        view.dispatch({
          changes: { from, to, insert },
          selection: {
            anchor: from + prefix.length,
            head: from + prefix.length + selected.length,
          },
        });
        view.focus();
      },
      insertSnippet(snippet: string) {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: snippet },
          selection: { anchor: from + snippet.length },
        });
        view.focus();
      },
      undo() {
        const view = viewRef.current;
        if (view) {
          cmUndo(view);
          view.focus();
        }
      },
      redo() {
        const view = viewRef.current;
        if (view) {
          cmRedo(view);
          view.focus();
        }
      },
      openSearch() {
        const view = viewRef.current;
        if (view) {
          openSearchPanel(view);
        }
      },
      focus() {
        viewRef.current?.focus();
      },
    }),
    []
  );

  return <div ref={hostRef} className="cm-host" id="source-editor" />;
});
