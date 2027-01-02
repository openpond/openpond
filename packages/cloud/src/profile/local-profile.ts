import { createRequire } from "node:module";
import { packagedAgentSdkRoot } from "./agent-sdk-command.js";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import {
  loadGlobalConfig,
  saveGlobalConfig,
  type LocalOpenPondProfileCheckStatus,
  type LocalOpenPondProfileCatalogEntry,
  type LocalOpenPondProfileConfig,
  type LocalOpenPondProfilePushStatus,
} from "../config.js";
import { openPondConfigDirectory } from "../private-json-file.js";
import {
  emptyProfileCatalogState,
  emptyProfileDiffSummary,
  emptyProfileSetupGate,
  emptyProfileSummary,
  emptyProfileSkillCatalogState,
  type OpenPondProfileActionCatalogEntry,
  type OpenPondProfileAgent,
  type OpenPondProfileCatalogState,
  type OpenPondProfileDiffSummary,
  type OpenPondProfileEval,
  type OpenPondProfileGitFileChange,
  type OpenPondProfileGitState,
  type OpenPondProfileHostedBinding,
  type OpenPondProfileLibrary,
  type OpenPondProfileRef,
  type OpenPondProfileState,
  type OpenPondProfileSummary,
} from "./local-profile-types.js";
import { loadProfileActionCatalog } from "./profile-catalog.js";
import { loadProfileActionCatalogForSources } from "./profile-catalog.js";
import { loadProfileSkills } from "./profile-skills.js";
import {
  assertOpenPondProfileActionReady,
  buildOpenPondProfileSetupGate,
} from "./profile-setup-gate.js";
import {
  commitProfileChanges,
  ensureProfileGitRepo,
  loadProfileGitState,
  profileGitHead,
} from "./profile-git.js";

export const PROFILE_REPO_MANIFEST = "openpond-profile.json";
export const PROFILE_MANIFEST = "settings/profile.yaml";
export const DEFAULT_LOCAL_PROFILE = "default";
export const DEFAULT_PROFILE_AGENT = "default";

export type ProfileRepoManifest = {
  schema: "openpond.profileRepo.v1";
  defaultProfile: string;
  profiles: Record<
    string,
    {
      path: string;
      defaultAgent?: string;
      enabledAgents?: string[];
      agentNames?: Record<string, string>;
    }
  >;
};

export type {
  OpenPondProfileActionCatalogEntry,
  OpenPondProfileAgent,
  OpenPondProfileCatalogState,
  OpenPondProfileDiffSummary,
  OpenPondProfileEval,
  OpenPondProfileGitFileChange,
  OpenPondProfileGitState,
  OpenPondProfileHostedBinding,
  OpenPondProfileLibrary,
  OpenPondProfileRef,
  OpenPondProfileSetupGate,
  OpenPondProfileSetupRequirement,
  OpenPondProfileSkill,
  OpenPondProfileSkillCatalogState,
  OpenPondProfileState,
  OpenPondProfileSummary,
} from "./local-profile-types.js";
export {
  OpenPondProfileSetupRequiredError,
  assertOpenPondProfileActionReady,
  buildOpenPondProfileSetupGate,
  formatOpenPondProfileSetupRequirement,
} from "./profile-setup-gate.js";
export type {
  LocalOpenPondProfileCheckStatus,
  LocalOpenPondProfilePushStatus,
} from "../config.js";
export {
  collectProfileSourceUploadEntries,
  type OpenPondProfileSourceUpload,
  type OpenPondProfileSourceUploadEntry,
} from "./profile-source-upload.js";
export {
  hostedPublishStatusFromPayload,
  hostedRunStatusFromRunSummary,
  hostedRunSummaryFromPayload,
  hostedSourceCheckStatusFromPayload,
} from "./profile-promotion.js";

export type InitLocalProfileInput = {
  repoPath?: string;
  profile?: string;
  template?: string;
  force?: boolean;
};

export function mergeProfileRepoManifestEntry(
  existing: ProfileRepoManifest["profiles"][string] | undefined,
  profilePath: string
): ProfileRepoManifest["profiles"][string] {
  const defaultAgent = existing?.defaultAgent ?? DEFAULT_PROFILE_AGENT;
  const enabledAgents =
    existing?.enabledAgents && existing.enabledAgents.length > 0
      ? existing.enabledAgents
      : [defaultAgent];
  return {
    ...existing,
    path: profilePath,
    defaultAgent,
    enabledAgents,
  };
}

export function mergeActiveLocalProfileConfig(
  existing: LocalOpenPondProfileConfig | undefined,
  repoPath: string,
  profile: string
): LocalOpenPondProfileConfig {
  const previousEntries = profileConfigEntries(existing);
  if (existing) {
    const previousIndex = previousEntries.findIndex(
      (entry) =>
        path.resolve(entry.repoPath) === path.resolve(existing.repoPath) &&
        entry.profile === existing.profile
    );
    const previousEntry: LocalOpenPondProfileCatalogEntry = {
      source: previousEntries[previousIndex]?.source ?? "local",
      repositoryId:
        previousEntries[previousIndex]?.repositoryId ??
        path.resolve(existing.repoPath),
      repoPath: path.resolve(existing.repoPath),
      profile: existing.profile,
      ...(existing.lastCheck ? { lastCheck: existing.lastCheck } : {}),
      ...(existing.lastPush ? { lastPush: existing.lastPush } : {}),
    };
    if (previousIndex >= 0) previousEntries[previousIndex] = previousEntry;
    else previousEntries.push(previousEntry);
  }
  const targetIndex = previousEntries.findIndex(
    (entry) =>
      path.resolve(entry.repoPath) === path.resolve(repoPath) &&
      entry.profile === profile
  );
  const target =
    targetIndex >= 0
      ? previousEntries[targetIndex]!
      : {
          source: "local" as const,
          repositoryId: path.resolve(repoPath),
          repoPath: path.resolve(repoPath),
          profile,
        };
  if (targetIndex < 0) previousEntries.push(target);
  const next: LocalOpenPondProfileConfig = {
    repoPath: path.resolve(repoPath),
    profile,
    mode: "local",
    profiles: previousEntries,
    ...(target.lastCheck ? { lastCheck: target.lastCheck } : {}),
    ...(target.lastPush ? { lastPush: target.lastPush } : {}),
  };
  return next;
}

function profileConfigEntries(
  config: LocalOpenPondProfileConfig | undefined
): LocalOpenPondProfileCatalogEntry[] {
  if (!config) return [];
  const configured = config.profiles?.map((entry) => ({ ...entry })) ?? [];
  if (
    !configured.some(
      (entry) =>
        path.resolve(entry.repoPath) === path.resolve(config.repoPath) &&
        entry.profile === config.profile
    )
  ) {
    configured.push({
      source: "local",
      repositoryId: path.resolve(config.repoPath),
      repoPath: path.resolve(config.repoPath),
      profile: config.profile,
      ...(config.lastCheck ? { lastCheck: config.lastCheck } : {}),
      ...(config.lastPush ? { lastPush: config.lastPush } : {}),
    });
  }
  return configured;
}

export type RunProfileCommandInput = {
  command: "inspect" | "build" | "validate" | "eval" | "traces" | "run";
  chatChannel?: boolean;
  args?: string[];
  cwd?: string;
  inherit?: boolean;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

type ProfileCheckCommand = "inspect" | "build" | "validate" | "eval";

const require = createRequire(import.meta.url);

export function defaultLocalProfileRepoPath(): string {
  return path.join(openPondConfigDirectory(), "library", "profiles", "default-repo");
}

export function emptyProfileState(
  error: string | null = null
): OpenPondProfileState {
  return {
    mode: "none",
    repoPath: null,
    activeProfile: null,
    sourcePath: null,
    manifestPath: null,
    agents: [],
    skills: [],
    evals: [],
    git: null,
    catalog: emptyProfileCatalogState(error),
    skillCatalog: emptyProfileSkillCatalogState(error),
    actionCatalog: [],
    sourceSetupRequirements: [],
    setupGate: emptyProfileSetupGate(),
    diff: emptyProfileDiffSummary(),
    hosted: null,
    summary: emptyProfileSummary(error),
    lastCheck: null,
    error,
  };
}

export async function initLocalProfileRepo(
  input: InitLocalProfileInput = {}
): Promise<OpenPondProfileState> {
  return loadOpenPondProfileStateForConfig(await prepareLocalProfileRepo(input));
}

async function prepareLocalProfileRepo(input: InitLocalProfileInput): Promise<LocalOpenPondProfileConfig> {
  const repoPath = path.resolve(
    input.repoPath ?? defaultLocalProfileRepoPath()
  );
  const profile = normalizeProfileName(input.profile);
  const profilePath = path.join("profiles", profile);
  const profileSourcePath = path.join(repoPath, profilePath);
  const template = input.template ?? "blank-agent";
  const blankProfile = template === "blank-profile";

  await mkdir(repoPath, { recursive: true });
  const manifestAlreadyExists = existsSync(
    path.join(repoPath, PROFILE_REPO_MANIFEST)
  );
  const manifest = await readProfileManifest(repoPath).catch(() =>
    defaultProfileManifest(profile, profilePath)
  );
  if (blankProfile && manifestAlreadyExists && manifest.profiles[profile]) {
    throw new Error(`Profile "${profile}" already exists in ${repoPath}.`);
  }
  manifest.defaultProfile = manifest.defaultProfile || profile;
  manifest.profiles[profile] = mergeProfileRepoManifestEntry(
    manifest.profiles[profile],
    profilePath
  );
  if (blankProfile) manifest.profiles[profile].enabledAgents = [];

  if (blankProfile) await mkdir(profileSourcePath, { recursive: true });
  else {
    await ensureProfileSource(
      profileSourcePath,
      template,
      Boolean(input.force)
    );
  }
  await Promise.all([
    ensureProfileDependencies(profileSourcePath),
    blankProfile ? undefined : ensureProfileScaffoldFiles(profileSourcePath, profile),
  ]);
  await writeProfileManifest(repoPath, manifest);
  await ensureProfileGitRepo(repoPath);
  const currentConfig = (await loadGlobalConfig()).openpondProfile;
  const openpondProfile = mergeActiveLocalProfileConfig(currentConfig, repoPath, profile);
  await saveGlobalConfig({ openpondProfile });
  return openpondProfile;
}

export async function loadLocalProfileRepo(
  repoPathInput: string,
  profileInput?: string,
  identity?: { source: OpenPondProfileRef["source"]; repositoryId: string }
): Promise<OpenPondProfileState> {
  const repoPath = path.resolve(repoPathInput);
  const manifest = await readProfileManifest(repoPath);
  const profile = normalizeProfileName(profileInput ?? manifest.defaultProfile);
  profileSourcePath(manifest, repoPath, profile);
  const currentConfig = (await loadGlobalConfig()).openpondProfile;
  const next = mergeActiveLocalProfileConfig(currentConfig, repoPath, profile);
  applyProfileIdentity(next, repoPath, profile, identity);
  await saveGlobalConfig({ openpondProfile: next });
  return loadOpenPondProfileState();
}

export async function registerLocalProfileRepo(
  repoPathInput: string,
  profileInput?: string,
  identity?: { source: OpenPondProfileRef["source"]; repositoryId: string }
): Promise<OpenPondProfileState> {
  const repoPath = path.resolve(repoPathInput);
  const manifest = await readProfileManifest(repoPath);
  const profile = normalizeProfileName(profileInput ?? manifest.defaultProfile);
  profileSourcePath(manifest, repoPath, profile);
  const currentConfig = (await loadGlobalConfig()).openpondProfile;
  const next = mergeActiveLocalProfileConfig(currentConfig, repoPath, profile);
  applyProfileIdentity(next, repoPath, profile, identity);
  if (currentConfig) {
    next.repoPath = currentConfig.repoPath;
    next.profile = currentConfig.profile;
    next.lastCheck = currentConfig.lastCheck;
    next.lastPush = currentConfig.lastPush;
  }
  await saveGlobalConfig({ openpondProfile: next });
  return loadOpenPondProfileStateForRef(
    openPondProfileRef({
      repoPath,
      profile,
      source: identity?.source,
      repositoryId: identity?.repositoryId,
    })
  );
}

function applyProfileIdentity(
  config: LocalOpenPondProfileConfig,
  repoPath: string,
  profile: string,
  identity?: { source: OpenPondProfileRef["source"]; repositoryId: string }
): void {
  if (!identity) return;
  config.profiles = profileConfigEntries(config).map((entry) =>
    path.resolve(entry.repoPath) === repoPath && entry.profile === profile
      ? {
          ...entry,
          source: identity.source,
          repositoryId: identity.repositoryId,
        }
      : entry
  );
}

export async function renameActiveProfileAgent(
  agentIdInput: string,
  nameInput: string
): Promise<OpenPondProfileState> {
  const agentId = agentIdInput.trim();
  const name = normalizeAgentDisplayName(nameInput);
  if (!agentId) throw new Error("Agent ID is required.");

  const config = await loadGlobalConfig();
  const active = config.openpondProfile;
  if (!active) throw new Error("No active local Profile.");

  const manifest = await readProfileManifest(active.repoPath);
  const profileConfig = manifest.profiles[active.profile];
  if (!profileConfig) {
    throw new Error(`Profile "${active.profile}" was not found.`);
  }
  const defaultAgent = profileConfig.defaultAgent ?? DEFAULT_PROFILE_AGENT;
  const enabledAgents = profileConfig.enabledAgents ?? [defaultAgent];
  if (!enabledAgents.includes(agentId)) {
    throw new Error(
      `Agent "${agentId}" was not found in Profile "${active.profile}".`
    );
  }

  const agentNames = { ...profileConfig.agentNames };
  if (name === agentId) delete agentNames[agentId];
  else agentNames[agentId] = name;
  if (Object.keys(agentNames).length) profileConfig.agentNames = agentNames;
  else delete profileConfig.agentNames;
  await writeProfileManifest(active.repoPath, manifest);
  return loadOpenPondProfileState();
}

export async function installAgentPackageIntoActiveProfile(input: {
  agentPackage: InstallableAgentPackage;
  overwrite?: boolean;
}): Promise<{
  state: OpenPondProfileState;
  agentId: string;
  versionId: string;
  digest: string;
}> {
  const agentPackage = input.agentPackage;
  verifyAgentPackageIntegrity(agentPackage);
  if (!/^[a-z0-9][a-z0-9._-]{0,190}$/.test(agentPackage.agentId)) {
    throw new Error("Agent package ID is not safe for a local Profile.");
  }

  const active = await requireActiveLocalProfile();
  const profileSourcePath = active.state.sourcePath!;
  await ensureProfileDependencies(profileSourcePath);
  const agentsRoot = path.join(profileSourcePath, "agents");
  await mkdir(agentsRoot, { recursive: true });
  const target = path.join(agentsRoot, agentPackage.agentId);
  const targetExists = existsSync(target);
  if (targetExists && input.overwrite !== true) {
    throw new Error(
      `Agent "${agentPackage.agentId}" already exists. Confirm replacement to install this version.`
    );
  }

  const temporary = path.join(
    agentsRoot,
    `.${agentPackage.agentId}.${randomUUID()}.installing`
  );
  const backup = path.join(
    agentsRoot,
    `.${agentPackage.agentId}.${randomUUID()}.backup`
  );
  const manifest = await readProfileManifest(active.config.repoPath);
  const originalManifest = JSON.stringify(manifest);
  let movedExisting = false;
  let installed = false;
  try {
    await materializeAgentPackage(temporary, agentPackage);
    if (targetExists) {
      await rename(target, backup);
      movedExisting = true;
    }
    await rename(temporary, target);
    installed = true;

    const profileConfig = manifest.profiles[active.config.profile];
    if (!profileConfig) {
      throw new Error(`Profile "${active.config.profile}" was not found.`);
    }
    const enabledAgents = new Set(profileConfig.enabledAgents ?? []);
    enabledAgents.add(agentPackage.agentId);
    profileConfig.enabledAgents = [...enabledAgents];
    if (!profileConfig.defaultAgent) {
      profileConfig.defaultAgent = agentPackage.agentId;
    }
    profileConfig.agentNames = {
      ...profileConfig.agentNames,
      [agentPackage.agentId]: agentPackage.title,
    };
    await writeProfileManifest(active.config.repoPath, manifest);
    if (movedExisting) await rm(backup, { recursive: true, force: true });
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    if (installed) await rm(target, { recursive: true, force: true });
    if (movedExisting && existsSync(backup)) await rename(backup, target);
    if (JSON.stringify(manifest) !== originalManifest) {
      await writeProfileManifest(
        active.config.repoPath,
        JSON.parse(originalManifest) as ProfileRepoManifest
      ).catch(() => undefined);
    }
    throw error;
  }

  return {
    state: await loadOpenPondProfileState(),
    agentId: agentPackage.agentId,
    versionId: agentPackage.versionId,
    digest: agentPackage.digest,
  };
}

export type InstallableAgentPackage = {
  schema: "openpond.agent-package.v1";
  agentId: string;
  versionId: string;
  digest: string;
  title: string;
  source: {
    files: Array<{
      path: string;
      sizeBytes: number;
      sha256: string;
      contentsBase64: string;
    }>;
    totalSizeBytes: number;
  };
  receipts: Array<{
    id: string;
    kind: "sdk_validation" | "sdk_eval";
  }>;
};

export async function ensureDefaultLocalProfile(): Promise<void> {
  if (!(await loadGlobalConfig()).openpondProfile) await prepareLocalProfileRepo({});
}

export async function loadOpenPondProfileState(): Promise<OpenPondProfileState> {
  const config = await loadGlobalConfig();
  const active = config.openpondProfile;
  if (!active) return emptyProfileState();
  return loadOpenPondProfileStateForConfig(active);
}

export function openPondProfileRef(input: {
  source?: OpenPondProfileRef["source"];
  repositoryId?: string;
  repoPath: string;
  profile: string;
}): OpenPondProfileRef {
  return {
    source: input.source ?? "local",
    repositoryId: input.repositoryId?.trim() || path.resolve(input.repoPath),
    profileId: input.profile,
  };
}

// The scheduler needs the accepted profile identities and their agent paths.
// Walking Git history, actions, skills and evaluations on every tick is unnecessary.
export async function loadProfileAgentSources() {
  const active = (await loadGlobalConfig()).openpondProfile;
  if (!active) return { lastUsed: null, profiles: [] };
  const { entries, index } = selectedProfileEntries(active);
  const profiles = await Promise.all(entries.map(async entry => {
    const ref = openPondProfileRef(entry);
    const profile = { mode: "local" as const, repoPath: entry.repoPath, activeProfile: entry.profile };
    try {
      const manifest = await readProfileManifest(entry.repoPath);
      const sourcePath = profileSourcePath(manifest, entry.repoPath, entry.profile);
      const agents = await listProfileAgents(manifest, entry.profile);
      return { ref, state: { ...profile, sourcePath, agents, error: null } };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ref, state: { ...profile, sourcePath: null, agents: [], error: message } };
    }
  }));
  return { lastUsed: profiles[index]!.ref, profiles };
}

function selectedProfileEntries(active: LocalOpenPondProfileConfig) {
  // profileConfigEntries always includes the selected (repository, profile).
  const entries = profileConfigEntries(active);
  const index = entries.findIndex(entry =>
    path.resolve(entry.repoPath) === path.resolve(active.repoPath) && entry.profile === active.profile
  );
  return { entries, index };
}

export async function loadOpenPondProfileLibrary(): Promise<OpenPondProfileLibrary> {
  return (await loadOpenPondProfileSnapshot(false)).profileLibrary;
}

// Bootstrap needs both projections of the same selection. Resolve it before
// walking the library so a just-created profile is visible on the first read.
export async function loadOpenPondProfileSnapshot(ensureProfile: boolean): Promise<{
  profile: OpenPondProfileState;
  profileLibrary: OpenPondProfileLibrary;
}> {
  let active = (await loadGlobalConfig()).openpondProfile;
  if (!active && ensureProfile) {
    try {
      active = await prepareLocalProfileRepo({});
    } catch (error) {
      return {
        profile: emptyProfileState(error instanceof Error ? error.message : String(error)),
        profileLibrary: { lastUsed: null, profiles: [] },
      };
    }
  }
  if (!active) return { profile: emptyProfileState(), profileLibrary: { lastUsed: null, profiles: [] } };

  const selected = active;
  const { entries, index } = selectedProfileEntries(selected);
  const profiles = await Promise.all(entries.map(async (entry, i) => {
    const state = await loadOpenPondProfileStateForConfig(i === index ? selected : {
      repoPath: entry.repoPath,
      profile: entry.profile,
      mode: "local",
      lastCheck: entry.lastCheck,
      lastPush: entry.lastPush,
    });
    return {
      ref: openPondProfileRef(entry),
      name: entry.profile,
      repoPath: entry.repoPath,
      sourcePath: state.sourcePath,
      state,
    };
  }));
  const current = profiles[index]!;
  return { profile: current.state, profileLibrary: { lastUsed: current.ref, profiles } };
}

export async function loadOpenPondProfileStateForRef(
  ref: OpenPondProfileRef | null | undefined
): Promise<OpenPondProfileState> {
  if (!ref) return loadOpenPondProfileState();
  const active = (await loadGlobalConfig()).openpondProfile;
  const entry = profileConfigEntries(active).find(
    (candidate) =>
      candidate.source === ref.source &&
      candidate.repositoryId === ref.repositoryId &&
      candidate.profile === ref.profileId
  );
  if (!entry) {
    return emptyProfileState(
      `Profile "${ref.profileId}" is not installed on this device.`
    );
  }
  return loadOpenPondProfileStateForConfig({
    repoPath: entry.repoPath,
    profile: entry.profile,
    mode: "local",
    ...(entry.lastCheck ? { lastCheck: entry.lastCheck } : {}),
    ...(entry.lastPush ? { lastPush: entry.lastPush } : {}),
  });
}

export async function selectOpenPondProfile(
  ref: OpenPondProfileRef
): Promise<OpenPondProfileState> {
  const config = (await loadGlobalConfig()).openpondProfile;
  const entry = profileConfigEntries(config).find(
    (candidate) =>
      candidate.source === ref.source &&
      candidate.repositoryId === ref.repositoryId &&
      candidate.profile === ref.profileId
  );
  if (!entry)
    throw new Error(
      `Profile "${ref.profileId}" is not installed on this device.`
    );
  await saveGlobalConfig({
    openpondProfile: mergeActiveLocalProfileConfig(
      config,
      entry.repoPath,
      entry.profile
    ),
  });
  return loadOpenPondProfileState();
}

export async function removeOpenPondProfile(
  ref: OpenPondProfileRef
): Promise<OpenPondProfileLibrary> {
  const config = (await loadGlobalConfig()).openpondProfile;
  if (!config) return { lastUsed: null, profiles: [] };
  const remaining = profileConfigEntries(config).filter(
    (candidate) =>
      candidate.source !== ref.source ||
      candidate.repositoryId !== ref.repositoryId ||
      candidate.profile !== ref.profileId
  );
  if (remaining.length === 0) {
    await saveGlobalConfig({ openpondProfile: null } as unknown as Partial<
      Awaited<ReturnType<typeof loadGlobalConfig>>
    >);
    return { lastUsed: null, profiles: [] };
  }
  const currentRemoved =
    path.resolve(config.repoPath) ===
      path.resolve(
        profileConfigEntries(config).find(
          (candidate) =>
            candidate.source === ref.source &&
            candidate.repositoryId === ref.repositoryId &&
            candidate.profile === ref.profileId
        )?.repoPath ?? ""
      ) && config.profile === ref.profileId;
  const next = currentRemoved
    ? remaining[0]!
    : remaining.find(
        (entry) =>
          path.resolve(entry.repoPath) === path.resolve(config.repoPath) &&
          entry.profile === config.profile
      ) ?? remaining[0]!;
  await saveGlobalConfig({
    openpondProfile: {
      repoPath: next.repoPath,
      profile: next.profile,
      mode: "local",
      profiles: remaining,
      ...(next.lastCheck ? { lastCheck: next.lastCheck } : {}),
      ...(next.lastPush ? { lastPush: next.lastPush } : {}),
    },
  });
  return loadOpenPondProfileLibrary();
}

/** Inspect an explicit server-owned source tree without selecting or registering it. */
export async function inspectOpenPondProfileSource(repoPath: string, profile: string): Promise<OpenPondProfileState> {
  return loadOpenPondProfileStateForConfig({ mode: "local", repoPath, profile });
}

async function loadOpenPondProfileStateForConfig(
  active: LocalOpenPondProfileConfig
): Promise<OpenPondProfileState> {
  try {
    const manifest = await readProfileManifest(active.repoPath);
    const sourcePath = profileSourcePath(
      manifest,
      active.repoPath,
      active.profile
    );
    const agents = await listProfileAgents(manifest, active.profile);
    const catalogSources = profileCatalogSources({
      manifest,
      profile: active.profile,
      profileSourcePath: sourcePath,
      agents,
    });
    const [git, catalogResult, skillResult, evals] = await Promise.all([
      loadProfileGitState(active.repoPath),
      loadProfileActionCatalogForSources(catalogSources),
      loadProfileSkills(sourcePath),
      loadProfileEvals(sourcePath, catalogSources),
    ]);
    const hosted = hostedBindingFromConfig(active);
    const diff = summarizeProfileDiff(git, active.profile);
    const setupGate = buildOpenPondProfileSetupGate({
      actionCatalog: catalogResult.actionCatalog,
      sourceSetupRequirements: catalogResult.sourceSetupRequirements,
    });
    const summary = summarizeProfileState({
      agents,
      actionCatalog: catalogResult.actionCatalog,
      catalog: catalogResult.catalog,
      diff,
      git,
      hosted,
      lastCheck: active.lastCheck ?? null,
      error: null,
    });
    return {
      mode: "local",
      repoPath: active.repoPath,
      activeProfile: active.profile,
      sourcePath,
      manifestPath: path.join(active.repoPath, PROFILE_REPO_MANIFEST),
      agents,
      skills: skillResult.skills,
      evals,
      git,
      catalog: catalogResult.catalog,
      skillCatalog: skillResult.skillCatalog,
      actionCatalog: catalogResult.actionCatalog,
      sourceSetupRequirements: catalogResult.sourceSetupRequirements,
      setupGate,
      diff,
      hosted,
      summary,
      lastCheck: active.lastCheck ?? null,
      error: null,
    };
  } catch (error) {
    const git = await loadProfileGitState(active.repoPath).catch(() => null);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      mode: "local",
      repoPath: active.repoPath,
      activeProfile: active.profile,
      sourcePath: null,
      manifestPath: path.join(active.repoPath, PROFILE_REPO_MANIFEST),
      agents: [],
      skills: [],
      evals: [],
      git,
      catalog: emptyProfileCatalogState(errorMessage),
      skillCatalog: emptyProfileSkillCatalogState(errorMessage),
      actionCatalog: [],
      sourceSetupRequirements: [],
      setupGate: emptyProfileSetupGate(),
      diff: emptyProfileDiffSummary(),
      hosted: hostedBindingFromConfig(active),
      summary: emptyProfileSummary(errorMessage),
      lastCheck: active.lastCheck ?? null,
      error: errorMessage,
    };
  }
}

/** Inspect an explicitly authorized source checkout without changing the
 * device's selected Profile or its personal configuration. */
export async function loadOpenPondProfileStateFromSource(input: {
  repoPath: string;
  profileId: string;
}): Promise<OpenPondProfileState> {
  return loadOpenPondProfileStateForConfig({
    repoPath: path.resolve(input.repoPath),
    profile: input.profileId,
    mode: "local",
  });
}

export async function requireActiveLocalProfile(): Promise<{
  config: LocalOpenPondProfileConfig;
  state: OpenPondProfileState;
}> {
  const config = (await loadGlobalConfig()).openpondProfile;
  if (!config) {
    throw new Error(
      "No active OpenPond profile. Run `openpond init` or `openpond profile load --path <dir>`."
    );
  }
  const state = await loadOpenPondProfileState();
  if (state.error) throw new Error(state.error);
  if (!state.sourcePath)
    throw new Error("Active OpenPond profile has no source path.");
  return { config, state };
}

export async function runProfileSdkCommand(
  input: RunProfileCommandInput
): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
}> {
  const active = await requireActiveLocalProfile();
  const requestedRunArgs = input.command === "run" ? input.args ?? [] : [];
  const selectedAction =
    input.command === "run"
      ? active.state.actionCatalog.find(
          (action) => action.id === requestedRunArgs[0]
        )
      : null;
  if (input.chatChannel && (!selectedAction?.supportsDirectChat || input.cwd ||
      active.state.actionCatalog.filter(action => action.id === selectedAction.id).length !== 1)) {
    throw new Error("This action is unavailable for local chat. Refresh the Profile.");
  }
  const cwd = path.resolve(
    input.cwd ?? selectedAction?.sourcePath ?? active.state.sourcePath!
  );
  const runArgs =
    input.command === "run"
      ? runCommandArgs(
          cwd,
          input.args ?? [],
          selectedAction?.sourceActionId ?? null
        )
      : null;
  if (input.command === "run" && runArgs) {
    if (input.chatChannel) runArgs.push("--chat-channel");
    const actionId = runArgs[0]!;
    const catalog =
      path.resolve(active.state.sourcePath!) === cwd
        ? {
            actionCatalog: active.state.actionCatalog,
            sourceSetupRequirements: active.state.sourceSetupRequirements,
          }
        : await loadProfileActionCatalog(cwd);
    assertOpenPondProfileActionReady(
      actionId,
      buildOpenPondProfileSetupGate({
        actionCatalog: catalog.actionCatalog,
        sourceSetupRequirements: catalog.sourceSetupRequirements,
        actionId,
      })
    );
  }
  const result = await runAgentSdkProjectCommand({
    command: input.command,
    args:
      input.command === "run"
        ? runArgs ?? runCommandArgs(cwd, input.args ?? [])
        : input.args,
    cwd,
    inherit: input.inherit,
    throwOnFailure: false,
  });
  if (
    input.command === "inspect" ||
    input.command === "build" ||
    input.command === "validate" ||
    input.command === "eval"
  ) {
    await saveProfileCheckStatus(input.command, result.code);
  }
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new Error(
      detail ||
        `${input.command} failed with exit code ${result.code ?? "unknown"}`
    );
  }
  return result;
}

export async function runAgentSdkProjectCommand(
  input: RunProfileCommandInput & {
    cwd: string;
    throwOnFailure?: boolean;
  }
): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}> {
  const cwd = path.resolve(input.cwd);
  const cli = resolveAgentSdkCliLaunch();
  const args =
    input.command === "run"
      ? [...cli.args, input.command, ...(input.args ?? [])]
      : [...cli.args, input.command, "--cwd", cwd, ...(input.args ?? [])];
  const result = await spawnCommand(cli.command, args, {
    cwd,
    inherit: input.inherit,
    timeoutMs: input.timeoutMs,
    maxOutputBytes: input.maxOutputBytes,
  });
  if (input.throwOnFailure !== false && result.code !== 0) {
    const detail = commandFailureDetail(result, input.command);
    throw new Error(
      detail ||
        `${input.command} failed with exit code ${result.code ?? "unknown"}`
    );
  }
  return result;
}

function runCommandArgs(
  cwd: string,
  args: string[],
  sourceActionId: string | null = null
): string[] {
  const [actionName, ...rest] = args;
  if (!actionName || actionName.startsWith("--")) {
    throw new Error("run requires an action name");
  }
  return [sourceActionId ?? actionName, "--cwd", cwd, ...rest];
}

export async function runProfileCheck(kind: string | undefined): Promise<void> {
  const checks =
    !kind || kind === "all"
      ? (["inspect", "build", "validate", "eval"] as ProfileCheckCommand[])
      : ([kind] as ProfileCheckCommand[]);
  const active = await requireActiveLocalProfile();
  const manifest = await readProfileManifest(active.config.repoPath);
  const sources = profileCatalogSources({
    manifest,
    profile: active.config.profile,
    profileSourcePath: active.state.sourcePath!,
    agents: active.state.agents,
  });
  if (sources.length === 0) {
    if (checks.some((command) => command !== "inspect" && command !== "build" && command !== "validate" && command !== "eval")) {
      throw new Error("check kind must be one of inspect, build, validate, eval, all");
    }
    // No enabled Agent packages means there are no SDK artifacts to validate.
    await saveProfileCheckStatus("validate", 0);
    return;
  }
  for (const command of checks) {
    if (
      command !== "inspect" &&
      command !== "build" &&
      command !== "validate" &&
      command !== "eval"
    ) {
      throw new Error(
        "check kind must be one of inspect, build, validate, eval, all"
      );
    }
    for (const source of sources) {
      await runProfileCheckForSource({
        command,
        source,
        profileSourcePath: active.state.sourcePath!,
        sourceCount: sources.length,
      });
    }
  }
}

async function runProfileCheckForSource(input: {
  command: ProfileCheckCommand;
  source: ReturnType<typeof profileCatalogSources>[number];
  profileSourcePath: string;
  sourceCount: number;
}): Promise<void> {
  const args =
    input.command === "inspect" ||
    input.command === "validate" ||
    input.command === "eval"
      ? ["--json"]
      : [];
  if (input.sourceCount > 1) {
    const label =
      path.relative(input.profileSourcePath, input.source.sourcePath) || ".";
    console.log(
      `\n[profile:${input.source.agentId}] ${input.command} ${label}`
    );
  }
  const result = await runAgentSdkProjectCommand({
    command: input.command,
    args,
    cwd: input.source.sourcePath,
    inherit: false,
    throwOnFailure: false,
  });
  if (result.stdout.trim()) console.log(result.stdout.trim());
  if (result.stderr.trim()) console.error(result.stderr.trim());
  await saveProfileCheckStatus(input.command, result.code);
  if (result.code !== 0) {
    const detail = commandFailureDetail(result, input.command);
    throw new Error(
      [
        `Profile check failed for enabled agent ${input.source.agentId} at ${input.source.sourcePath}.`,
        detail ||
          `${input.command} failed with exit code ${result.code ?? "unknown"}`,
      ].join("\n")
    );
  }
}

export async function commitActiveProfileChanges(message?: string): Promise<{
  committed: boolean;
  stdout: string;
  stderr: string;
  state: OpenPondProfileState;
}> {
  const active = await requireActiveLocalProfile();
  if (!active.state.repoPath) {
    throw new Error("Active OpenPond profile has no repo path.");
  }
  const result = await commitProfileChanges(
    active.state.repoPath,
    message?.trim() ||
      `Update OpenPond profile ${
        active.state.activeProfile ?? DEFAULT_LOCAL_PROFILE
      }`
  );
  return {
    committed: result.committed,
    stdout: result.stdout,
    stderr: result.stderr,
    state: await loadOpenPondProfileState(),
  };
}

export async function saveProfilePushStatus(
  status: LocalOpenPondProfilePushStatus
): Promise<void> {
  const config = (await loadGlobalConfig()).openpondProfile;
  if (!config) return;
  const profiles = profileConfigEntries(config).map((entry) =>
    path.resolve(entry.repoPath) === path.resolve(config.repoPath) &&
    entry.profile === config.profile
      ? { ...entry, lastPush: status }
      : entry
  );
  await saveGlobalConfig({
    openpondProfile: {
      ...config,
      lastPush: status,
      profiles,
    },
  });
}

async function saveProfileCheckStatus(
  command: LocalOpenPondProfileCheckStatus["command"],
  exitCode: number | null
): Promise<void> {
  const config = (await loadGlobalConfig()).openpondProfile;
  if (!config) return;
  const sourceHead = await profileGitHead(config.repoPath).catch(() => null);
  const lastCheck: LocalOpenPondProfileCheckStatus = {
    command,
    status: exitCode === 0 ? "passed" : "failed",
    checkedAt: new Date().toISOString(),
    exitCode,
    sourceHead,
  };
  const profiles = profileConfigEntries(config).map((entry) =>
    path.resolve(entry.repoPath) === path.resolve(config.repoPath) &&
    entry.profile === config.profile
      ? { ...entry, lastCheck }
      : entry
  );
  await saveGlobalConfig({
    openpondProfile: {
      ...config,
      lastCheck,
      profiles,
    },
  });
}

async function ensureProfileSource(
  profileSourcePath: string,
  template: string,
  force: boolean
): Promise<void> {
  await mkdir(profileSourcePath, { recursive: true });
  const entries = await readdir(profileSourcePath);
  if (entries.length > 0 && !force) return;
  const packaged = packagedAgentSdkRoot();
  const sdkRoot = packaged ?? resolveAgentSdkRoot();
  const templateDir = path.join(sdkRoot, "templates", template);
  if (!existsSync(templateDir)) {
    throw new Error(`Unknown agent template "${template}".`);
  }
  const sourceAsset = path.join(templateDir, "agent", "agent.ts.template");
  await cp(templateDir, profileSourcePath, {
    recursive: true,
    filter: (source) => source !== sourceAsset,
    force,
    errorOnExist: false,
  });
  if (packaged) {
    await cp(sourceAsset, path.join(profileSourcePath, "agent", "agent.ts"), { force });
  }
  await rewriteTemplateSdkDependency(profileSourcePath, sdkRoot);
}

async function ensureProfileScaffoldFiles(profileSourcePath: string, profile: string): Promise<void> {
  // The template copy has completed. Populate independent component directories
  // together, before the repository is staged for its initial commit.
  const directories = [
    "agents",
    "skills",
    "workflows",
    "actions",
    "extensions",
    "prompts",
    "goals",
    "evals",
    "settings",
    "traces",
  ];
  await Promise.all(directories.map(dir => mkdir(path.join(profileSourcePath, dir), { recursive: true })));
  const profileManifestPath = path.join(profileSourcePath, PROFILE_MANIFEST);
  if (!existsSync(profileManifestPath)) {
    await writeFile(
      profileManifestPath,
      [
        "schema: openpond.profile.v1",
        `profile: ${profile}`,
        "agents:",
        `  - id: ${DEFAULT_PROFILE_AGENT}`,
        "    path: agent/agent.ts",
        "    enabled: true",
        "",
      ].join("\n"),
      "utf8"
    );
  }
  const lockPath = path.join(profileSourcePath, "openpond.lock");
  if (!existsSync(lockPath)) {
    await writeFile(
      lockPath,
      "# OpenPond profile lockfile placeholder\n",
      "utf8"
    );
  }
}

async function rewriteTemplateSdkDependency(
  profileSourcePath: string,
  sdkRoot: string
): Promise<void> {
  const packageJsonPath = path.join(profileSourcePath, "package.json");
  const raw = await readFile(packageJsonPath, "utf8");
  const packageJson = JSON.parse(raw) as {
    dependencies?: Record<string, string>;
  };
  packageJson.dependencies = {
    ...packageJson.dependencies,
    "openpond-agent-sdk": `file:${sdkRoot}`,
  };
  await writeFile(
    packageJsonPath,
    `${JSON.stringify(packageJson, null, 2)}\n`,
    "utf8"
  );
}

async function ensureProfileDependencies(
  profileSourcePath: string
): Promise<void> {
  if (!existsSync(path.join(profileSourcePath, "package.json"))) return;
  const sdkRoot = resolveAgentSdkRoot();
  await ensureAgentSdkBuilt(sdkRoot);
  const nodeModulesPath = path.join(profileSourcePath, "node_modules");
  const sdkLinkPath = path.join(nodeModulesPath, "openpond-agent-sdk");
  await mkdir(nodeModulesPath, { recursive: true });
  if (!existsSync(sdkLinkPath)) {
    await symlink(sdkRoot, sdkLinkPath, "dir");
  }
}

async function ensureAgentSdkBuilt(sdkRoot: string): Promise<void> {
  if (
    existsSync(path.join(sdkRoot, "dist", "cli.js")) &&
    existsSync(path.join(sdkRoot, "dist", "primitives", "index.js"))
  ) {
    return;
  }
  const buildScript = path.join(sdkRoot, "scripts", "build.ts");
  if (!existsSync(buildScript)) {
    throw new Error(
      `Resolved openpond-agent-sdk at ${sdkRoot}, but built SDK files are missing.`
    );
  }
  const result = await spawnCommand(
    process.execPath,
    [resolveTsxCli(sdkRoot), buildScript],
    { cwd: sdkRoot }
  );
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new Error(
      detail ||
        `openpond-agent-sdk build failed with exit code ${
          result.code ?? "unknown"
        }`
    );
  }
}

async function listProfileAgents(
  manifest: ProfileRepoManifest,
  profile: string
): Promise<OpenPondProfileAgent[]> {
  const profileConfig = manifest.profiles[profile];
  if (!profileConfig) return [];
  const defaultAgent = profileConfig.defaultAgent ?? DEFAULT_PROFILE_AGENT;
  const enabled = new Set(profileConfig.enabledAgents ?? [defaultAgent]);
  return Array.from(enabled).map((id) => ({
    id,
    name: profileConfig.agentNames?.[id]?.trim() || id,
    path: id === DEFAULT_PROFILE_AGENT ? "agent/agent.ts" : `agents/${id}`,
    enabled: true,
  }));
}

function profileCatalogSources(input: {
  manifest: ProfileRepoManifest;
  profile: string;
  profileSourcePath: string;
  agents: OpenPondProfileAgent[];
}) {
  const defaultAgent =
    input.manifest.profiles[input.profile]?.defaultAgent ??
    DEFAULT_PROFILE_AGENT;
  return input.agents.map((agent) => ({
    agentId: agent.id,
    sourcePath:
      agent.id === DEFAULT_PROFILE_AGENT
        ? input.profileSourcePath
        : path.join(input.profileSourcePath, "agents", agent.id),
    preferred: agent.id === defaultAgent,
  }));
}

async function loadProfileEvals(
  profileSourcePath: string,
  sources: ReturnType<typeof profileCatalogSources>
): Promise<OpenPondProfileEval[]> {
  const evals = new Map<string, OpenPondProfileEval>();
  const roots = [
    {
      root: path.join(profileSourcePath, "evals"),
      agentId: null as string | null,
    },
    ...sources.flatMap((source) => [
      {
        root: path.join(source.sourcePath, "agent", "evals"),
        agentId: source.agentId,
      },
      { root: path.join(source.sourcePath, "evals"), agentId: source.agentId },
    ]),
  ];
  for (const entry of roots) {
    for (const sourcePath of await listEvalSourceFiles(entry.root)) {
      const relativePath = path
        .relative(profileSourcePath, sourcePath)
        .split(path.sep)
        .join("/");
      if (evals.has(relativePath)) continue;
      evals.set(relativePath, {
        id: relativePath,
        name: path
          .basename(sourcePath)
          .replace(/\.eval\.[^.]+$/i, "")
          .replace(/\.[^.]+$/i, ""),
        path: relativePath,
        agentId: entry.agentId,
        sourcePath,
      });
    }
  }
  return [...evals.values()].sort(
    (left, right) =>
      left.name.localeCompare(right.name) || left.path.localeCompare(right.path)
  );
}

async function listEvalSourceFiles(root: string): Promise<string[]> {
  if (!existsSync(root)) return [];
  const files: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const sourcePath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listEvalSourceFiles(sourcePath)));
    } else if (
      entry.isFile() &&
      /\.eval\.(?:[cm]?[jt]sx?)$/i.test(entry.name)
    ) {
      files.push(sourcePath);
    }
  }
  return files;
}

function hostedBindingFromConfig(
  config: LocalOpenPondProfileConfig
): OpenPondProfileHostedBinding | null {
  const push = config.lastPush;
  if (!push) return null;
  return {
    teamId: push.teamId ?? null,
    projectId: push.projectId ?? null,
    sourceRef: push.sourceRef ?? null,
    sourceCommitSha: push.hostedHead ?? null,
    lastPushedAt: push.pushedAt,
    lastPushedLocalHead: push.localHead ?? null,
    lastPushedHostedHead: push.hostedHead ?? null,
    promotionStatus: push.promotionStatus ?? null,
    hostedRunStatus: push.hostedRunStatus ?? null,
    hostedRunAgentId: push.hostedRunAgentId ?? null,
    hostedRunId: push.hostedRunId ?? null,
    hostedRunAt: push.hostedRunAt ?? null,
    hostedSourceMaterialization: push.hostedSourceMaterialization ?? null,
    hostedSourceCheck: push.hostedSourceCheck ?? null,
    hostedPublish: push.hostedPublish ?? null,
    hostedRun: push.hostedRun ?? null,
  };
}

function summarizeProfileState(input: {
  agents: OpenPondProfileAgent[];
  actionCatalog: OpenPondProfileActionCatalogEntry[];
  catalog: OpenPondProfileCatalogState;
  diff: OpenPondProfileDiffSummary;
  git: OpenPondProfileGitState;
  hosted: OpenPondProfileHostedBinding | null;
  lastCheck: LocalOpenPondProfileCheckStatus | null;
  error: string | null;
}): OpenPondProfileSummary {
  const defaultAction =
    input.actionCatalog.find((action) => action.id === "chat")?.id ??
    input.actionCatalog.find((action) => action.name === "chat")?.id ??
    input.actionCatalog.find((action) => action.id.endsWith(".chat"))?.id ??
    null;
  const checkFresh = Boolean(
    !input.catalog.stale && !input.git.dirty && input.git.head && (
      input.agents.length === 0 || (
        input.lastCheck?.status === "passed"
        && input.lastCheck.sourceHead === input.git.head
      )
    )
  );
  const checkStaleReason = input.agents.length === 0 && !input.catalog.stale && !input.git.dirty
    ? null
    : profileCheckStaleReason({
    catalog: input.catalog,
    git: input.git,
    lastCheck: input.lastCheck,
  });

  if (input.error) {
    return {
      state: "error",
      message: input.error,
      agentCount: input.agents.length,
      actionCount: input.actionCatalog.length,
      defaultAction,
      checkFresh,
      checkStaleReason,
      localHead: input.git.head,
      hostedHead: input.hosted?.sourceCommitSha ?? null,
    };
  }
  if (!input.git.isRepo) {
    return {
      state: "error",
      message: "Profile source is not Git-backed.",
      agentCount: input.agents.length,
      actionCount: input.actionCatalog.length,
      defaultAction,
      checkFresh: false,
      checkStaleReason: "Profile source is not Git-backed.",
      localHead: null,
      hostedHead: input.hosted?.sourceCommitSha ?? null,
    };
  }
  if (!input.git.head) {
    return {
      state: "pending_commit",
      message: "Profile source is ready for its first commit.",
      agentCount: input.agents.length,
      actionCount: input.actionCatalog.length,
      defaultAction,
      checkFresh: false,
      checkStaleReason: "Profile source has no committed head.",
      localHead: null,
      hostedHead: input.hosted?.sourceCommitSha ?? null,
    };
  }
  if (input.git.dirty) {
    return {
      state: "dirty",
      message: profileDirtyMessage(input.diff),
      agentCount: input.agents.length,
      actionCount: input.actionCatalog.length,
      defaultAction,
      checkFresh,
      checkStaleReason,
      localHead: input.git.head,
      hostedHead: input.hosted?.sourceCommitSha ?? null,
    };
  }
  return {
    state: "ready",
    message: input.catalog.stale
      ? "Profile source is clean; action catalog needs inspect/build."
      : "Profile source is clean.",
    agentCount: input.agents.length,
    actionCount: input.actionCatalog.length,
    defaultAction,
    checkFresh,
    checkStaleReason,
    localHead: input.git.head,
    hostedHead: input.hosted?.sourceCommitSha ?? null,
  };
}

function profileCheckStaleReason(input: {
  catalog: OpenPondProfileCatalogState;
  git: OpenPondProfileGitState;
  lastCheck: LocalOpenPondProfileCheckStatus | null;
}): string | null {
  if (input.catalog.error) return `Catalog error: ${input.catalog.error}`;
  if (input.catalog.stale)
    return "Action catalog artifacts are missing or stale.";
  if (!input.lastCheck) return "Profile checks have not run.";
  if (input.lastCheck.status !== "passed")
    return `Last ${input.lastCheck.command} check failed.`;
  if (!input.git.isRepo)
    return "Set up Git in the profile folder to track revisions and publish changes.";
  if (!input.lastCheck.sourceHead)
    return "Last check did not record a source head.";
  if (input.git.head && input.lastCheck.sourceHead !== input.git.head) {
    return "Profile source changed since the last check.";
  }
  if (input.git.dirty) return "Profile has uncommitted source changes.";
  return null;
}

function profileDirtyMessage(diff: OpenPondProfileDiffSummary): string {
  const parts: string[] = [];
  if (diff.changedAgents.length > 0)
    parts.push(`${diff.changedAgents.length} changed agent(s)`);
  if (diff.newAgents.length > 0)
    parts.push(`${diff.newAgents.length} new agent(s)`);
  if (diff.deletedAgents.length > 0)
    parts.push(`${diff.deletedAgents.length} deleted agent(s)`);
  if (diff.changedSkills.length > 0)
    parts.push(`${diff.changedSkills.length} changed skill(s)`);
  if (diff.changedActions.length > 0)
    parts.push(`${diff.changedActions.length} changed action(s)`);
  if (diff.changedExtensions.length > 0)
    parts.push(`${diff.changedExtensions.length} changed extension(s)`);
  if (diff.setupChanges.length > 0)
    parts.push(`${diff.setupChanges.length} setup change(s)`);
  if (diff.envRequirementChanges.length > 0)
    parts.push(
      `${diff.envRequirementChanges.length} env requirement change(s)`
    );
  return parts.length > 0
    ? `Profile has ${parts.join(", ")}.`
    : "Profile has uncommitted source changes.";
}

function summarizeProfileDiff(
  git: OpenPondProfileGitState,
  profile: string
): OpenPondProfileDiffSummary {
  const diff = emptyProfileDiffSummary();
  diff.files = git.files;
  const profileRoot = `profiles/${profile}/`;
  for (const file of git.files) {
    const normalized = file.path.replace(/\\/g, "/");
    if (normalized === PROFILE_REPO_MANIFEST || normalized === ".gitignore") {
      addUnique(diff.setupChanges, normalized);
      continue;
    }
    if (!normalized.startsWith(profileRoot)) continue;
    const relative = normalized.slice(profileRoot.length);
    classifyProfileFileChange(diff, file, relative);
  }
  return diff;
}

function classifyProfileFileChange(
  diff: OpenPondProfileDiffSummary,
  file: OpenPondProfileGitFileChange,
  relativePath: string
): void {
  const firstSegment = relativePath.split("/")[0] ?? "";
  if (firstSegment === "agent") {
    addAgentChange(diff, DEFAULT_PROFILE_AGENT, file.category);
  } else if (firstSegment === "agents") {
    const agentId = relativePath.split("/")[1];
    if (agentId) addAgentChange(diff, agentId, file.category);
  } else if (firstSegment === "skills") {
    addUnique(diff.changedSkills, relativePath.split("/")[1] ?? relativePath);
  } else if (firstSegment === "actions") {
    addUnique(diff.changedActions, relativePath.split("/")[1] ?? relativePath);
  } else if (firstSegment === "extensions") {
    addUnique(
      diff.changedExtensions,
      relativePath.split("/")[1] ?? relativePath
    );
  } else if (
    firstSegment === "settings" ||
    relativePath === "package.json" ||
    relativePath === "openpond.yaml" ||
    relativePath === "openpond.lock"
  ) {
    addUnique(diff.setupChanges, relativePath);
  }

  if (relativePath.toLowerCase().includes("env")) {
    addUnique(diff.envRequirementChanges, relativePath);
  }
  if (relativePath.startsWith(".openpond/")) {
    addUnique(diff.changedActions, "catalog");
  }
}

function addAgentChange(
  diff: OpenPondProfileDiffSummary,
  agentId: string,
  category: OpenPondProfileGitFileChange["category"]
): void {
  if (category === "added" || category === "untracked") {
    addUnique(diff.newAgents, agentId);
    return;
  }
  if (category === "deleted") {
    addUnique(diff.deletedAgents, agentId);
    return;
  }
  addUnique(diff.changedAgents, agentId);
}

function addUnique(values: string[], value: string): void {
  if (!value || values.includes(value)) return;
  values.push(value);
}

function normalizeProfileName(value: string | undefined | null): string {
  const trimmed = value?.trim();
  if (!trimmed) return DEFAULT_LOCAL_PROFILE;
  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    throw new Error(
      "profile name may only contain letters, numbers, dots, underscores, and hyphens"
    );
  }
  return trimmed;
}

function normalizeAgentDisplayName(value: string): string {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new Error("Agent name is required.");
  if (name.length > 80)
    throw new Error("Agent name must be 80 characters or fewer.");
  // Reject ASCII control characters, including DEL, in display names.
  // oxlint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error("Agent name cannot contain control characters.");
  }
  return name;
}

function defaultProfileManifest(
  profile: string,
  profilePath: string
): ProfileRepoManifest {
  return {
    schema: "openpond.profileRepo.v1",
    defaultProfile: profile,
    profiles: {
      [profile]: {
        path: profilePath,
        defaultAgent: DEFAULT_PROFILE_AGENT,
        enabledAgents: [DEFAULT_PROFILE_AGENT],
      },
    },
  };
}

async function readProfileManifest(
  repoPath: string
): Promise<ProfileRepoManifest> {
  const manifestPath = path.join(repoPath, PROFILE_REPO_MANIFEST);
  const raw = await readFile(manifestPath, "utf8");
  const parsed = JSON.parse(raw) as ProfileRepoManifest;
  if (
    parsed.schema !== "openpond.profileRepo.v1" ||
    !parsed.profiles ||
    typeof parsed.profiles !== "object"
  ) {
    throw new Error(
      `${manifestPath} is not an OpenPond profile repo manifest.`
    );
  }
  return parsed;
}

async function writeProfileManifest(
  repoPath: string,
  manifest: ProfileRepoManifest
): Promise<void> {
  await writeFile(
    path.join(repoPath, PROFILE_REPO_MANIFEST),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8"
  );
}

function profileSourcePath(
  manifest: ProfileRepoManifest,
  repoPath: string,
  profile: string
): string {
  const profileConfig = manifest.profiles[profile];
  if (!profileConfig) {
    throw new Error(
      `Profile "${profile}" was not found in ${path.join(
        repoPath,
        PROFILE_REPO_MANIFEST
      )}.`
    );
  }
  const sourcePath = path.resolve(repoPath, profileConfig.path);
  if (!existsSync(sourcePath)) {
    throw new Error(`Profile source path does not exist: ${sourcePath}`);
  }
  return sourcePath;
}

function verifyAgentPackageIntegrity(
  agentPackage: InstallableAgentPackage
): void {
  let totalSizeBytes = 0;
  const seen = new Set<string>();
  for (const file of agentPackage.source.files) {
    const filePath = normalizeAgentPackagePath(file.path);
    if (seen.has(filePath)) {
      throw new Error(
        `Agent package contains duplicate source path ${filePath}.`
      );
    }
    seen.add(filePath);
    const bytes = Buffer.from(file.contentsBase64, "base64");
    if (
      bytes.byteLength !== file.sizeBytes ||
      createHash("sha256").update(bytes).digest("hex") !== file.sha256
    ) {
      throw new Error(`Agent package source checksum failed for ${filePath}.`);
    }
    totalSizeBytes += bytes.byteLength;
  }
  if (totalSizeBytes !== agentPackage.source.totalSizeBytes) {
    throw new Error("Agent package source size does not match its manifest.");
  }
  const { digest: _digest, versionId: _versionId, ...canonical } = agentPackage;
  const digest = createHash("sha256")
    .update(stableAgentPackageJson(canonical))
    .digest("hex");
  if (
    digest !== agentPackage.digest ||
    agentPackage.versionId !== `agent-${digest.slice(0, 20)}`
  ) {
    throw new Error("Agent package content digest does not match its version.");
  }
}

async function materializeAgentPackage(
  target: string,
  agentPackage: InstallableAgentPackage
): Promise<void> {
  await mkdir(target, { recursive: true, mode: 0o700 });
  for (const file of agentPackage.source.files) {
    const relativePath = normalizeAgentPackagePath(file.path);
    const destination = path.resolve(target, relativePath);
    if (!destination.startsWith(`${path.resolve(target)}${path.sep}`)) {
      throw new Error("Agent package source path escapes its install root.");
    }
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    let bytes = Buffer.from(file.contentsBase64, "base64");
    if (relativePath === "package.json") {
      const packageJson = JSON.parse(bytes.toString("utf8")) as {
        dependencies?: Record<string, string>;
      };
      packageJson.dependencies = {
        ...packageJson.dependencies,
        "openpond-agent-sdk": `file:${resolveAgentSdkRoot()}`,
      };
      bytes = Buffer.from(`${JSON.stringify(packageJson, null, 2)}\n`, "utf8");
    }
    await writeFile(destination, bytes, { mode: 0o600, flag: "wx" });
  }
  const provenancePath = path.join(
    target,
    ".openpond",
    "agent-package-origin.json"
  );
  await mkdir(path.dirname(provenancePath), { recursive: true, mode: 0o700 });
  await writeFile(
    provenancePath,
    `${JSON.stringify(
      {
        schema: "openpond.agent-package-origin.v1",
        agentId: agentPackage.agentId,
        versionId: agentPackage.versionId,
        digest: agentPackage.digest,
        validationReceiptIds: agentPackage.receipts
          .filter((receipt) => receipt.kind === "sdk_validation")
          .map((receipt) => receipt.id),
        evalReceiptIds: agentPackage.receipts
          .filter((receipt) => receipt.kind === "sdk_eval")
          .map((receipt) => receipt.id),
      },
      null,
      2
    )}\n`,
    { mode: 0o600, flag: "wx" }
  );
}

function normalizeAgentPackagePath(value: string): string {
  const normalized = value.trim().replaceAll("\\", "/");
  const clean = path.posix.normalize(normalized);
  if (
    !clean ||
    clean === "." ||
    clean === ".." ||
    clean.startsWith("/") ||
    clean.startsWith("../") ||
    clean.split("/").some((part) => part === "..")
  ) {
    throw new Error(`Agent package contains an invalid source path: ${value}.`);
  }
  return clean;
}

function stableAgentPackageJson(value: unknown): string {
  return JSON.stringify(sortAgentPackageJson(value));
}

function sortAgentPackageJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortAgentPackageJson);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, sortAgentPackageJson(child)])
  );
}

function resolveAgentSdkRoot(): string {
  const packaged = packagedAgentSdkRoot();
  if (packaged) return packaged;
  const packageJsonPath = require.resolve("openpond-agent-sdk/package.json");
  return path.dirname(packageJsonPath);
}

export async function prepareAgentSdkRuntimePackage(): Promise<string> {
  const sdkRoot = resolveAgentSdkRoot();
  await ensureAgentSdkBuilt(sdkRoot);
  return sdkRoot;
}

function resolveAgentSdkCliLaunch(): { command: string; args: string[] } {
  const sdkRoot = resolveAgentSdkRoot();
  const distCli = path.join(sdkRoot, "dist", "cli.js");
  if (existsSync(distCli))
    return { command: process.execPath, args: [distCli] };
  const sourceCli = path.join(sdkRoot, "src", "cli.ts");
  if (existsSync(sourceCli)) {
    return {
      command: process.execPath,
      args: [resolveTsxCli(sdkRoot), sourceCli],
    };
  }
  throw new Error(`openpond-agent CLI was not found under ${sdkRoot}`);
}

function resolveTsxCli(packageRoot: string): string {
  return createRequire(path.join(packageRoot, "package.json")).resolve(
    "tsx/cli"
  );
}

async function spawnCommand(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    inherit?: boolean;
    timeoutMs?: number;
    maxOutputBytes?: number;
  } = {}
): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}> {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {
      cwd: options.cwd,
      stdio: options.inherit ? "inherit" : "pipe",
    });
    let stdout = "";
    let stderr = "";
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let timedOut = false;
    const timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;
    const maxOutputBytes = options.maxOutputBytes ?? 2 * 1024 * 1024;
    const timeout =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            proc.kill("SIGTERM");
          }, timeoutMs)
        : null;
    const forceKill =
      timeoutMs > 0
        ? setTimeout(() => {
            if (timedOut && proc.exitCode === null) proc.kill("SIGKILL");
          }, timeoutMs + 5000)
        : null;
    if (!options.inherit) {
      proc.stdout?.on("data", (chunk) => {
        const next = appendBoundedOutput(
          stdout,
          String(chunk),
          maxOutputBytes,
          stdoutTruncated
        );
        stdout = next.text;
        stdoutTruncated = next.truncated;
      });
      proc.stderr?.on("data", (chunk) => {
        const next = appendBoundedOutput(
          stderr,
          String(chunk),
          maxOutputBytes,
          stderrTruncated
        );
        stderr = next.text;
        stderrTruncated = next.truncated;
      });
    }
    const clearTimers = () => {
      if (timeout) clearTimeout(timeout);
      if (forceKill) clearTimeout(forceKill);
    };
    proc.on("error", (error) => {
      clearTimers();
      reject(error);
    });
    proc.on("close", (code) => {
      clearTimers();
      resolve({
        code,
        stdout,
        stderr,
        timedOut,
        stdoutTruncated,
        stderrTruncated,
      });
    });
  });
}

function appendBoundedOutput(
  current: string,
  chunk: string,
  maxBytes: number,
  alreadyTruncated: boolean
): { text: string; truncated: boolean } {
  if (alreadyTruncated) return { text: current, truncated: true };
  const combined = `${current}${chunk}`;
  if (Buffer.byteLength(combined, "utf8") <= maxBytes) {
    return { text: combined, truncated: false };
  }
  const text = `${Buffer.from(combined)
    .subarray(0, Math.max(0, maxBytes))
    .toString("utf8")}\n[truncated after ${maxBytes} bytes]\n`;
  return { text, truncated: true };
}

function commandFailureDetail(
  result: {
    stdout: string;
    stderr: string;
    timedOut?: boolean;
    stdoutTruncated?: boolean;
    stderrTruncated?: boolean;
  },
  command: string
): string {
  const detail = result.stderr.trim() || result.stdout.trim();
  const notes = [
    result.timedOut ? `${command} timed out` : "",
    result.stdoutTruncated ? "stdout truncated" : "",
    result.stderrTruncated ? "stderr truncated" : "",
  ].filter(Boolean);
  return [detail, ...notes].filter(Boolean).join("\n");
}
