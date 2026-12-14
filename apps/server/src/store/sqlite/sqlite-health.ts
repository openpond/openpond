import { unlink } from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile, PersistenceError, readOptionalFile } from "@openpond/persistence";
import type { StorageStartupProgress } from "@openpond/runtime/ready-line-parser";
import { CURRENT_SQLITE_SCHEMA_VERSION } from "../store-schema.js";

const SQLITE_HEALTH_RETRY_DELAYS_MS = [50, 100, 200, 400, 800] as const;

export type StartupCheck = "schema" | "database";

function recoveryMarker(home: string): string {
  return path.join(home, "runtime", "sqlite-recovery-required");
}

export async function checkSqliteStartup(input: {
  home: string;
  version: number;
  startupCheck: StartupCheck;
  check: (scope: StartupCheck) => Promise<void>;
  progress?: (progress: StorageStartupProgress) => void;
}): Promise<void> {
  const marker = recoveryMarker(input.home);
  const recovering = await readOptionalFile(marker) !== null;
  // On an ordinary reopen, check the schema and let the store read its startup
  // records without also walking every page of the event history.
  if (input.startupCheck === "schema" && input.version === CURRENT_SQLITE_SCHEMA_VERSION && !recovering) {
    await input.check("schema");
    return;
  }
  const upgrading = input.version < CURRENT_SQLITE_SCHEMA_VERSION;
  input.progress?.({
    phase: "verify",
    message: upgrading ? "Checking your data before the upgrade" : "Checking your local database",
  });
  await input.check("database");
  if (recovering) await unlink(marker);
  // Upgrades keep the storage deadline until the migration commits.
  if (!upgrading) input.progress?.({ phase: "complete", message: "Database verified. Starting OpenPond" });
}

export async function failSqliteStartup(home: string, storePath: string, error: unknown): Promise<never> {
  if (!isConfirmedSqliteCorruption(error)) throw error;
  // The recovery UI can retry after the interrupted runtime's endpoint has
  // been removed. Never let a schema-only check clear a known failure.
  await atomicWriteFile(recoveryMarker(home), "1");
  throw new PersistenceError({
    code: "DATABASE_RECOVERY_REQUIRED", path: storePath,
    message: "The authoritative database failed its integrity check.",
    action: "Restore a verified backup into a separate home. Existing history has been preserved.",
  }, { cause: error });
}

export type SqliteHealthRetry = {
  attempt: number;
  retryDelayMs: number;
  error: unknown;
};

export class SqliteIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SqliteIntegrityError";
  }
}

export function isConfirmedSqliteCorruption(error: unknown): boolean {
  if (error instanceof SqliteIntegrityError) return true;
  const code = sqliteErrorCode(error);
  if (code === "SQLITE_CORRUPT" || code === "SQLITE_NOTADB") return true;
  const message = sqliteErrorMessage(error);
  return message.includes("database disk image is malformed") ||
    message.includes("file is not a database") ||
    message.includes("file is encrypted or is not a database");
}

export async function retrySqliteHealthCheck(input: {
  check: () => Promise<void>;
  onRetry?: (retry: SqliteHealthRetry) => void;
}): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await input.check();
      return;
    } catch (error) {
      const retryDelayMs = SQLITE_HEALTH_RETRY_DELAYS_MS[attempt];
      if (!isTransientSqliteAvailabilityError(error) || retryDelayMs === undefined) throw error;
      input.onRetry?.({ attempt: attempt + 1, retryDelayMs, error });
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
}

function sqliteErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code.toUpperCase() : null;
}

function sqliteErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
}

function isTransientSqliteAvailabilityError(error: unknown): boolean {
  const code = sqliteErrorCode(error);
  if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED") return true;
  const message = sqliteErrorMessage(error);
  return message.includes("database is locked") || message.includes("database is busy");
}
