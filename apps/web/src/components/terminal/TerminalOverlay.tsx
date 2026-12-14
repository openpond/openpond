import { createPortal } from "react-dom";
import { TerminalToolbar } from "./TerminalToolbar";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { lazy, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import "../../styles/terminal/terminal-overlay.css";
import type { TerminalScope } from "@openpond/contracts";
import { ChevronDown, Plus, Square, X } from "../icons";
import { terminalWebSocketProtocols, terminalWebSocketUrl, type ClientConnection } from "../../api/api-client";
import { TerminalPane } from "./TerminalPane";
import { usePythonWorkspace } from "./PythonWorkspace";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import { terminalQueuedCommandAppliesToScope, terminalScopeKey, terminalScopesEqual, terminalTabsForScope } from "./terminal-state";
import {
  DEFAULT_TERMINAL_COLS,
  DEFAULT_TERMINAL_ROWS,
  createTerminalId,
  exitDetail,
  labelForCwd,
  parseServerMessage,
  type TerminalClientMessage,
  type TerminalHandle,
  type TerminalQueuedCommand,
  type TerminalServerMessage,
  type TerminalTab,
  type TerminalSetupCommand,
} from "./terminal-overlay-types";
import { useErrorToast } from "../../app/AppToastContext";

const TerminalActions = lazy(() => import("./TerminalActions"));
const TerminalVariables = lazy(() => import("./TerminalVariables"));
const PythonRun = lazy(() => import("./PythonRun"));
const PythonReview = lazy(() => import("./PythonReview"));

const SUCCESS_STATUS_VISIBLE_MS = 6000;

export const TerminalOverlay = memo(function TerminalOverlay({
  open,
  disposeOnUnmount = false,
  connection,
  scope,
  tabs,
  onTabsChange,
  cwd,
  appId,
  workspaceName,
  queuedCommand,
  setupCommand,
  background = false,
  autoStart = true,
  onOutput,
  setupInput,
  onClose,
}: {
  open: boolean;
  disposeOnUnmount?: boolean;
  connection: ClientConnection | null;
  scope: TerminalScope;
  tabs: TerminalTab[];
  onTabsChange: Dispatch<SetStateAction<TerminalTab[]>>;
  cwd: string | null;
  appId: string | null;
  workspaceName: string | null;
  queuedCommand: TerminalQueuedCommand | null;
  setupCommand?: TerminalSetupCommand;
  background?: boolean;
  autoStart?: boolean;
  onOutput?: (data: string) => void;
  setupInput?: { id: number; data: string };
  onClose: () => void;
}) {
  const [activeTabIdsByScope, setActiveTabIdsByScope] = useState<Record<string, string | null>>({});
  const [socketOpen, setSocketOpen] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  useErrorToast(connectionError, { prefix: "Terminal" });
  const [pythonError, setPythonError] = useState<string | null>(null);
  useErrorToast(pythonError, { prefix: "Python" });
  const pythonWorkspace = usePythonWorkspace();
  const [socketRetryKey, setSocketRetryKey] = useState(0);
  const nextTabIndexRef = useRef(1);
  const terminalsRef = useRef<Map<string, TerminalHandle>>(new Map());
  const startedTabsRef = useRef<Set<string>>(new Set());
  const requested = useRef(new Set<string>());
  const pendingInputRef = useRef<Map<string, string[]>>(new Map());
  const successResetTimeoutsRef = useRef<Map<string, number>>(new Map());
  const socketRef = useRef<WebSocket | null>(null);
  const retryTimeoutRef = useRef<number | null>(null);
  const queuedCommandIdRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);
  const outputRef = useRef(onOutput);
  outputRef.current = onOutput;
  const setupInputIdRef = useRef<number | null>(null);
  const visibleRef = useRef(open);
  visibleRef.current = open;
  const hasTabs = tabs.length > 0;
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  const connectionKey = connection ? `${connection.serverUrl}|${connection.token}` : "disconnected";
  const activeScopeKey = terminalScopeKey(scope);
  const scopedTabs = useMemo(() => terminalTabsForScope(tabs, scope), [scope, tabs]);
  const activeTabId = activeTabIdsByScope[activeScopeKey] ?? scopedTabs[0]?.id ?? null;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const activeTab = useMemo(
    () => scopedTabs.find((tab) => tab.id === activeTabId) ?? scopedTabs[0] ?? null,
    [activeTabId, scopedTabs]
  );
  const variableTab = activeTab?.interpreter
    ? activeTab
    : scopedTabs.find((tab) => tab.pythonVariables?.selected);
  const reviewTab = scopedTabs.find((tab) => tab.review && tab.cwd === cwd && tab.appId === appId);
  function decide(approve: boolean) {
    if (reviewTab?.review)
      sendMessage({
        type: "python_decide",
        terminalId: reviewTab.id,
        requestId: reviewTab.review.requestId,
        approve,
      });
  }

  const setActiveScopeTabId = useCallback((tabId: string | null) => {
    setActiveTabIdsByScope((current) =>
      current[activeScopeKey] === tabId
        ? current
        : {
            ...current,
            [activeScopeKey]: tabId,
          }
    );
  }, [activeScopeKey]);

  const sendMessage = useCallback((message: TerminalClientMessage): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }, []);

  function inspectVariables(tab: TerminalTab) {
    pythonWorkspace?.showVariables();
    const requestId = crypto.randomUUID();
    const sent = socketOpen && tab.status === "running" && tab.python?.ready &&
      sendMessage({ type: "python_variables", terminalId: tab.id, requestId });
    setPythonError(null);
    onTabsChange(current => current.map(candidate => {
      const existing = candidate.pythonVariables;
      if (candidate.id === tab.id) {
        return { ...candidate, pythonVariables: { stale: true, ...existing, selected: true, requestId: sent ? requestId : undefined } };
      }
      return existing?.selected && terminalScopesEqual(tab.scope, candidate.scope)
        ? { ...candidate, pythonVariables: { ...existing, selected: false } } : candidate;
    }));
  }

  const clearSuccessReset = useCallback((terminalId: string) => {
    const timeout = successResetTimeoutsRef.current.get(terminalId);
    if (typeof timeout === "number") window.clearTimeout(timeout);
    successResetTimeoutsRef.current.delete(terminalId);
  }, []);

  const scheduleSuccessReset = useCallback(
    (terminalId: string, completedAt: number) => {
      clearSuccessReset(terminalId);
      const timeout = window.setTimeout(() => {
        successResetTimeoutsRef.current.delete(terminalId);
        onTabsChange((current) =>
          current.map((tab) =>
            tab.id === terminalId && tab.commandStatus === "success" && tab.updatedAt === completedAt
              ? {
                  ...tab,
                  commandStatus: "idle",
                  updatedAt: Date.now(),
                }
              : tab
          )
        );
      }, SUCCESS_STATUS_VISIBLE_MS);
      successResetTimeoutsRef.current.set(terminalId, timeout);
    },
    [clearSuccessReset, onTabsChange]
  );

  const addTab = useCallback(
    (interpreter?: string, restartOf?: TerminalTab) => {
      const index = nextTabIndexRef.current++;
      const id = createTerminalId();
      const now = Date.now();
      const nextTab: TerminalTab = {
        id,
        scope: restartOf?.scope ?? scope,
        interpreter,
        title: interpreter ? `Python ${index}` : `Shell ${index}`,
        cwd: restartOf ? restartOf.cwd : cwd,
        appId: restartOf ? restartOf.appId : appId,
        status: "connecting",
        commandStatus: "unknown",
        lastExitCode: null,
        lastCommand: null,
        shell: null,
        detail: labelForCwd(cwd ?? workspaceName),
        updatedAt: now,
      };
      onTabsChange((current) => [...current, nextTab]);
      setActiveScopeTabId(id);
      return id;
    },
    [appId, cwd, onTabsChange, scope, setActiveScopeTabId, workspaceName],
  );

  const closeTab = useCallback(
    (terminalId: string) => {
      sendMessage({ type: "kill", terminalId });
      clearSuccessReset(terminalId);
      requested.current.delete(terminalId);
      startedTabsRef.current.delete(terminalId);
      terminalsRef.current.delete(terminalId);
      pendingInputRef.current.delete(terminalId);
      onTabsChange((current) => {
        const closingTab = current.find((tab) => tab.id === terminalId) ?? null;
        const index = current.findIndex((tab) => tab.id === terminalId);
        const next = current.filter((tab) => tab.id !== terminalId);
        if (closingTab) {
          const closingScopeKey = terminalScopeKey(closingTab.scope);
          const nextScopeTabs = next.filter((tab) => terminalScopesEqual(tab.scope, closingTab.scope));
          setActiveTabIdsByScope((currentActive) => {
            if (currentActive[closingScopeKey] !== terminalId) return currentActive;
            return {
              ...currentActive,
              [closingScopeKey]: nextScopeTabs[Math.min(Math.max(index, 0), Math.max(nextScopeTabs.length - 1, 0))]?.id ?? null,
            };
          });
        }
        return next;
      });
    },
    [clearSuccessReset, onTabsChange, sendMessage]
  );

  const registerTerminal = useCallback((terminalId: string, handle: TerminalHandle) => {
    terminalsRef.current.set(terminalId, handle);
    return () => {
      if (terminalsRef.current.get(terminalId) === handle) terminalsRef.current.delete(terminalId);
    };
  }, []);

  const sendResize = useCallback(
    (terminalId: string, cols: number, rows: number) => {
      sendMessage({ type: "resize", terminalId, cols, rows });
    },
    [sendMessage]
  );

  const sendInput = useCallback(
    (terminalId: string, data: string) => {
      if (sendMessage({ type: "input", terminalId, data })) return;
      if (requested.current.has(terminalId)) return;
      const pending = pendingInputRef.current.get(terminalId) ?? [];
      pending.push(data);
      pendingInputRef.current.set(terminalId, pending);
    },
    [sendMessage]
  );

  const flushPendingInput = useCallback(
    (terminalId: string) => {
      const pending = pendingInputRef.current.get(terminalId);
      if (!pending?.length) return;
      pendingInputRef.current.delete(terminalId);
      for (const data of pending) sendMessage({ type: "input", terminalId, data });
    },
    [sendMessage]
  );

  const startTab = useCallback(
    (tab: TerminalTab): boolean => {
      const dimensions = terminalsRef.current.get(tab.id)?.prepareForStart() ?? {
        cols: DEFAULT_TERMINAL_COLS,
        rows: DEFAULT_TERMINAL_ROWS,
      };
      return sendMessage({
        type: tab.interpreter ? "start_python" : "start",
        interpreter: tab.interpreter,
        attachOnly: tab.attached || requested.current.has(tab.id),
        terminalId: tab.id,
        scope: tab.scope,
        cwd: tab.cwd,
        appId: tab.appId,
        cols: dimensions.cols,
        rows: dimensions.rows,
        setup: setupCommand,
      });
    },
    [sendMessage, setupCommand]
  );

  const handleServerMessage = useCallback((message: TerminalServerMessage) => {
    if (
      message.type === "python_image" ||
      message.type === "python_shared" ||
      message.type === "python_review"
    ) {
      onTabsChange((current) =>
        current.map((tab) => {
          if (tab.id !== message.terminalId) return tab;
          if (message.type === "python_image")
            return { ...tab, images: [...(tab.images ?? []).slice(-3), message.png] };
          if (message.type === "python_review") return { ...tab, review: message.request };
          return { ...tab, shared: message.enabled };
        }),
      );
      return;
    }
    if (message.type === "output") {
      if (message.data) outputRef.current?.(message.data);
      const terminal = terminalsRef.current.get(message.terminalId);
      if (message.snapshot) terminal?.replace(message.data);
      else terminal?.write(message.data);
      return;
    }
    if (message.type === "ready") {
      flushPendingInput(message.terminalId);
      if (visibleRef.current && message.terminalId === activeTabIdRef.current) {
        window.requestAnimationFrame(() => terminalsRef.current.get(message.terminalId)?.focus());
      }
      onTabsChange((current) =>
        current.map((tab) =>
          tab.id === message.terminalId
            ? {
                ...tab,
                cwd: message.cwd,
                attached: true,
                status: "running",
                shell: message.shell,
                python: message.python,
                detail: `${labelForCwd(message.cwd)}, pid ${message.pid}`,
                updatedAt: Date.now(),
              }
            : tab
        )
      );
      return;
    }
    if (message.type === "exit") {
      clearSuccessReset(message.terminalId);
      onTabsChange((current) =>
        current.map((tab) =>
          tab.id === message.terminalId
            ? {
                ...tab,
                status: "exited",
                shared: false,
                review: undefined,
                commandStatus: message.code === 0 ? tab.commandStatus : "failed",
                lastExitCode: message.code,
                pythonVariables: tab.pythonVariables && { ...tab.pythonVariables, stale: true, requestId: undefined },
                detail: exitDetail(message.code, message.signal),
                updatedAt: Date.now(),
              }
            : tab
        )
      );
      return;
    }
    if (message.type === "python_ready" || message.type === "python_busy") {
      onTabsChange(current => current.map(tab => {
        if (tab.id !== message.terminalId) return tab;
        if (message.type === "python_ready") {
          return { ...tab, python: { executable: message.executable, version: message.version, ready: true } };
        }
        return tab.python ? {
          ...tab,
          python: { ...tab.python, ready: false },
          pythonVariables: tab.pythonVariables && { ...tab.pythonVariables, stale: true },
        } : tab;
      }));
      return;
    }
    if (message.type === "python_variables") {
      onTabsChange(current => current.map(tab => tab.id === message.terminalId && tab.pythonVariables?.requestId === message.requestId
        ? { ...tab, pythonVariables: { ...tab.pythonVariables, rows: message.rows, capturedAt: Date.now(), stale: false, requestId: undefined } }
        : tab));
      return;
    }
    if (message.type === "python_action_error") {
      setPythonError(message.message);
      onTabsChange(current => current.map(tab => tab.id === message.terminalId && tab.pythonVariables?.requestId === message.requestId
        ? { ...tab, pythonVariables: { ...tab.pythonVariables, requestId: undefined, stale: true } }
        : tab));
      return;
    }
    if (message.type === "command_start") {
      clearSuccessReset(message.terminalId);
      onTabsChange((current) =>
        current.map((tab) =>
          tab.id === message.terminalId
            ? {
                ...tab,
                commandStatus: "running",
                lastCommand: message.command,
                updatedAt: Date.now(),
              }
            : tab
        )
      );
      return;
    }
    if (message.type === "command_end") {
      const updatedAt = Date.now();
      if (message.exitCode === 0) {
        scheduleSuccessReset(message.terminalId, updatedAt);
      } else {
        clearSuccessReset(message.terminalId);
      }
      onTabsChange((current) =>
        current.map((tab) =>
          tab.id === message.terminalId
            ? {
                ...tab,
                commandStatus: message.exitCode === 0 ? "success" : "failed",
                lastExitCode: message.exitCode,
                updatedAt,
              }
            : tab
        )
      );
      return;
    }
    if (message.type === "prompt_ready") {
      onTabsChange((current) =>
        current.map((tab) =>
          tab.id === message.terminalId && tab.commandStatus === "unknown"
            ? {
                ...tab,
                commandStatus: "idle",
                updatedAt: Date.now(),
              }
            : tab
        )
      );
      return;
    }
    if (message.type === "error") {
      if (!message.terminalId) {
        setConnectionError(message.message);
        return;
      }
      clearSuccessReset(message.terminalId);
      terminalsRef.current.get(message.terminalId)?.write(`\r\n\x1b[31m${message.message}\x1b[0m\r\n`);
      onTabsChange((current) =>
        current.map((tab) =>
          tab.id === message.terminalId
            ? {
                ...tab,
                status: "error",
                commandStatus: "failed",
                detail: message.message,
                updatedAt: Date.now(),
              }
            : tab
        )
      );
    }
  }, [clearSuccessReset, flushPendingInput, onTabsChange, scheduleSuccessReset]);

  useEffect(() => {
    return () => {
      for (const timeout of successResetTimeoutsRef.current.values()) window.clearTimeout(timeout);
      successResetTimeoutsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const currentConnection = connectionRef.current;
    if (!currentConnection || !hasTabs) {
      setSocketOpen(false);
      return undefined;
    }

    let closedByCleanup = false;
    setConnectionError(null);
    setSocketOpen(false);
    onTabsChange(current => {
      const next = current.map(tab => tab.pythonVariables && (!tab.pythonVariables.stale || tab.pythonVariables.requestId)
        ? { ...tab, pythonVariables: { ...tab.pythonVariables, stale: true, requestId: undefined } }
        : tab);
      return next.some((tab, index) => tab !== current[index]) ? next : current;
    });
    const socket = new WebSocket(terminalWebSocketUrl(currentConnection), terminalWebSocketProtocols(currentConnection));
    socketRef.current = socket;

    socket.addEventListener("open", () => {
      if (socketRef.current !== socket) return;
      startedTabsRef.current.clear();
      setConnectionError(null);
      setSocketOpen(true);
    });
    socket.addEventListener("message", (event) => {
      if (socketRef.current !== socket) return;
      const payload = parseServerMessage(String(event.data));
      if (payload) handleServerMessage(payload);
    });
    socket.addEventListener("close", () => {
      if (socketRef.current !== socket) return;
      socketRef.current = null;
      pendingInputRef.current.clear();
      startedTabsRef.current.clear();
      setSocketOpen(false);
      if (closedByCleanup) return;
      onTabsChange((current) =>
        current.map((tab) =>
          tab.status === "exited"
            ? tab
            : {
                ...tab,
                status: "connecting",
                detail: "Reconnecting",
                shared: false,
                review: undefined,
                pythonVariables: tab.pythonVariables && { ...tab.pythonVariables, requestId: undefined, stale: true },
                updatedAt: Date.now(),
              }
        )
      );
      if (retryTimeoutRef.current) window.clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = window.setTimeout(() => setSocketRetryKey((current) => current + 1), 900);
    });
    socket.addEventListener("error", () => {
      setConnectionError("Terminal connection failed");
    });

    return () => {
      closedByCleanup = true;
      if (retryTimeoutRef.current) {
        window.clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      if (disposeOnUnmount && socket.readyState === WebSocket.OPEN) {
        for (const terminalId of startedTabsRef.current) socket.send(JSON.stringify({ type: "kill", terminalId }));
      }
      if (socketRef.current === socket) {
        pendingInputRef.current.clear();
        socketRef.current = null;
      }
      socket.close();
    };
  }, [connectionKey, disposeOnUnmount, handleServerMessage, hasTabs, onTabsChange, socketRetryKey]);

  useEffect(() => {
    if (!socketOpen) return;
    for (const tab of tabs) {
      if (startedTabsRef.current.has(tab.id) || tab.status === "exited") continue;
      if (startTab(tab)) {
        requested.current.add(tab.id);
        startedTabsRef.current.add(tab.id);
      }
    }
  }, [socketOpen, startTab, tabs]);

  useEffect(() => {
    if (!open && !background) {
      wasOpenRef.current = false;
      return;
    }
    const openedNow = !wasOpenRef.current;
    wasOpenRef.current = true;
    const hasQueuedCommand = queuedCommand && queuedCommandIdRef.current !== queuedCommand.id && terminalQueuedCommandAppliesToScope(queuedCommand, scope);
    if (!connection || scopedTabs.length > 0 || (!hasQueuedCommand && (!autoStart || !openedNow))) return;
    addTab();
  }, [addTab, autoStart, background, connection, open, queuedCommand, scope, scopedTabs.length]);

  useEffect(() => {
    if (scopedTabs.length === 0) return;
    if (activeTabId && scopedTabs.some((tab) => tab.id === activeTabId)) return;
    setActiveScopeTabId(scopedTabs[0].id);
  }, [activeTabId, scopedTabs, setActiveScopeTabId]);

  useEffect(() => {
    if (!open || !activeTabId) return;
    const frame = window.requestAnimationFrame(() => {
      const terminal = terminalsRef.current.get(activeTabId);
      terminal?.fit();
      terminal?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTabId, open]);

  useEffect(() => {
    if (!open || !queuedCommand) return;
    if (!terminalQueuedCommandAppliesToScope(queuedCommand, scope)) return;
    if (queuedCommandIdRef.current === queuedCommand.id) return;
    // The opening effect owns initial tab creation; queuing a command must not create a second tab.
    if (scopedTabs.length === 0 || !activeTabId) return;
    const activeTab = scopedTabs.find((tab) => tab.id === activeTabId);
    if (activeTab?.interpreter) {
      const shell = scopedTabs.find(tab => !tab.interpreter && (tab.status === "running" || tab.status === "connecting"));
      if (shell) setActiveScopeTabId(shell.id);
      else addTab();
      return;
    }
    if (!activeTab || activeTab.status !== "running") return;
    if (sendMessage({ type: "input", terminalId: activeTab.id, data: `${queuedCommand.command}\n`, waitForPrompt: true })) {
      queuedCommandIdRef.current = queuedCommand.id;
    }
  }, [activeTabId, open, queuedCommand, scope, scopedTabs, sendMessage, addTab, setActiveScopeTabId]);

  useEffect(() => {
    if (!setupInput || setupInputIdRef.current === setupInput.id || !activeTabId) return;
    if (activeTab?.status !== "running") return;
    if (sendMessage({ type: "input", terminalId: activeTabId, data: setupInput.data })) setupInputIdRef.current = setupInput.id;
  }, [activeTab?.status, activeTabId, sendMessage, setupInput, socketOpen]);

  return <>
    <div className={`guake-terminal-overlay ${open ? "open" : ""}`} aria-hidden={!open} inert={open ? undefined : true}>
      <WorkspaceFrame panel="terminal" className="guake-terminal-panel" aria-label="Terminal">
        {!setupCommand && <TerminalToolbar key={pythonWorkspace?.owner ?? activeScopeKey} available={!!connection} visible={open} start={addTab} />}
        <div className="guake-terminal-tabs">
          <div className="guake-terminal-tab-list" role="tablist" aria-label="Terminal tabs">
            {scopedTabs.map((tab) => (
              <div
                key={tab.id}
                className={`guake-terminal-tab ${tab.id === activeTabId ? "active" : ""}`}
                role="tab"
                aria-selected={tab.id === activeTabId}
                title={tab.detail ?? tab.title}
              >
                <button type="button" className="guake-terminal-tab-main" onClick={() => setActiveScopeTabId(tab.id)}>
                  <span className={`terminal-status-dot ${tab.status}`} />
                  <span className="guake-terminal-tab-title">{tab.title}</span>
                </button>
                <button
                  type="button"
                  className="guake-terminal-tab-close"
                  title="Close tab"
                  aria-label={`Close ${tab.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (setupCommand) onClose();
                    else closeTab(tab.id);
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
          {!setupCommand && activeTab && <button type="button" className="guake-terminal-icon-button"
            title="Interrupt (Ctrl+C)" aria-label="Interrupt" disabled={!socketOpen || activeTab.status !== "running"}
            onClick={() => sendMessage({ type: "input", terminalId: activeTab.id, data: "\x03" })}>
            <Square size={14}/>
          </button>}
          {!setupCommand && (activeTab?.interpreter || pythonWorkspace?.selection) && <Suspense fallback={null}><TerminalActions key={JSON.stringify([activeScopeKey,activeTabId])}
            active={activeTab} visible={open} available={Boolean(connection)} connected={socketOpen}
            start={addTab} close={closeTab}
            run={(terminalId, code, source) => {
              setPythonError(null);
              return sendMessage({ type: "python_run", terminalId, requestId: crypto.randomUUID(), code, source });
            }}
            share={tab => sendMessage({
              type: "python_share", terminalId: tab.id, sessionId: tab.scope.id, enabled: !tab.shared,
            })}
            inspect={inspectVariables} /></Suspense>}
          <div className="guake-terminal-spacer" />
          {activeTab?.detail && <div className="guake-terminal-cwd"
            title={[activeTab.cwd, activeTab.python?.executable].filter(Boolean).join("\n")}>
            {activeTab.python ? `Python ${activeTab.python.version} / ` : ""}{activeTab.detail}
          </div>}
          <button type="button" className="guake-terminal-icon-button" title="Hide terminal" onClick={onClose}>
            <ChevronDown size={16} />
          </button>
        </div>
        <div
          className="guake-terminal-body"
          onPointerDown={() => {
            if (activeTabId) terminalsRef.current.get(activeTabId)?.focus();
          }}
        >
          {tabs.map((tab) => (
            <TerminalPane
              key={tab.id}
              tab={tab}
              active={terminalScopesEqual(tab.scope, scope) && tab.id === activeTabId}
              overlayOpen={open}
              registerTerminal={registerTerminal}
              onInput={sendInput}
              onResize={sendResize}
            />
          ))}
          {scopedTabs.length === 0 ? (
            <button type="button" className="guake-terminal-empty" onClick={() => addTab()}>
              <Plus size={16} />
              <span>New terminal tab</span>
            </button>
          ) : null}
          {!!activeTab?.images?.length && (
            <aside className="python-images" onPointerDown={event => event.stopPropagation()}>
              <button className="terminal-python" onClick={() => onTabsChange(tabs =>
                tabs.map(t => t.id === activeTab.id ? { ...t, images: undefined } : t)
              )}>Clear images</button>
              {activeTab.images.slice().reverse().map((png, i) => (
                <a key={i} href={"data:image/png;base64," + png} title="Download PNG" download={"preview-" + i + ".png"}>
                  <img alt={"Python output " + (activeTab.images!.length - i)} src={"data:image/png;base64," + png}/>
                </a>
              ))}
            </aside>
          )}
        </div>
      </WorkspaceFrame>
    </div>
    {!setupCommand && pythonWorkspace?.selection?.mode && <Suspense fallback={null}>
      <PythonRun tabs={scopedTabs} activeId={activeTabId} open={open} start={addTab}
        activate={setActiveScopeTabId} send={sendMessage} report={setPythonError}/>
    </Suspense>}
    {reviewTab?.review && createPortal(
      <Suspense fallback={null}><PythonReview reviewTab={reviewTab} decide={decide}/></Suspense>, document.body,
    )}
    {pythonWorkspace && !setupCommand && <WorkspaceDockBody tool="variables">
      <Suspense fallback={null}><TerminalVariables tab={variableTab} connected={socketOpen} refresh={() => { if (variableTab) inspectVariables(variableTab); }} /></Suspense>
    </WorkspaceDockBody>}
  </>;
});
