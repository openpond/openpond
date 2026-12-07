import { promises as fs } from "node:fs";
import path from "node:path";

import {
  contentHash,
  loadReleasedProfileWorkflowCatalogAssets,
  resolveReleasedProfileWorkflowCatalogBinding,
  type ProfileWorkflow,
  type ProfileWorkflowAction,
  type ProfileWorkflowBinding,
  type ProfileComponentBinding,
  type ProfileWorkflowCatalog,
} from "@openpond/harness";

import type { HarnessStateStore } from "../store/harness-state-store.js";
import type { LocalHarnessReleaseRecord } from "../store/store-harness-workspaces.js";
import type { OpenPondProfileRef, OpenPondProfileState, Session } from "@openpond/contracts";
import {
  loadSelectedLocalHarnessRuntime,
  type SelectedLocalHarnessRuntime,
} from "./local-harness-skill-runtime.js";
import { loadLocalHarnessRuntimeForAgentRun } from "./local-harness-run-overlay.js";
import { DESKTOP_PERSONAL_HARNESS_OWNER_ID } from "./local-harness-selection.js";
import { ensureExplicitProfileHarnessSource } from "./local-explicit-profile-source.js";
import { PROFILE_HARNESS_WORKSPACE_PREFIX } from "./profile-harness-workspace-identity.js";

export class ProfileRevisionUnavailable extends Error {}

type ProfileWorkflowsResult = Awaited<ReturnType<typeof loadProfileWorkflows>>;
const profileLoads = new WeakMap<HarnessStateStore, Map<string, Promise<ProfileWorkflowsResult>>>();

export async function ensureLocalProfileWorkflows(input: {
  store: HarnessStateStore;
  storeDir: string;
  ref: OpenPondProfileRef;
  profile: OpenPondProfileState;
  reloadProfile?: () => Promise<OpenPondProfileState>;
}) {
  const { profile, ref } = input;
  const message = "Select a clean, committed Profile before loading its workflows.";
  if (profile.mode !== "local" || !profile.sourcePath || profile.error || profile.activeProfile !== ref.profileId) {
    throw new Error(message);
  }
  if (!profile.git?.head || profile.git.dirty) throw new ProfileRevisionUnavailable(message);
  const workspaceId = `${PROFILE_HARNESS_WORKSPACE_PREFIX}${contentHash({ ref, sourceRevision: profile.git.head }).slice(0, 24)}`;
  let pending = profileLoads.get(input.store);
  if (!pending) {
    pending = new Map();
    profileLoads.set(input.store, pending);
  }
  const existing = pending.get(workspaceId);
  if (existing) return existing;
  const load = loadProfileWorkflows({ ...input, workspaceId });
  pending.set(workspaceId, load);
  try { return await load; }
  finally { pending.delete(workspaceId); }
}

async function loadProfileWorkflows(input: {
  store: HarnessStateStore;
  storeDir: string;
  ref: OpenPondProfileRef;
  profile: OpenPondProfileState;
  reloadProfile?: () => Promise<OpenPondProfileState>;
  workspaceId: string;
}) {
  const sourceRevision = input.profile.git!.head!;
  const release = await ensureExplicitProfileHarnessSource({
    store: input.store,
    storeDir: input.storeDir,
    workspaceId: input.workspaceId,
    ownerId: DESKTOP_PERSONAL_HARNESS_OWNER_ID,
    name: input.profile.activeProfile!,
    profile: input.profile,
    sourceRevision,
    repositoryId: input.ref.repositoryId,
  });
  const result = await profileWorkflowsForRelease({ store: input.store, release, ref: input.ref, sourceRevision });
  if (input.reloadProfile) {
    const refreshed = await input.reloadProfile();
    if (refreshed.git?.head !== sourceRevision || refreshed.git.dirty) {
      throw new Error("Profile source changed during workflow loading; retry from its committed revision.");
    }
  }
  return result;
}

export async function profileWorkflowsForRelease(input: {
  store: HarnessStateStore;
  release: LocalHarnessReleaseRecord;
  ref: OpenPondProfileRef;
  sourceRevision: string;
}) {
  const releaseRef = { id: input.release.harnessRelease.id, contentHash: input.release.harnessRelease.contentHash };
  if (!input.release.harnessRelease.files.some((file) => file.path === "workflows/catalog.json")) {
    return {
      profileRef: input.ref,
      sourceRevision: input.sourceRevision,
      harnessRelease: releaseRef,
      workflows: [],
    };
  }
  const { runtime, catalog, catalogHash } = await loadLocalProfileWorkflowCatalog(input.store, releaseRef);
  const provenance = runtime.release.harnessRelease.metadata.profile;
  if (!provenance || typeof provenance !== "object" ||
      (provenance as Record<string, unknown>).id !== input.ref.profileId ||
      (provenance as Record<string, unknown>).sourceRevision !== input.sourceRevision) {
    throw new Error("Selected Profile workflow release differs from its accepted source.");
  }
  return {
    profileRef: input.ref,
    sourceRevision: input.sourceRevision,
    harnessRelease: releaseRef,
    workflows: catalog.workflows.map((workflow) => ({
      workflow,
      binding: {
        schemaVersion: "openpond.profileWorkflowBinding.v1" as const,
        profileId: input.ref.profileId,
        sourceRevision: input.sourceRevision,
        harnessRelease: releaseRef,
        catalogHash,
        workflowId: workflow.id,
      },
    })),
  };
}

export async function loadLocalHarnessRuntimeForSession(store: HarnessStateStore, session: Session): Promise<
  (SelectedLocalHarnessRuntime & { workflow?: ProfileWorkflow; workflowAction?: ProfileWorkflowAction }) | null
> {
  if (session.profileComponentBinding) {
    if (session.profileWorkflowBinding || session.currentProfile?.profileId !== session.profileComponentBinding.profileId) {
      throw new Error("Profile component binding differs from the session Profile reference.");
    }
    return loadLocalProfileComponentRuntime({ store, binding: session.profileComponentBinding });
  }
  if (!session.profileWorkflowBinding) return loadLocalHarnessRuntimeForAgentRun(store, session.id);
  if (session.currentProfile?.profileId !== session.profileWorkflowBinding.profileId) {
    throw new Error("Profile workflow binding differs from the session Profile reference.");
  }
  const { runtime, workflow, action } = await loadLocalProfileWorkflowRuntime({ store, binding: session.profileWorkflowBinding });
  return { ...runtime, workflow, ...(action ? { workflowAction: action } : {}) };
}

export async function loadLocalProfileComponentRuntime(input: {
  store: HarnessStateStore;
  binding: ProfileComponentBinding;
}): Promise<SelectedLocalHarnessRuntime & { workflowAction?: ProfileWorkflowAction }> {
  const { binding, store } = input;
  const runtime = await loadSelectedLocalHarnessRuntime(store, binding.harnessRelease);
  if (!runtime) throw new Error("The bound Profile component Harness release is unavailable.");
  const provenance = runtime.release.harnessRelease.metadata.profile;
  if (!provenance || typeof provenance !== "object"
    || (provenance as Record<string, unknown>).id !== binding.profileId
    || (provenance as Record<string, unknown>).sourceRevision !== binding.sourceRevision) {
    throw new Error("Profile component binding differs from its released source.");
  }
  const target = binding.target;
  if (target.kind === "profile") return runtime;
  if (target.kind === "skill") {
    if (!runtime.release.agentSnapshot?.skills.some((skill) => skill.path === target.skillPath)
      || !runtime.release.bundlePath) {
      throw new Error("Bound Profile Skill is unavailable in its released source.");
    }
    const markdown = await fs.readFile(path.join(runtime.release.bundlePath, "source", target.skillPath), "utf8");
    return { ...runtime, instructionContext: [
      runtime.instructionContext,
      `Released Profile Skill (${target.skillPath}):\n${markdown}`,
    ].join("\n\n") };
  }
  const released = await loadLocalProfileWorkflowCatalog(store, binding.harnessRelease);
  const action = released.actions.find((candidate) => candidate.id === target.actionId);
  if (!action) throw new Error("Bound Profile Agent action is unavailable in its released source.");
  return { ...runtime, workflowAction: action };
}

/** A workflow session admits the release named by its binding, never the
 * process's movable personal Harness selection. */
export async function loadLocalProfileWorkflowRuntime(input: {
  store: HarnessStateStore;
  binding: ProfileWorkflowBinding;
}): Promise<{ runtime: SelectedLocalHarnessRuntime; workflow: ProfileWorkflow; action?: ProfileWorkflowAction }> {
  const { runtime, catalog, catalogHash, actions } = await loadLocalProfileWorkflowCatalog(input.store, input.binding.harnessRelease);
  const workflow = resolveReleasedProfileWorkflowCatalogBinding({
    binding: input.binding,
    harnessRelease: runtime.release.harnessRelease,
    catalog,
    catalogHash,
  });
  const actionId = workflow.invocation.kind === "agent_action" ? workflow.invocation.actionId : null;
  const action = actionId
    ? actions.find((candidate) => candidate.id === actionId)
    : undefined;
  if (actionId && !action) {
    throw new Error(`Bound Profile action ${actionId} is missing from its release.`);
  }
  return { runtime, workflow, ...(action ? { action } : {}) };
}

export async function loadLocalProfileWorkflowCatalog(
  store: HarnessStateStore,
  reference: { id: string; contentHash: string },
): Promise<{
  runtime: SelectedLocalHarnessRuntime;
  catalog: ProfileWorkflowCatalog;
  catalogHash: string;
  actions: ProfileWorkflowAction[];
}> {
  const runtime = await loadSelectedLocalHarnessRuntime(store, reference);
  if (!runtime) throw new Error("The bound Profile workflow Harness release is unavailable.");
  const sourceRoot = path.join(runtime.release.bundlePath, "source");
  const [catalogBytes, actionBytes] = await Promise.all([
    fs.readFile(path.join(sourceRoot, "workflows", "catalog.json")),
    fs.readFile(path.join(sourceRoot, "workflows", "actions.json")),
  ]);
  const { catalog, catalogHash, actions } = loadReleasedProfileWorkflowCatalogAssets({
    agentSnapshot: runtime.release.agentSnapshot,
    harnessRelease: runtime.release.harnessRelease,
    catalogBytes,
    actionBytes,
  });
  return { runtime, catalog, catalogHash, actions };
}
