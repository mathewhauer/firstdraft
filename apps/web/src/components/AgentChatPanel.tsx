import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Gauge,
  Loader2,
  Send,
  Settings,
  Square,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import type {
  AgentConfigPublic,
  AgentContextFile,
  AgentContextMessage,
  AgentMeter,
  AgentProvider,
  AgentStreamEvent,
  AgentToolCallRecord,
} from "@vellum/shared";

interface AgentChatPanelProps {
  projectName: string;
  onClose: () => void;
  onWorkspaceMutated: (pdfUpdated?: string | null) => Promise<void>;
  onRecordEvent: (label: string, detail: string) => void;
}

const PROVIDER_PRESETS: Record<AgentProvider, { label: string; model: string; baseUrl: string }> = {
  gemini: {
    label: "Google Gemini",
    model: "gemini-2.5-pro",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  },
  anthropic: {
    label: "Anthropic Claude",
    model: "claude-sonnet-4-20250514",
    baseUrl: "https://api.anthropic.com/v1",
  },
  openai: {
    label: "OpenAI / Compatible (Ollama, OpenRouter)",
    model: "gpt-4.1",
    baseUrl: "https://api.openai.com/v1",
  },
};

function ShellCallCard({ call }: { call: AgentToolCallRecord }) {
  const [expanded, setExpanded] = useState(Boolean(call.running || call.ok === false));

  const output = [call.stdout, call.stderr].filter(Boolean).join("\n").trim();

  return (
    <div className="agent-tool-card">
      <button
        type="button"
        className="agent-tool-summary"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded ? (
          <ChevronDown size={13} aria-hidden="true" />
        ) : (
          <ChevronRight size={13} aria-hidden="true" />
        )}
        <Terminal size={12} className="agent-tool-icon" aria-hidden="true" />
        <code className="agent-tool-cmd">{call.command}</code>
        <span className="agent-tool-status">
          {call.running ? (
            <Loader2 size={13} className="spin" aria-label="Running" />
          ) : call.ok ? (
            <CheckCircle2 size={13} style={{ color: "var(--ok-fg)" }} aria-label="Succeeded" />
          ) : (
            <XCircle size={13} style={{ color: "var(--err-fg)" }} aria-label="Failed" />
          )}
          {call.durationMs !== undefined ? (
            <span className="agent-tool-ms">{(call.durationMs / 1000).toFixed(1)}s</span>
          ) : null}
        </span>
      </button>

      {expanded ? (
        <pre className="agent-tool-output">
          {call.running ? "Running command in project directory…" : output || "(no output)"}
        </pre>
      ) : null}
    </div>
  );
}

export function AgentChatPanel({
  projectName,
  onClose,
  onWorkspaceMutated,
  onRecordEvent,
}: AgentChatPanelProps) {
  const [config, setConfig] = useState<AgentConfigPublic | null>(null);
  const [context, setContext] = useState<AgentContextFile | null>(null);
  const [liveMessages, setLiveMessages] = useState<AgentContextMessage[]>([]);
  const [liveCalls, setLiveCalls] = useState<AgentToolCallRecord[]>([]);
  const [meter, setMeter] = useState<AgentMeter | null>(null);

  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Settings form state
  const [cfgProvider, setCfgProvider] = useState<AgentProvider>("gemini");
  const [cfgModel, setCfgModel] = useState("");
  const [cfgBaseUrl, setCfgBaseUrl] = useState("");
  const [cfgApiKey, setCfgApiKey] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const loadState = useCallback(async () => {
    try {
      const [cfgRes, ctxRes] = await Promise.all([
        fetch("/api/agent/config"),
        fetch("/api/agent/context"),
      ]);
      if (cfgRes.ok) {
        const c = (await cfgRes.json()) as AgentConfigPublic;
        setConfig(c);
        setCfgProvider(c.provider);
        setCfgModel(c.model);
        setCfgBaseUrl(c.baseUrl);
        if (!c.hasApiKey) {
          setShowSettings(true);
        }
      }
      if (ctxRes.ok) {
        const ctx = (await ctxRes.json()) as AgentContextFile;
        setContext(ctx);
        setLiveMessages(ctx.messages);
        setMeter(ctx.meter);
      }
    } catch {
      // Ignore initial load error
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState, projectName]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [liveMessages, liveCalls, running]);

  const handleProviderChange = (next: AgentProvider) => {
    setCfgProvider(next);
    setCfgModel(PROVIDER_PRESETS[next].model);
    setCfgBaseUrl(PROVIDER_PRESETS[next].baseUrl);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCfg(true);
    setError(null);
    try {
      const res = await fetch("/api/agent/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: cfgProvider,
          model: cfgModel.trim(),
          baseUrl: cfgBaseUrl.trim(),
          ...(cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
        }),
      });
      if (!res.ok) throw new Error("Failed to save agent settings");
      const updated = (await res.json()) as AgentConfigPublic;
      setConfig(updated);
      setCfgApiKey("");
      setShowSettings(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSavingCfg(false);
    }
  };

  const handleClearMemory = async () => {
    if (running) return;
    const res = await fetch("/api/agent/context", { method: "DELETE" });
    if (res.ok) {
      const fresh = (await res.json()) as AgentContextFile;
      setContext(fresh);
      setLiveMessages([]);
      setLiveCalls([]);
      setMeter(fresh.meter);
      setError(null);
    }
  };

  const handleAbort = async () => {
    await fetch("/api/agent/abort", { method: "POST" });
  };

  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? prompt).trim();
    if (!text || running) return;

    setPrompt("");
    setError(null);
    setRunning(true);
    setLiveCalls([]);

    const optimisticUser: AgentContextMessage = {
      id: `local-${Date.now()}`,
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
    };
    setLiveMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });

      if (!res.ok || !res.body) {
        const errText = await res.text();
        throw new Error(errText || `Agent request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const dataLine = frame
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!dataLine) continue;

          const event = JSON.parse(dataLine.slice(6)) as AgentStreamEvent;

          if (event.type === "assistant_text") {
            setLiveMessages((prev) => [
              ...prev,
              {
                id: `asst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                role: "assistant",
                content: event.text,
                timestamp: new Date().toISOString(),
              },
            ]);
          } else if (event.type === "tool_start") {
            setLiveCalls((prev) => [...prev, event.call]);
          } else if (event.type === "tool_result") {
            setLiveCalls((prev) =>
              prev.map((c) => (c.id === event.call.id ? event.call : c))
            );
            onRecordEvent("Agent shell", event.call.command.slice(0, 60));
            if (event.filesMayHaveChanged) {
              await onWorkspaceMutated(event.pdfUpdated);
            }
          } else if (event.type === "meter") {
            setMeter(event.meter);
          } else if (event.type === "done") {
            setContext(event.context);
            setLiveMessages(event.context.messages);
            setLiveCalls([]);
            setMeter(event.context.meter);
          } else if (event.type === "error") {
            setError(event.message);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Agent connection failed.");
    } finally {
      setRunning(false);
    }
  };

  // Build renderable timeline from persisted messages (pairing assistant toolCalls with tool results)
  const toolResultById = new Map<string, AgentContextMessage>();
  for (const m of liveMessages) {
    if (m.role === "tool" && m.toolCallId) {
      toolResultById.set(m.toolCallId, m);
    }
  }

  return (
    <aside className="ol-utility-drawer ol-agent-drawer" aria-label="Freehand AI Agent">
      <div className="ol-utility-header">
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
          <span>Freehand Agent</span>
          {config ? <span className="ol-chunk-tag">{config.shellKind}</span> : null}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
          <button
            type="button"
            className="ol-icon-btn ol-icon-btn-sm"
            aria-label="Agent provider settings"
            aria-pressed={showSettings}
            onClick={() => setShowSettings((v) => !v)}
          >
            <Settings size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ol-icon-btn ol-icon-btn-sm"
            aria-label="Clear agent memory file"
            disabled={running}
            onClick={() => void handleClearMemory()}
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ol-icon-btn ol-icon-btn-sm"
            aria-label="Close AI panel"
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Freehand Usage Meter Strip */}
      <div className="agent-meter-bar" aria-label="Agent usage meter">
        <div className="agent-meter-top">
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
            <Gauge size={12} aria-hidden="true" />
            <strong>Context</strong>{" "}
            {meter ? `${meter.contextPercent.toFixed(1)}%` : "0.0%"}
          </span>
          <span>Turns: {meter?.turns ?? 0}</span>
          <span>{meter ? `${(meter.elapsedMs / 1000).toFixed(1)}s` : "0.0s"}</span>
          <span>${(meter?.estimatedCostUsd ?? 0).toFixed(3)}</span>
        </div>
        <div className="agent-meter-track" aria-hidden="true">
          <div
            className="agent-meter-fill"
            style={{ inlineSize: `${Math.min(100, meter?.contextPercent ?? 0)}%` }}
          />
        </div>
      </div>

      {/* Provider Settings Panel */}
      {showSettings ? (
        <form className="agent-settings-box" onSubmit={(e) => void handleSaveConfig(e)}>
          <div className="ol-menu-field">
            <label htmlFor="agent-provider">Provider</label>
            <select
              id="agent-provider"
              className="ol-select"
              value={cfgProvider}
              onChange={(e) => handleProviderChange(e.target.value as AgentProvider)}
            >
              {(Object.keys(PROVIDER_PRESETS) as AgentProvider[]).map((key) => (
                <option key={key} value={key}>
                  {PROVIDER_PRESETS[key].label}
                </option>
              ))}
            </select>
          </div>
          <div className="ol-menu-field">
            <label htmlFor="agent-model">Model</label>
            <input
              id="agent-model"
              className="ol-input"
              type="text"
              value={cfgModel}
              onChange={(e) => setCfgModel(e.target.value)}
            />
          </div>
          <div className="ol-menu-field">
            <label htmlFor="agent-baseurl">Base URL (or local Ollama)</label>
            <input
              id="agent-baseurl"
              className="ol-input"
              type="text"
              value={cfgBaseUrl}
              onChange={(e) => setCfgBaseUrl(e.target.value)}
            />
          </div>
          <div className="ol-menu-field">
            <label htmlFor="agent-apikey">
              API Key{" "}
              {config?.hasApiKey ? `(${config.apiKeySource} configured — leave blank to keep)` : ""}
            </label>
            <input
              id="agent-apikey"
              className="ol-input"
              type="password"
              value={cfgApiKey}
              onChange={(e) => setCfgApiKey(e.target.value)}
              placeholder={config?.hasApiKey ? "••••••••••••" : "Paste API key or set in .env"}
            />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
              Saved locally (gitignored)
            </span>
            <button type="submit" className="ol-btn-primary" disabled={savingCfg}>
              {savingCfg ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Conversation & Tool Stream */}
      <div ref={scrollRef} className="agent-messages">
        {liveMessages.length === 0 && liveCalls.length === 0 ? (
          <div className="agent-empty">
            <p style={{ margin: 0, fontWeight: 600, color: "var(--text-primary)" }}>
              Minimal Freehand Harness
            </p>
            <p style={{ margin: 0 }}>
              1 <code>shell</code> tool in <code>{projectName}</code> + self-managed memory (
              <code>.vellum/agent-context.json</code>) + live meter. Ask the agent to write scripts,
              download datasets, edit <code>MainText.qmd</code>, or compile PDFs.
            </p>
            <div className="agent-quick-prompts">
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() =>
                  void handleSend(
                    "Inspect this project's files and R/analyze.R, add a clean summary table to MainText.qmd, and compile the PDF."
                  )
                }
              >
                Add summary table &amp; compile PDF
              </button>
              <button
                type="button"
                className="ol-btn-secondary"
                onClick={() =>
                  void handleSend(
                    "Write an R script R/01-fetch-sample.R that creates a clean CSV dataset in data/ and verify it runs with Rscript."
                  )
                }
              >
                Write &amp; run a data script
              </button>
            </div>
          </div>
        ) : (
          <>
            {liveMessages.map((msg) => {
              if (msg.role === "tool") return null;
              return (
                <div
                  key={msg.id}
                  className={`agent-msg ${msg.role === "user" ? "agent-msg-user" : "agent-msg-assistant"}`}
                >
                  {msg.content ? <div className="agent-msg-text">{msg.content}</div> : null}
                  {msg.toolCalls && msg.toolCalls.length > 0 ? (
                    <div className="agent-tool-list">
                      {msg.toolCalls.map((tc) => {
                        const resultMsg = toolResultById.get(tc.id);
                        const merged: AgentToolCallRecord = resultMsg
                          ? {
                              ...tc,
                              running: false,
                              ok: resultMsg.exitCode === 0,
                              exitCode: resultMsg.exitCode,
                              durationMs: resultMsg.durationMs,
                              stdout: resultMsg.content,
                            }
                          : tc;
                        return <ShellCallCard key={tc.id} call={merged} />;
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}

            {liveCalls.length > 0 ? (
              <div className="agent-tool-list">
                {liveCalls.map((call) => (
                  <ShellCallCard key={call.id} call={call} />
                ))}
              </div>
            ) : null}
          </>
        )}

        {error ? (
          <div role="alert" className="error-toast" style={{ borderRadius: "6px" }}>
            <span>{error}</span>
          </div>
        ) : null}
      </div>

      {/* Composer */}
      <form
        className="agent-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        <label htmlFor="agent-prompt-input" className="visually-hidden">
          Message Freehand agent
        </label>
        <textarea
          id="agent-prompt-input"
          className="agent-textarea"
          rows={3}
          value={prompt}
          disabled={running}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={
            config?.hasApiKey
              ? `Ask ${config.model} to edit scripts, download data, or compile…`
              : "Configure your API key in Settings (⚙) to start…"
          }
        />
        <div className="agent-composer-bar">
          <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            {config ? `${config.provider} · ${config.model}` : "Loading…"}
            {context ? ` · .vellum/agent-context.json` : ""}
          </span>
          {running ? (
            <button type="button" className="ol-btn-secondary" onClick={() => void handleAbort()}>
              <Square size={12} aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              className="ol-btn-primary"
              disabled={!prompt.trim()}
            >
              <Send size={13} aria-hidden="true" />
              <span>Send</span>
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
