/// <reference types="vite/client" />

declare module "monaco-editor/esm/vs/basic-languages/*/*" {
  import type * as monaco from "monaco-editor";

  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/language/*/monaco.contribution" {
  const contribution: unknown;
  export default contribution;
}

declare module "monaco-editor/esm/vs/basic-languages/css/css" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/dockerfile/dockerfile" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/html/html" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/javascript/javascript" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/markdown/markdown" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/python/python" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/shell/shell" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/typescript/typescript" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module "monaco-editor/esm/vs/basic-languages/yaml/yaml" {
  import type * as monaco from "monaco-editor";
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

type OpenPondConnection = {
  serverUrl: string;
  token: string;
  platform: string;
  arch?: string;
};

type OpenPondDesktopRuntimeInfo = {
  version: string;
  releaseChannel: "stable" | "nightly";
  packaged: boolean;
  devMode: boolean;
  canReload: boolean;
};

type OpenPondLogLine = {
  file: string;
  line: string;
  timestamp: number;
  index: number;
};

type BrowserBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type BrowserCommandResult = {
  ok: boolean;
  error?: string;
};

type BrowserConversationInput = {
  conversationId: string;
};

type BrowserTabInput = BrowserConversationInput & {
  tabId: string;
};

type BrowserUrlInput = BrowserConversationInput & {
  url: string;
  explicitFile?: boolean;
};

type BrowserOpenInput = BrowserUrlInput;

type BrowserNewTabInput = BrowserConversationInput & {
  url?: string;
  explicitFile?: boolean;
};

type BrowserNavigateInput = BrowserTabInput & {
  url: string;
  explicitFile?: boolean;
};

type BrowserBoundsInput = BrowserConversationInput & {
  bounds: BrowserBounds | null;
};

type BrowserHarnessTargetInput = {
  snapshotId?: string;
  targetRef?: string;
  x?: number;
  y?: number;
};

type BrowserSnapshotInput = BrowserConversationInput & {
  tabId?: string;
  includeScreenshot?: boolean;
  maxTargets?: number;
};

type BrowserMoveCursorInput = BrowserConversationInput & BrowserHarnessTargetInput & {
  tabId?: string;
  waitAfterMoveMs?: number;
};

type BrowserClickInput = BrowserConversationInput & BrowserHarnessTargetInput & {
  tabId?: string;
  button?: "left" | "middle" | "right";
  clickCount?: 1 | 2;
};

type BrowserTypeTextInput = BrowserConversationInput & {
  tabId?: string;
  snapshotId?: string;
  targetRef?: string;
  text: string;
};

type BrowserKeyInput = BrowserConversationInput & {
  tabId?: string;
  key:
    | "Enter"
    | "Tab"
    | "Escape"
    | "Space"
    | "Backspace"
    | "Delete"
    | "ArrowUp"
    | "ArrowDown"
    | "ArrowLeft"
    | "ArrowRight"
    | "Home"
    | "End"
    | "PageUp"
    | "PageDown"
    | "Ctrl+L"
    | "Meta+L"
    | "Ctrl+R"
    | "Meta+R"
    | "Ctrl+A"
    | "Meta+A"
    | "Ctrl+C"
    | "Meta+C"
    | "Ctrl+V"
    | "Meta+V";
};

type BrowserScrollInput = BrowserConversationInput & BrowserHarnessTargetInput & {
  tabId?: string;
  deltaX?: number;
  deltaY: number;
};

type BrowserHarnessResult = {
  ok: boolean;
  output: string;
  data?: Record<string, unknown>;
  metadata?: {
    activeTabId?: string;
    title?: string;
    url?: string;
    openTabIds?: string[];
    cursor?: { x: number; y: number };
    snapshotId?: string;
    screenshot?: { tabId: string; url: string };
  };
};

type BrowserExtension = { fromStore: boolean; hasOptions: boolean; id: string; name: string; version: string; icon?: string };

type BrowserTabState = {
  id: string;
  url: string;
  title: string | null;
  faviconUrl: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
};

type BrowserConversationState = {
  conversationId: string;
  activeTabId: string | null;
  tabs: BrowserTabState[];
};

type BrowserRevealRequest = BrowserConversationInput & {
  reason: "model_tool";
};

type BrowserDiagnostics = {
  activeConversationId: string | null;
  attachedRuntimeCount: number;
  limits: {
    conversationInactiveViewLimit: number;
    globalWarmViewLimit: number;
    idleViewTtlMs: number;
  };
  pendingStateEmitCount: number;
  pendingTabPersistCount: number;
  recentEvictions: Array<{
    at: number;
    conversationId: string;
    reason: "idle_ttl" | "conversation_inactive_limit" | "global_warm_view_limit";
    runtimeCount: number;
    tabId: string;
  }>;
  runtimeCount: number;
};

interface Window {
  openpond?: {
    composerDrafts?: {
      read(scope: string): { value: string; revision: number } | null;
      save(scope: string, expected: number | null, value: string): number | null;
    };
    workspaceLayouts?: {
      read(scope: string): Promise<{ value: string; revision: number } | null>;
      save(request: { scope: string; expected: number | null; value: string; preserve: boolean }): Promise<number | null>;
    };
    analytics?: {
      account: (value: { state: import("@openpond/contracts").AccountState["state"]; userId: string | null; baseUrl: string | null }, loginSucceeded: boolean) => Promise<void>;
    };
    setAppearance?: (preference: "light" | "dark" | "system") => Promise<void>;
    updates?: import("@openpond/contracts").DesktopUpdatesBridge;
    notify?: (input: { id: string; title: string; body: string; ponder?: boolean }) => Promise<boolean>;
    teamInbox?: {
      sync(ids: string[]): Promise<boolean>;
      onOpen(callback: (id: string) => void): () => void;
    };
    onPonderNotification?: (callback: (payload: { id: string }) => void) => () => void;
    getConnection: () => Promise<OpenPondConnection>;
    watchService?: (action:"status" | "install" | "remove") => Promise<{available:boolean; installed:boolean}>;
    openCodexThread?: (input: { threadId: string }) => Promise<void>;
    getDesktopRuntimeInfo?: () => Promise<OpenPondDesktopRuntimeInfo>;
    reloadDesktopApp?: () => Promise<{ ok: boolean; error?: string }>;
    browser?: {
      capturePage: (input: BrowserTabInput & { mode: import("@openpond/contracts/browser-snapshots").BrowserCaptureMode }) => Promise<import("@openpond/contracts/browser-snapshots").BrowserCaptureResult>;
      cancelCapture: (input: BrowserTabInput) => Promise<BrowserCommandResult>;
      captureHtml: (input: import("@openpond/contracts/browser-snapshots").BrowserDomCapture) => Promise<import("@openpond/contracts/browser-snapshots").BrowserCaptureResult>;
      open: (input: BrowserOpenInput) => Promise<BrowserCommandResult>;
      newTab: (input: BrowserNewTabInput) => Promise<BrowserCommandResult>;
      selectTab: (input: BrowserTabInput) => Promise<BrowserCommandResult>;
      closeTab: (input: BrowserTabInput) => Promise<BrowserCommandResult>;
      navigate: (input: BrowserNavigateInput) => Promise<BrowserCommandResult>;
      back: (input: BrowserTabInput) => Promise<BrowserCommandResult>;
      forward: (input: BrowserTabInput) => Promise<BrowserCommandResult>;
      reload: (input: BrowserTabInput) => Promise<BrowserCommandResult>;
      stop: (input: BrowserTabInput) => Promise<BrowserCommandResult>;
      close: (input: BrowserConversationInput) => Promise<BrowserCommandResult>;
      clearData: (input: BrowserConversationInput) => Promise<BrowserCommandResult>;
      extensions?: {
        getState: () => Promise<{ developerMode: boolean; items: BrowserExtension[] }>;
        setDeveloperMode: (enabled: boolean) => Promise<void>;
        load: () => Promise<string | undefined>;
        loadStore: (listing: string, sites?: string) => Promise<string | undefined>;
        review: (id: string) => Promise<void>;
        options: (id: string) => Promise<void>;
        remove: (id: string) => Promise<void>;
        open: (id: string) => Promise<void>;
        onChange: (callback: () => void) => () => void;
      };
      openExternal: (input: BrowserTabInput | BrowserUrlInput) => Promise<BrowserCommandResult>;
      setBounds: (input: BrowserBoundsInput) => Promise<BrowserCommandResult>;
      getState: (input: BrowserConversationInput) => Promise<BrowserConversationState>;
      diagnostics: () => Promise<BrowserDiagnostics>;
      snapshot: (input: BrowserSnapshotInput) => Promise<BrowserHarnessResult>;
      moveCursor: (input: BrowserMoveCursorInput) => Promise<BrowserHarnessResult>;
      click: (input: BrowserClickInput) => Promise<BrowserHarnessResult>;
      typeText: (input: BrowserTypeTextInput) => Promise<BrowserHarnessResult>;
      key: (input: BrowserKeyInput) => Promise<BrowserHarnessResult>;
      scroll: (input: BrowserScrollInput) => Promise<BrowserHarnessResult>;
      onState: (callback: (state: BrowserConversationState) => void) => () => void;
      onRevealRequest: (callback: (request: BrowserRevealRequest) => void) => () => void;
    };
    files?: {
      saveImage?: (input: { url: string; suggestedName: string }) => Promise<{
        ok: boolean; canceled: boolean; path?: string; error?: string;
      }>;
      reveal: (input: { path: string }) => Promise<{ ok: boolean; error?: string }>;
      saveAs: (input: { path: string; suggestedName: string }) => Promise<{
        ok: boolean;
        canceled: boolean;
        path?: string | null;
        error?: string;
      }>;
    };
    beginStartupExit?: () => Promise<void>;
    presentStartup?: (ready: boolean) => Promise<void>;
    retryStartup?: () => Promise<{ ok: boolean; error?: string }>;
    openLogsFolder?: () => Promise<{ ok: boolean; error?: string }>;
    readRecentLogs?: (lineLimit?: number) => Promise<
      | { ok: true; logDir: string; lineLimit: number; lines: OpenPondLogLine[] }
      | { ok: false; error: string }
    >;
    copyRecentLogs?: (lineLimit?: number) => Promise<{ ok: boolean; lines?: number; error?: string }>;
    exportDiagnostics?: () => Promise<{ ok: boolean; path?: string; error?: string }>;
    selectFolder?: () => Promise<{ canceled: boolean; path: string | null }>;
    selectTasksetPackage?: () => Promise<{ canceled: boolean; path: string | null }>;
    selectRetainedEvaluationPages?: (folderPath: string) => Promise<string[]>;
    requestMicrophoneAccess?: () => Promise<boolean>;
    logRendererError?: (payload: unknown) => Promise<boolean>;
    minimizeWindow?: () => Promise<boolean>;
    toggleMaximizeWindow?: () => Promise<boolean>;
    closeWindow?: () => Promise<boolean>;
  };
}
