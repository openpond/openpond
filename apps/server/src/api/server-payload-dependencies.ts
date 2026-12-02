import type { CodexStatus, RuntimeEvent } from "@openpond/contracts";
import type { SqliteStore } from "../store/store.js";
import type { AccountAuthorityChange } from "../runtime/account-authority-change.js";

export type ServerPayloadDependencies = {
  attachmentRootDir?: string;
  store: SqliteStore;
  storeDir: string;
  providersFilePath: string;
  serverId: string;
  host: string;
  getActualPort: () => number;
  startedAt: string;
  version: string;
  runtimeVersion: string;
  getCodexStatus: () => CodexStatus;
  refreshCodexStatus?: (force?: boolean) => Promise<CodexStatus>;
  appendRuntimeEvent: (runtimeEvent: RuntimeEvent) => Promise<void>;
  isClosing: () => boolean;
  changeAccountAuthority?: AccountAuthorityChange;
};
