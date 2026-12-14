import { ensureDefaultLocalProfile, loadOpenPondProfileState } from "@openpond/cloud";
import type { createLogger } from "@openpond/logging";
import { ensureSelectedLocalHarnessWorkspace } from "./harness/local-harness-selection.js";
import { validateRefinerBinding } from "./refiner/refiner-profile-service.js";
import { hasInterruptedRuntime, onStartupFailure } from "./runtime/home-runtime-owner.js";
import { reconcileInterruptedScheduledWork } from "./runtime/scheduled-work-recovery.js";
import { failSqliteStartup } from "./store/sqlite/sqlite-health.js";
import { SqliteStore } from "./store/store.js";
import type { OpenPondServerOptions } from "./types.js";
import { now } from "./utils.js";

export async function openStartupWorkspace(
  storeDir: string,
  newHome: boolean,
  options: OpenPondServerOptions,
  logger: ReturnType<typeof createLogger>,
) {
  const store = new SqliteStore(storeDir, {
    logger, onMigrationProgress: options.onStorageProgress,
    newHome,
    startupCheck: await hasInterruptedRuntime(storeDir) ? "database" : "schema",
  });
  onStartupFailure(() => store.close());
  await store.recentTurns(1);
  // Refiner reads the same database. Let the store validate it before the
  // first binding lookup so a damaged home reaches startup recovery.
  try {
    validateRefinerBinding(storeDir);
  } catch (error) {
    await failSqliteStartup(storeDir, store.storePath, error);
  }
  // A previous process's lease cannot authorize admission in this process.
  await store.clearPonderDesktopAuthority();
  // A native permission request belongs to the process that issued it. Restart never approves it.
  for (const approval of await store.pendingApprovals()) {
    if (typeof approval.providerRequestId === "string" && approval.providerRequestId.startsWith("native-agent:")) await store.upsertApproval({ ...approval, status: "cancelled" });
  }
  const scheduleRecovery = reconcileInterruptedScheduledWork(storeDir);
  if (scheduleRecovery.recovered || scheduleRecovery.needsReview) logger.warn("Scheduled work requires review after restart", scheduleRecovery);
  let preparingProfile: Promise<void> | undefined;
  await ensureSelectedLocalHarnessWorkspace({
    store,
    storeDir,
    loadProfileState: async () => {
      const profile = await loadOpenPondProfileState();
      // A first desktop launch creates both a blank harness and a default
      // profile. Decide what to import before preparing the profile so that
      // creating it cannot change the harness selected for this home.
      if (options.webRoot && process.versions.electron && profile.mode === "none" && !profile.error) {
        preparingProfile = ensureDefaultLocalProfile().catch(error => {
          logger.warn("Profile preparation failed", { error });
        });
        onStartupFailure(() => preparingProfile);
      }
      return profile;
    },
    now,
  }).catch((error) => {
    logger.warn("local Harness workspace initialization failed; temporary Profile adapter remains active", {
      error,
    });
  });
  return { store, preparingProfile };
}
