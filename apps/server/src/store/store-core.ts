import type { StorageStartupProgress } from "@openpond/runtime/ready-line-parser";
import { withFileLock } from "@openpond/persistence";
import { PersistenceError } from "@openpond/persistence";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Approval, RuntimeEvent, Session, Turn } from "@openpond/contracts";
import type { Logger } from "@openpond/logging";
import type { PayloadRow, StoreData } from "../types.js";
import { now } from "../utils.js";
import { CURRENT_SQLITE_SCHEMA_VERSION, SQLITE_CREATE_SCHEMA_SQL } from "./store-schema.js";
import { normalizeSessionPayload, readStoreMetadata } from "./store-persistence.js";
import {
  createCreateImproveRunTables,
  createGraderAuditTables,
  createTaskAttemptArtifactTables,
  createTaskCreationProjectionTables,
  createTasksetRevisionTables,
  createTrainingReceiptAndModelBindingTables,
} from "./store-continuous-improvement-schema.js";
import { createPreferenceComparisonTables } from "./store-preference-comparison-schema.js";
import { createDatasetImportTables as ensureDatasetImportTables } from "./store-dataset-schema.js";
import { createSidebarFileBookmarkTables as ensureSidebarFileBookmarkTables } from "./store-sidebar-file-bookmark-schema.js";
import { createChatWorkflowTables as ensureChatWorkflowTables } from "./store-chat-workflow-schema.js";
import { createHarnessWorkspaceTables as ensureHarnessWorkspaceTables } from "./store-harness-workspace-schema.js";
import type { OpenPondSqliteConnection } from "./sqlite/sqlite-driver.js";
import { openNodeSqliteConnection } from "./sqlite/sqlite-driver-node.js";
import {
  isConfirmedSqliteCorruption,
  retrySqliteHealthCheck,
  SqliteIntegrityError,
} from "./sqlite/sqlite-health.js";
import {
  threadDetailProjectionFromRow,
  threadDetailProjectionPayload,
  type ThreadDetailProjection,
  type ThreadDetailProjectionRow,
} from "./store-codecs.js";
import { SQLITE_MIGRATIONS } from "./store-migrations.js";
import {
  resetLegacySubagentRuntimeEvents as resetLegacySubagentRuntimeEventsMigration,
  resetLegacySubagentTransportState as resetLegacySubagentTransportStateMigration,
} from "./store-subagent-migrations.js";
import {
  allowModelRunsWithoutVersion as allowModelRunsWithoutVersionMigration,
  createModelProjectTables as migrateModelProjectTables,
} from "./store-model-run-migration.js";
import {
  consolidateModelProjectTrainingSetup as consolidateModelProjectTrainingSetupMigration,
  repairUnverifiableLearnedPreferenceBindings as repairUnverifiableLearnedPreferenceBindingsMigration,
} from "./store-model-project-training-setup-migration.js";
import {
  createModelLifecycleTables as migrateModelLifecycleTables,
} from "./store-model-lifecycle-migration.js";
import { retireGoalAndInsightsStorageState } from "./store-goal-insights-retirement.js";
import { TRAINING_TABLES_SQL } from "./store-training-base-schema.js";
import { LEARNING_TABLES_SQL } from "./store-learning-schema.js";
import { MODEL_PROJECT_AUTHORING_TABLES_SQL } from "./store-model-project-authoring-schema.js";
import { pruneMigrationBackups } from "./store-backup-retention.js";
import { ensureMigrationBackup } from "./store-migration-backup.js";
import { LOCAL_PONDER_SCHEMA } from "./local-ponder.js";
import { TASK_INBOX_SCHEMA_SQL } from "./store-task-inbox-schema.js";
import { CHAT_RESOURCE_TABLES_SQL } from "./store-chat-resource-schema.js";
import { migrateLocalDatasetStorage } from "./store-local-dataset-storage.js";
import type { SqliteDomainContext } from "./store-domain.js";

type UserVersionRow = { user_version: number };
type QuickCheckRow = { quick_check: string };
type TableInfoRow = { name: string };

const SQLITE_OPEN_RETRY_DELAYS_MS = [0, 100, 250, 500] as const;

export type SqliteStoreCoreOptions = {
  onMigrationProgress?: (progress: StorageStartupProgress) => void;
  logger?: Logger;
};

export class SqliteStoreCore {
  async createChatResourceTables(): Promise<void> { await this.exec(CHAT_RESOURCE_TABLES_SQL); }
  async deduplicateLocalDatasetStorage(): Promise<void> {
    this.compactDatasetMigration = migrateLocalDatasetStorage(this.database);
  }
  async createTaskInboxTables(): Promise<void> {
    await this.exec(TASK_INBOX_SCHEMA_SQL);
    await this.exec(LOCAL_PONDER_SCHEMA);
  }
  async createLearningTables(): Promise<void> {
    await this.exec(LEARNING_TABLES_SQL);
  }

  async createModelProjectAuthoringTables(): Promise<void> {
    await this.exec(MODEL_PROJECT_AUTHORING_TABLES_SQL);
  }

  readonly storePath: string;
  readonly home: string;
  protected data: Omit<StoreData, "events"> = { sessions: [], turns: [], approvals: [] };
  protected ready: Promise<void>;
  protected db: OpenPondSqliteConnection | null = null;
  protected writeQueue: Promise<void> = Promise.resolve();
  private compactDatasetMigration = false;
  protected readonly logger?: Logger;
  protected readonly onMigrationProgress?: (progress: StorageStartupProgress) => void;

  constructor(storeDir: string, options: SqliteStoreCoreOptions = {}) {
    this.home = path.resolve(storeDir);
    this.storePath = path.join(this.home, "state", "state.sqlite");
    this.logger = options.logger;
    this.onMigrationProgress = options.onMigrationProgress;
    this.ready = this.load(storeDir);
  }

  protected domainContext(): SqliteDomainContext {
    const owner = this;
    return {
      get home() { return owner.home; },
      get storePath() { return owner.storePath; },
      get logger() { return owner.logger; },
      get ready() { return owner.ready; },
      get db() { return owner.db; },
      get database() { return owner.database; },
      get writeQueue() { return owner.writeQueue; },
      set writeQueue(value) { owner.writeQueue = value; },
    };
  }

  async recentTurns(limit = 2_000): Promise<Turn[]> {
    await this.ready;
    await this.writeQueue;
    const boundedLimit = Math.max(1, Math.min(10_000, Math.trunc(limit)));
    const rows = await this.all<PayloadRow>(
      "SELECT payload FROM turns ORDER BY sort_index DESC LIMIT ?",
      [boundedLimit],
    );
    return rows.map((row) => JSON.parse(row.payload) as Turn).reverse();
  }

  protected async load(storeDir: string): Promise<void> {
    await fs.mkdir(path.dirname(this.storePath), { recursive: true, mode: 0o700 });
    await withFileLock(path.join(storeDir, "runtime", "schema-migration"), async () => {
      const hadDatabase = await this.fileExists(this.storePath);
      await this.openDatabaseWithRecovery();
      const protectedBackup = await this.runMigrations(storeDir, hadDatabase);
      this.data = await readStoreMetadata({
        allPayloadRows: (sql, params) => this.all<PayloadRow>(sql, params),
      });
      // Never prune when migration or loading failed. Serialize pruning with
      // migration ownership so another process cannot remove a retry snapshot.
      await pruneMigrationBackups(storeDir, { protectedBackup })
        .then(({ removed, retained }) => {
          if (removed.length) this.logger?.info("sqlite migration backups pruned", { removed, retained, storePath: this.storePath });
        })
        .catch(error => this.logger?.warn("sqlite migration backup pruning failed", { error, storePath: this.storePath }));
      if (this.compactDatasetMigration) {
        // VACUUM must follow COMMIT. Failure leaves the migrated data intact and
        // its freed pages reusable; do not turn successful recovery into a failed startup.
        try { await this.exec("VACUUM"); }
        catch (error) { this.logger?.warn("sqlite dataset compaction deferred", { error, storePath: this.storePath }); }
      }
    }, 300_000).catch(async error => {
      await this.closeDatabaseHandle();
      throw error;
    });
  }

  protected async configureDatabase(): Promise<void> {
    await this.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = FULL;
    `);
  }

  protected async assertHealthyDatabase(): Promise<void> {
    const rows = await this.all<QuickCheckRow>("PRAGMA quick_check");
    const failures = rows.map((row) => row.quick_check).filter((value) => value !== "ok");
    if (failures.length > 0) {
      throw new SqliteIntegrityError(`SQLite quick_check failed: ${failures.join("; ")}`);
    }
  }

  protected async assertHealthyDatabaseWithRetry(): Promise<void> {
    await retrySqliteHealthCheck({
      check: () => this.assertHealthyDatabase(),
      onRetry: ({ attempt, retryDelayMs, error }) => {
        this.logger?.warn("sqlite health check temporarily unavailable; retrying", {
          storePath: this.storePath,
          attempt,
          retryDelayMs,
          error,
        });
      },
    });
  }

  protected async runMigrations(storeDir: string, hadDatabase: boolean): Promise<string | undefined> {
    const currentVersion = await this.userVersion();
    if (currentVersion > CURRENT_SQLITE_SCHEMA_VERSION) {
      throw new Error(`SQLite schema version ${currentVersion} is newer than this app supports (${CURRENT_SQLITE_SCHEMA_VERSION})`);
    }
    if (currentVersion === CURRENT_SQLITE_SCHEMA_VERSION) return;

    this.onMigrationProgress?.({ phase: "backup", message: "Preparing your data upgrade" });
    // Normalize the WAL before fingerprinting so a rolled-back attempt can
    // reuse its verified snapshot after closing and reopening the database.
    const checkpoint = await this.get<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)", []);
    if (checkpoint?.busy) throw new Error("Database is busy; close other OpenPond processes before upgrading its schema.");
    await this.exec("BEGIN IMMEDIATE");
    try {
      // A separate process may have upgraded while this connection waited.
      if (await this.userVersion() !== currentVersion) throw new Error("Database schema changed while preparing migration; retry startup.");
      const backupDir = hadDatabase ? await ensureMigrationBackup({ storeDir, storePath: this.storePath, sourceVersion: currentVersion, logger: this.logger, onProgress: this.onMigrationProgress }) : undefined;
      for (const migration of SQLITE_MIGRATIONS.filter(candidate => candidate.version > currentVersion)) {
        this.onMigrationProgress?.({ phase: "migrate", message: "Updating your local data" });
        this.logger?.info("sqlite migration applying", { version: migration.version, storePath: this.storePath });
        await migration.run(this);
        await this.exec(`PRAGMA user_version = ${migration.version}`);
      }
      this.onMigrationProgress?.({ phase: "verify", message: "Verifying your updated data" });
      await this.assertHealthyDatabaseWithRetry();
      await this.exec("COMMIT");
      this.onMigrationProgress?.({ phase: "complete", message: "Data upgrade complete. Starting OpenPond" });
      this.logger?.info("sqlite migration completed", { fromVersion: currentVersion, version: CURRENT_SQLITE_SCHEMA_VERSION, storePath: this.storePath });
      return backupDir;
    } catch (error) {
      await this.exec("ROLLBACK").catch(() => undefined);
      this.logger?.error("sqlite migration failed; upgrade rolled back", { fromVersion: currentVersion, error });
      throw error;
    }
  }

  protected async userVersion(): Promise<number> {
    const row = await this.get<UserVersionRow>("PRAGMA user_version", []);
    return row?.user_version ?? 0;
  }

  protected async openDatabaseWithRecovery(): Promise<void> {
    try {
      this.db = await this.openDatabaseWithRetry();
      await this.configureDatabase();
      if (await this.userVersion() < CURRENT_SQLITE_SCHEMA_VERSION) {
        this.onMigrationProgress?.({ phase: "verify", message: "Checking your data before the upgrade" });
      }
      await this.assertHealthyDatabaseWithRetry();
    } catch (error) {
      await this.closeDatabaseHandle();
      if (isConfirmedSqliteCorruption(error)) throw new PersistenceError({
        code: "DATABASE_RECOVERY_REQUIRED", path: this.storePath,
        message: "The authoritative database failed its integrity check.",
        action: "Restore a verified backup into a separate home. Existing history has been preserved.",
      }, { cause: error });
      throw error;
    }
  }

  protected async openDatabaseWithRetry(): Promise<OpenPondSqliteConnection> {
    let lastError: unknown = null;
    for (const delayMs of SQLITE_OPEN_RETRY_DELAYS_MS) {
      if (delayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
      try {
        return await this.openDatabase(this.storePath);
      } catch (error) {
        lastError = error;
      }
    }
    this.logger?.error("sqlite open failed; preserving database files", {
      storePath: this.storePath,
      attempts: SQLITE_OPEN_RETRY_DELAYS_MS.length,
      error: lastError,
    });
    throw lastError;
  }

  protected databaseFiles(): string[] {
    return [this.storePath, `${this.storePath}-wal`, `${this.storePath}-shm`];
  }

  protected async fileExists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async createSchema(): Promise<void> {
    await this.exec(SQLITE_CREATE_SCHEMA_SQL);
    await this.exec(LOCAL_PONDER_SCHEMA);
  }

  async createWorkEvidenceTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS work_evidence_receipts (
        id TEXT PRIMARY KEY,
        source_revision_hash TEXT NOT NULL UNIQUE,
        source_session_id TEXT NOT NULL,
        source_turn_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS work_evidence_source_idx
        ON work_evidence_receipts(source_session_id, source_turn_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS work_feedback_receipts (
        id TEXT PRIMARY KEY,
        evidence_receipt_id TEXT NOT NULL,
        output_revision_hash TEXT,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS work_feedback_evidence_idx
        ON work_feedback_receipts(evidence_receipt_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS work_feedback_output_idx
        ON work_feedback_receipts(output_revision_hash, created_at ASC);
    `);
  }

  async createHarnessWorkspaceTables(): Promise<void> {
    await ensureHarnessWorkspaceTables((sql) => this.exec(sql));
    await this.addColumnIfMissing(
      "harness_evaluation_review_settings",
      "activity_enabled",
      "INTEGER NOT NULL DEFAULT 0",
    );
    await this.addColumnIfMissing(
      "harness_evaluation_review_settings",
      "activity_batch_size",
      "INTEGER NOT NULL DEFAULT 10",
    );
  }

  async createSidebarFileBookmarkTables(): Promise<void> {
    await ensureSidebarFileBookmarkTables((sql) => this.exec(sql));
  }

  async createEventTurnIndex(): Promise<void> {
    await this.exec("CREATE INDEX IF NOT EXISTS events_turn_sequence_idx ON events(turn_id, sequence)");
  }

  async createHotQueryIndexes(): Promise<void> {
    await this.addColumnIfMissing("turns", "provider_turn_id", "TEXT");
    await this.addColumnIfMissing("turns", "status", "TEXT");
    await this.backfillTurnQueryColumns();
    await this.exec(`
      CREATE INDEX IF NOT EXISTS turns_session_sort_idx ON turns(session_id, sort_index DESC);
      CREATE INDEX IF NOT EXISTS turns_session_status_sort_idx ON turns(session_id, status, sort_index DESC);
      CREATE INDEX IF NOT EXISTS turns_provider_turn_id_idx ON turns(provider_turn_id);
      CREATE INDEX IF NOT EXISTS events_session_sort_idx ON events(session_id, sort_index);
      CREATE INDEX IF NOT EXISTS approvals_status_sort_idx ON approvals(status, sort_index);
    `);
  }

  async createReadModelTables(): Promise<void> {
    await this.addColumnIfMissing("events", "sequence", "INTEGER");
    await this.run("UPDATE events SET sequence = sort_index + 1 WHERE sequence IS NULL", []);
    await this.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS events_sequence_idx ON events(sequence);
      CREATE INDEX IF NOT EXISTS events_session_sequence_idx ON events(session_id, sequence);

      CREATE TABLE IF NOT EXISTS projection_session_shells (
        id TEXT PRIMARY KEY,
        sort_index INTEGER NOT NULL,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projection_thread_details (
        session_id TEXT PRIMARY KEY,
        event_count INTEGER NOT NULL,
        latest_event_sequence INTEGER NOT NULL,
        latest_event_at TEXT,
        latest_turn_id TEXT,
        latest_turn_status TEXT,
        pending_approval_count INTEGER NOT NULL,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projection_approvals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        status TEXT NOT NULL,
        sort_index INTEGER NOT NULL,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS projection_approvals_status_sort_idx
        ON projection_approvals(status, sort_index);

      CREATE TABLE IF NOT EXISTS projection_latest_turns (
        session_id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL,
        status TEXT NOT NULL,
        sort_index INTEGER NOT NULL,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    await this.rebuildReadModels();
  }

  async createModelUsageTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS model_usage_records (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        request_ordinal INTEGER NOT NULL,
        session_id TEXT,
        turn_id TEXT,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        route TEXT NOT NULL,
        source TEXT NOT NULL,
        request_kind TEXT NOT NULL,
        visibility TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        duration_ms INTEGER,
        first_token_ms INTEGER,
        prompt_tokens INTEGER,
        cached_prompt_tokens INTEGER,
        uncached_prompt_tokens INTEGER,
        cache_write_prompt_tokens INTEGER,
        cache_telemetry_source TEXT,
        completion_tokens INTEGER,
        total_tokens INTEGER,
        error_type TEXT,
        error_message TEXT,
        attribution_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS model_usage_started_at_idx
        ON model_usage_records(started_at);

      CREATE INDEX IF NOT EXISTS model_usage_provider_model_started_idx
        ON model_usage_records(provider, model, started_at);

      CREATE INDEX IF NOT EXISTS model_usage_session_turn_ordinal_idx
        ON model_usage_records(session_id, turn_id, request_ordinal);

      CREATE INDEX IF NOT EXISTS model_usage_request_kind_started_idx
        ON model_usage_records(request_kind, started_at);

      CREATE INDEX IF NOT EXISTS model_usage_visibility_started_idx
        ON model_usage_records(visibility, started_at);

      CREATE INDEX IF NOT EXISTS model_usage_status_started_idx
        ON model_usage_records(status, started_at);
    `);
    await this.addColumnIfMissing("model_usage_records", "cached_prompt_tokens", "INTEGER");
    await this.addColumnIfMissing("model_usage_records", "uncached_prompt_tokens", "INTEGER");
    await this.addColumnIfMissing("model_usage_records", "cache_write_prompt_tokens", "INTEGER");
    await this.addColumnIfMissing("model_usage_records", "cache_telemetry_source", "TEXT");
  }

  async createLocalAgentScheduleTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS local_agent_schedules (
        id TEXT PRIMARY KEY,
        local_project_id TEXT NOT NULL,
        schedule_name TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        next_run_at TEXT,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS local_agent_schedules_project_name_idx
        ON local_agent_schedules(local_project_id, schedule_name);

      CREATE INDEX IF NOT EXISTS local_agent_schedules_due_idx
        ON local_agent_schedules(enabled, next_run_at);

      CREATE TABLE IF NOT EXISTS local_agent_schedule_runs (
        id TEXT PRIMARY KEY,
        schedule_id TEXT NOT NULL,
        local_project_id TEXT NOT NULL,
        schedule_name TEXT NOT NULL,
        scheduled_for TEXT NOT NULL,
        trigger TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS local_agent_schedule_runs_schedule_time_idx
        ON local_agent_schedule_runs(schedule_id, scheduled_for, trigger);

      CREATE INDEX IF NOT EXISTS local_agent_schedule_runs_schedule_idx
        ON local_agent_schedule_runs(schedule_id, created_at DESC);
    `);
  }
  async createChatWorkflowTables(): Promise<void> { return ensureChatWorkflowTables((sql) => this.exec(sql)); }
  async createSubagentTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS subagent_runs (
        id TEXT PRIMARY KEY,
        parent_session_id TEXT NOT NULL,
        parent_turn_id TEXT,
        child_session_id TEXT,
        role_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS subagent_runs_parent_session_status_idx
        ON subagent_runs(parent_session_id, status, updated_at DESC);

      CREATE INDEX IF NOT EXISTS subagent_runs_child_session_idx
        ON subagent_runs(child_session_id);

      CREATE TABLE IF NOT EXISTS subagent_messages (
        id TEXT PRIMARY KEY,
        from_run_id TEXT NOT NULL,
        to_run_id TEXT,
        to_role TEXT,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS subagent_messages_receiver_created_idx
        ON subagent_messages(to_run_id, to_role, created_at);
    `);
  }

  async retireGoalAndInsightsStorage(): Promise<void> {
    await retireGoalAndInsightsStorageState({
      all: (sql, params) => this.all(sql, params),
      get: (sql, params = []) => this.get(sql, params),
      run: (sql, params = []) => this.run(sql, params),
      exec: (sql) => this.exec(sql),
      createSubagentTables: () => this.createSubagentTables(),
    });
  }

  async resetLegacySubagentTransportState(): Promise<void> {
    await resetLegacySubagentTransportStateMigration((sql) => this.exec(sql));
  }

  async resetLegacySubagentRuntimeEvents(): Promise<void> {
    await resetLegacySubagentRuntimeEventsMigration(
      (sql, params) => this.run(sql, params),
      () => this.rebuildReadModels(),
    );
  }

  async createCreateImproveRunTables(): Promise<void> {
    await createCreateImproveRunTables((sql) => this.exec(sql));
  }

  async createTrainingTables(): Promise<void> {
    await this.exec(TRAINING_TABLES_SQL);
  }

  async createTasksetDraftTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS taskset_drafts (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        status TEXT NOT NULL,
        revision INTEGER NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS taskset_drafts_profile_updated_idx
        ON taskset_drafts(profile_id, updated_at DESC);
    `);
  }

  async createModelBuildDraftTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS model_build_drafts (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS model_build_drafts_profile_updated_idx
        ON model_build_drafts(profile_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS model_build_drafts_model_idx
        ON model_build_drafts(model_id, updated_at DESC);
    `);
  }

  async createModelProjectTables(): Promise<void> {
    await migrateModelProjectTables(this.modelProjectMigrationStore());
  }

  async allowModelRunsWithoutVersion(): Promise<void> {
    await allowModelRunsWithoutVersionMigration(this.modelProjectMigrationStore());
  }

  async consolidateModelProjectTrainingSetup(): Promise<void> {
    await consolidateModelProjectTrainingSetupMigration(this.modelProjectMigrationStore());
  }

  private modelProjectMigrationStore() {
    return {
      all: <T>(sql: string, params: unknown[] = []) => this.all<T>(sql, params),
      exec: (sql: string) => this.exec(sql),
      run: (sql: string, params: unknown[] = []) => this.run(sql, params),
    };
  }

  async repairUnverifiableLearnedPreferenceBindings(): Promise<void> {
    await repairUnverifiableLearnedPreferenceBindingsMigration({
      all: (sql, params) => this.all(sql, params ?? []),
      exec: (sql) => this.exec(sql),
      run: (sql, params) => this.run(sql, params ?? []),
    });
  }

  async createModelLifecycleTables(): Promise<void> {
    await migrateModelLifecycleTables({
      exec: (sql) => this.exec(sql),
    });
  }

  async createDatasetImportTables(): Promise<void> {
    await ensureDatasetImportTables({
      all: <T>(sql: string, params: unknown[] = []) =>
        this.all<T>(sql, params),
      exec: (sql) => this.exec(sql),
    });
  }

  async createTasksetRevisionTables(): Promise<void> {
    await createTasksetRevisionTables((sql) => this.exec(sql));
  }

  async createTrainingReceiptAndModelBindingTables(): Promise<void> {
    await createTrainingReceiptAndModelBindingTables((sql) => this.exec(sql));
  }

  async createPreferenceComparisonTables(): Promise<void> {
    await createPreferenceComparisonTables((sql) => this.exec(sql));
  }

  async createTaskCreationProjectionTables(): Promise<void> {
    await createTaskCreationProjectionTables((sql) => this.exec(sql));
  }

  async createGraderAuditTables(): Promise<void> {
    await createGraderAuditTables((sql) => this.exec(sql));
  }

  async createTaskAttemptArtifactTables(): Promise<void> {
    await createTaskAttemptArtifactTables((sql) => this.exec(sql));
  }

  async createTrainingChatSearchTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS training_chat_search_documents (
        session_id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        signature TEXT NOT NULL,
        title TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        eligible INTEGER NOT NULL,
        body_indexed INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS training_chat_search_documents_source_idx
        ON training_chat_search_documents(source);
      CREATE VIRTUAL TABLE IF NOT EXISTS training_chat_search_fts USING fts5(
        session_id UNINDEXED,
        title,
        body,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
  }

  async resetTrainingChatSearchForProgressiveIndexing(): Promise<void> {
    await this.addColumnIfMissing("training_chat_search_documents", "body_indexed", "INTEGER NOT NULL DEFAULT 1");
    await this.exec(`
      DROP TABLE IF EXISTS training_chat_search_fts;
      CREATE VIRTUAL TABLE training_chat_search_fts USING fts5(
        session_id UNINDEXED,
        title,
        body,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
    await this.run("DELETE FROM training_chat_search_documents", []);
  }

  async createTaskMinerRunTables(): Promise<void> {
    await this.exec(`
      CREATE TABLE IF NOT EXISTS task_miner_runs (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS task_miner_runs_profile_updated_idx ON task_miner_runs(profile_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS task_miner_runs_status_updated_idx ON task_miner_runs(status, updated_at DESC);
    `);
  }

  protected async addColumnIfMissing(table: string, column: string, definition: string): Promise<void> {
    const rows = await this.all<TableInfoRow>(`PRAGMA table_info(${table})`);
    if (rows.some((row) => row.name === column)) return;
    await this.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  protected async backfillTurnQueryColumns(): Promise<void> {
    const rows = await this.all<(PayloadRow & { id: string })>("SELECT id, payload FROM turns");
    for (const row of rows) {
      const turn = JSON.parse(row.payload) as Partial<Turn>;
      await this.run(
        "UPDATE turns SET provider_turn_id = ?, status = ? WHERE id = ?",
        [turn.providerTurnId ?? null, turn.status ?? null, row.id],
      );
    }
  }

  protected async nextEventSequence(): Promise<number> {
    const row = await this.get<{ sequence: number | null }>("SELECT MAX(sequence) AS sequence FROM events", []);
    return (row?.sequence ?? 0) + 1;
  }

  protected async upsertSessionShellProjection(session: Session, storedPosition?: number): Promise<void> {
    // Positions are persistent ordering keys, not offsets into data.sessions.
    // Only a full rebuild already has the canonical position in hand.
    await this.run(
      `INSERT INTO projection_session_shells (id, sort_index, payload, updated_at)
       VALUES (?, COALESCE(?, (SELECT sort_index FROM sessions WHERE id = ?)), ?, ?)
       ON CONFLICT(id)
       DO UPDATE SET
         sort_index = excluded.sort_index,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
      [session.id, storedPosition ?? null, session.id, JSON.stringify(session), session.updatedAt],
    );
  }

  protected async upsertApprovalProjection(approval: Approval, sortIndex: number): Promise<void> {
    await this.run(
      `INSERT INTO projection_approvals (id, session_id, status, sort_index, payload, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id)
       DO UPDATE SET
         session_id = excluded.session_id,
         status = excluded.status,
         sort_index = excluded.sort_index,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
      [approval.id, approval.sessionId, approval.status, sortIndex, JSON.stringify(approval), now()],
    );
  }

  protected async rebuildLatestTurnProjectionForSession(sessionId: string): Promise<void> {
    const row = await this.get<PayloadRow & { id: string; status: Turn["status"]; sort_index: number; updated_at: string }>(
      `SELECT id, status, sort_index, payload, updated_at
       FROM turns
       WHERE session_id = ?
       ORDER BY sort_index DESC
       LIMIT 1`,
      [sessionId],
    );
    if (!row) {
      await this.run("DELETE FROM projection_latest_turns WHERE session_id = ?", [sessionId]);
      return;
    }
    await this.run(
      `INSERT INTO projection_latest_turns (session_id, turn_id, status, sort_index, payload, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id)
       DO UPDATE SET
         turn_id = excluded.turn_id,
         status = excluded.status,
         sort_index = excluded.sort_index,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
      [sessionId, row.id, row.status, row.sort_index, row.payload, row.updated_at],
    );
  }

  protected async rebuildThreadDetailProjectionForSession(sessionId: string): Promise<void> {
    const eventStats = await this.get<{
      event_count: number;
      latest_event_sequence: number | null;
      latest_event_at: string | null;
    }>(
      `SELECT
         COUNT(*) AS event_count,
         MAX(sequence) AS latest_event_sequence,
         MAX(timestamp) AS latest_event_at
       FROM events
       WHERE session_id = ?`,
      [sessionId],
    );
    const latestTurn = await this.get<{ turn_id: string; status: Turn["status"] }>(
      "SELECT turn_id, status FROM projection_latest_turns WHERE session_id = ?",
      [sessionId],
    );
    const pendingApprovals = await this.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM projection_approvals WHERE session_id = ? AND status = ?",
      [sessionId, "pending"],
    );
    const projection = threadDetailProjectionPayload({
      sessionId,
      eventCount: eventStats?.event_count ?? 0,
      latestEventSequence: eventStats?.latest_event_sequence ?? 0,
      latestEventAt: eventStats?.latest_event_at ?? null,
      latestTurnId: latestTurn?.turn_id ?? null,
      latestTurnStatus: latestTurn?.status ?? null,
      pendingApprovalCount: pendingApprovals?.count ?? 0,
      updatedAt: now(),
    });
    await this.run(
      `INSERT INTO projection_thread_details (
         session_id,
         event_count,
         latest_event_sequence,
         latest_event_at,
         latest_turn_id,
         latest_turn_status,
         pending_approval_count,
         payload,
         updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id)
       DO UPDATE SET
         event_count = excluded.event_count,
         latest_event_sequence = excluded.latest_event_sequence,
         latest_event_at = excluded.latest_event_at,
         latest_turn_id = excluded.latest_turn_id,
         latest_turn_status = excluded.latest_turn_status,
         pending_approval_count = excluded.pending_approval_count,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
      [
        projection.sessionId,
        projection.eventCount,
        projection.latestEventSequence,
        projection.latestEventAt,
        projection.latestTurnId,
        projection.latestTurnStatus,
        projection.pendingApprovalCount,
        JSON.stringify(projection),
        projection.updatedAt,
      ],
    );
  }

  protected async updateThreadDetailProjectionForEvent(event: RuntimeEvent, sequence: number): Promise<void> {
    if (!event.sessionId) return;
    const existing = await this.threadDetailProjectionFromDb(event.sessionId);
    const projection = threadDetailProjectionPayload({
      sessionId: event.sessionId,
      eventCount: (existing?.eventCount ?? 0) + 1,
      latestEventSequence: sequence,
      latestEventAt: event.timestamp,
      latestTurnId: existing?.latestTurnId ?? null,
      latestTurnStatus: existing?.latestTurnStatus ?? null,
      pendingApprovalCount: existing?.pendingApprovalCount ?? 0,
      updatedAt: event.timestamp,
    });
    await this.run(
      `INSERT INTO projection_thread_details (
         session_id,
         event_count,
         latest_event_sequence,
         latest_event_at,
         latest_turn_id,
         latest_turn_status,
         pending_approval_count,
         payload,
         updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id)
       DO UPDATE SET
         event_count = excluded.event_count,
         latest_event_sequence = excluded.latest_event_sequence,
         latest_event_at = excluded.latest_event_at,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
      [
        projection.sessionId,
        projection.eventCount,
        projection.latestEventSequence,
        projection.latestEventAt,
        projection.latestTurnId,
        projection.latestTurnStatus,
        projection.pendingApprovalCount,
        JSON.stringify(projection),
        projection.updatedAt,
      ],
    );
  }

  protected async threadDetailProjectionFromDb(sessionId: string): Promise<ThreadDetailProjection | null> {
    const row = await this.get<ThreadDetailProjectionRow>(
      "SELECT * FROM projection_thread_details WHERE session_id = ?",
      [sessionId],
    );
    return row ? threadDetailProjectionFromRow(row) : null;
  }

  protected async rebuildReadModels(): Promise<void> {
    await this.exec(`
      DELETE FROM projection_latest_turns;
      DELETE FROM projection_approvals;
      DELETE FROM projection_thread_details;
      DELETE FROM projection_session_shells;
    `);
    const sessions = await this.all<(PayloadRow & { sort_index: number })>(
      "SELECT sort_index, payload FROM sessions ORDER BY sort_index ASC",
    );
    const sessionIds = new Set<string>();
    for (const row of sessions) {
      const session = normalizeSessionPayload(JSON.parse(row.payload));
      sessionIds.add(session.id);
      await this.upsertSessionShellProjection(session, row.sort_index);
    }
    const approvals = await this.all<(PayloadRow & { sort_index: number })>(
      "SELECT sort_index, payload FROM approvals ORDER BY sort_index ASC",
    );
    for (const row of approvals) {
      const approval = JSON.parse(row.payload) as Approval;
      sessionIds.add(approval.sessionId);
      await this.upsertApprovalProjection(approval, row.sort_index);
    }
    const turnSessionRows = await this.all<{ session_id: string }>("SELECT DISTINCT session_id FROM turns", []);
    const eventSessionRows = await this.all<{ session_id: string | null }>(
      "SELECT DISTINCT session_id FROM events WHERE session_id IS NOT NULL",
      [],
    );
    for (const row of turnSessionRows) sessionIds.add(row.session_id);
    for (const row of eventSessionRows) {
      if (row.session_id) sessionIds.add(row.session_id);
    }
    for (const sessionId of sessionIds) {
      await this.rebuildLatestTurnProjectionForSession(sessionId);
      await this.rebuildThreadDetailProjectionForSession(sessionId);
    }
  }


  async close(): Promise<void> {
    // A failed startup still owns an open handle and must release its locks.
    await this.ready.catch(() => undefined);
    await this.writeQueue;
    await this.closeDatabaseHandle();
  }

  protected async closeDatabaseHandle(): Promise<void> {
    const db = this.db;
    this.db = null;
    if (!db) return;
    db.close();
  }

  protected async openDatabase(filename: string): Promise<OpenPondSqliteConnection> {
    return openNodeSqliteConnection(filename);
  }

  protected async exec(sql: string): Promise<void> {
    this.database.exec(sql);
  }

  protected async run(sql: string, params: unknown[]): Promise<void> {
    this.database.run(sql, params);
  }

  protected async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.database.all<T>(sql, params);
  }

  protected async get<T>(sql: string, params: unknown[]): Promise<T | null> {
    return this.database.get<T>(sql, params);
  }

  protected get database(): OpenPondSqliteConnection {
    if (!this.db) throw new Error("SQLite store is not ready");
    return this.db;
  }
}
