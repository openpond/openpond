import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type {
  BootstrapPayload,
  ChatProvider,
  OpenPondProfileCatalogEntry,
} from "@openpond/contracts";
import {
  FileText,
  CloudUpload,
  FolderGit2,
  GitCommit,
  Plus,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from "../icons";
import { api, type ClientConnection } from "../../api";
import { ProfileAgentsSection } from "../profile/ProfileAgentsSection";
import { ProfileEvaluationsSection, type ProfileEvaluationTarget } from "../profile/ProfileEvaluationsSection";
import { ProfileSelector } from "../profile/ProfileSelector";
import { ProfileSettingsMenu } from "../profile/ProfileSettingsMenu";
import "../../styles/workspace/git-dialogs.css";
import "../../styles/settings/profile-catalog.css";
import { openPondProfileRefsEqual } from "../../lib/profile-selection";
import { ProfilePublicationDialog } from "./ProfilePublicationDialog";
import { desktopProfileScope } from "../../lib/desktop-profile-scope";

type ProfileState = NonNullable<BootstrapPayload["profile"]>;
type ProfileSkill = ProfileState["skills"][number];
type ProfileSyncDifference = {
  label: string;
  detail: string;
  count: number;
  tone?: "warning";
};
type ProfileStatusCell = {
  state: "ready" | "warning" | "loading" | "disabled";
  label: string;
};

type ProfileSettingsSectionProps = {
  section?: "all" | "profile" | "agents" | "controls";
  catalogPresentation?: "list" | "select";
  payload: BootstrapPayload | null;
  connection: ClientConnection | null;
  onPayload: (payload: BootstrapPayload) => void;
  onError: (message: string | null) => void;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
  onSkillCommand?: (command: string, provider?: ChatProvider) => void;
  onOpenSession?: (sessionId: string) => void;
  overviewContent?: ReactNode;
};

export function ProfileSettingsSection({
  section = "all",
  catalogPresentation = "list",
  payload,
  connection,
  onPayload,
  onError,
  onToast,
  onSkillCommand,
  overviewContent,
}: ProfileSettingsSectionProps) {
  const [profileCommitMessage, setProfileCommitMessage] = useState("");
  const [profileBusy, setProfileBusy] = useState<string | null>(null);
  const [addProfileOpen, setAddProfileOpen] = useState(false);
  const [removeProfileTarget, setRemoveProfileTarget] = useState<OpenPondProfileCatalogEntry | null>(null);
  const [publicationTarget, setPublicationTarget] = useState<OpenPondProfileCatalogEntry | null>(null);
  const [evaluationTarget, setEvaluationTarget] = useState<ProfileEvaluationTarget | null>(null);
  const scope = desktopProfileScope(payload);
  const latest = useRef({ connection, payload, onPayload, scope });
  latest.current = { connection, payload, onPayload, scope };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const profile = payload?.profile ?? null;
  const selectedDefaultTeamId = payload?.preferences.defaultTeamId?.trim() || "";
  const showControls = section === "all" || section === "profile" || section === "controls";
  const showCatalog = section === "all" || section === "profile";
  const showAgents = section === "all" || section === "agents";
  const showSkills = section === "all" || section === "profile";

  function applyProfileChange(message: string, next: { profile: ProfileState; library: BootstrapPayload["profileLibrary"] }) {
    const current = latest.current;
    if (!mounted.current || !current.payload || current.connection !== connection || current.scope !== scope) return;
    current.onPayload({
      ...current.payload,
      profile: next.profile,
      profileLibrary: next.library,
    });
    onToast?.(message, "success");
  }

  async function refreshProfile(message: string) {
    if (!connection) return;
    const [profile, library] = await Promise.all([api.profileCurrent(connection), api.profileCatalog(connection)]);
    applyProfileChange(message, { profile, library });
  }

  async function runProfileControl(action: string, task: () => Promise<void>) {
    if (!connection || profileBusy) return;
    setProfileBusy(action);
    onError(null);
    try {
      await task();
    } catch (caught) {
      if (mounted.current && latest.current.connection === connection && latest.current.scope === scope)
        onError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setProfileBusy(null);
    }
  }

  function submitProfileInit() {
    void runProfileControl("init", async () => {
      const profile = await api.profileInit(connection!, {});
      applyProfileChange("Profile initialized", { profile, library: await api.profileCatalog(connection!) });
    });
  }

  function submitProfileCommit() {
    void runProfileControl("commit", async () => {
      await api.profileCommit(connection!, {
        message: profileCommitMessage.trim() || null,
      });
      setProfileCommitMessage("");
      await refreshProfile("Profile commit complete");
    });
  }

  function submitProfilePush(trainingSourceRevision?: string) {
    void runProfileControl("push", async () => {
      if (!selectedDefaultTeamId) {
        throw new Error("Select a default team before syncing a hosted profile.");
      }
      await api.profileCheck(connection!, { kind: "all" });
      const result = await api.profilePush(connection!, {
        teamId: selectedDefaultTeamId,
        ensureHosted: true,
        trainingSourceRevision,
        message: null,
      });
      await refreshProfile(result.trainingRelease
        ? `Profile synced and training release ${result.trainingRelease.harnessRelease.contentHash.slice(0, 12)} published`
        : "Profile synced to hosted profile repo");
    });
  }

  function selectProfile(entry: OpenPondProfileCatalogEntry) {
    void runProfileControl(`select:${entry.ref.profileId}`, async () => {
      applyProfileChange(`Using ${entry.name}`, await api.profileSelect(connection!, entry.ref));
    });
  }

  function addProfile(input:
    | { source: "blank"; path: string | null; profile: string }
    | { source: "local"; path: string; profile: string | null }
    | { source: "github" | "openpond_git"; repositoryId: string; profile: string | null }
  ) {
    void runProfileControl("add", async () => {
      let next;
      if (input.source === "blank" || input.source === "local") {
        const profile = input.source === "blank"
          ? await api.profileInit(connection!, { path: input.path, profile: input.profile, template: "blank-profile" })
          : await api.profileLoad(connection!, input);
        next = { profile, library: await api.profileCatalog(connection!) };
      } else {
        next = await api.profileInstall(connection!, input);
      }
      setAddProfileOpen(false);
      applyProfileChange(input.source === "blank" ? `${input.profile} created` : "Profile added", next);
    });
  }

  function updateProfile(entry: OpenPondProfileCatalogEntry) {
    void runProfileControl("update", async () => {
      applyProfileChange(`${entry.name} updated`, await api.profileUpdate(connection!, entry.ref));
    });
  }

  function removeProfile(entry: OpenPondProfileCatalogEntry) {
    void runProfileControl("remove", async () => {
      const library = await api.profileRemove(connection!, entry.ref);
      setRemoveProfileTarget(null);
      applyProfileChange("Profile removed from this device", { profile: await api.profileCurrent(connection!), library });
    });
  }

  function refreshProfiles() {
    void runProfileControl("refresh", async () => {
      await refreshProfile("Profiles refreshed");
    });
  }

  return (
    <section className="account-settings profile-settings">
      {profile?.mode === "local" ? (
        <>
          {showControls ? (
            <>
              {showCatalog && catalogPresentation === "select" ? (
                <ProfileSelector
                  actions={(
                    <ProfileControls
                      connection={connection}
                      onAdd={() => setAddProfileOpen(true)}
                      onRefresh={refreshProfiles}
                      presentation="menu"
                      profile={profile}
                      profileBusy={profileBusy}
                      profileCommitMessage={profileCommitMessage}
                      selectedDefaultTeamId={selectedDefaultTeamId}
                      syncDisabledReason={profileSyncDisabledReason(profile, selectedDefaultTeamId)}
                      setProfileCommitMessage={setProfileCommitMessage}
                      submitProfileCommit={submitProfileCommit}
                      submitProfilePush={submitProfilePush}
                    />
                  )}
                  busy={Boolean(profileBusy)}
                  library={payload?.profileLibrary ?? { lastUsed: null, profiles: [] }}
                  onSelect={selectProfile}
                />
              ) : (
                <>
                  {showCatalog ? (
                    <ProfilesCatalog
                      busy={Boolean(profileBusy)}
                      library={payload?.profileLibrary ?? { lastUsed: null, profiles: [] }}
                      onAdd={() => setAddProfileOpen(true)}
                      onRefresh={refreshProfiles}
                      onRemove={setRemoveProfileTarget}
                      onPublish={setPublicationTarget}
                      onUpdate={updateProfile}
                      onSelect={selectProfile}
                    />
                  ) : null}
                  <ProfileControls
                    connection={connection}
                    profile={profile}
                    profileBusy={profileBusy}
                    profileCommitMessage={profileCommitMessage}
                    selectedDefaultTeamId={selectedDefaultTeamId}
                    syncDisabledReason={profileSyncDisabledReason(profile, selectedDefaultTeamId)}
                    setProfileCommitMessage={setProfileCommitMessage}
                    submitProfileCommit={submitProfileCommit}
                    submitProfilePush={submitProfilePush}
                  />
                </>
              )}

              {overviewContent}
            </>
          ) : null}

          {showAgents ? (
            <ProfileAgentsSection
              connection={connection}
              profile={profile}
              selectedDefaultTeamId={selectedDefaultTeamId}
            />
          ) : null}

          {showSkills ? (
            <>
              <ProfileSkillsSection
                onSkillCommand={onSkillCommand}
                onEvaluate={(skillPath) => setEvaluationTarget({ kind: "skill", id: skillPath })}
                profile={profile}
              />
              <ProfileEvaluationsSection
                key={JSON.stringify(payload?.profileLibrary?.lastUsed ?? null)}
                connection={connection}
                focusTarget={evaluationTarget}
                selectedProfileKey={payload?.profileLibrary?.lastUsed
                  ? JSON.stringify(payload.profileLibrary.lastUsed)
                  : null}
              />
            </>
          ) : null}

        </>
      ) : section === "agents" ? (
        <div className="account-list">
          <div className="account-list-heading">
            <span>Agents</span>
            <small>Profile required</small>
          </div>
          <div className="empty-account-list">
            <strong>No local Profile loaded</strong>
            <span>Open Profile to create or load a Profile before managing agents.</span>
          </div>
        </div>
      ) : (
        <div className="account-list">
          <div className="account-list-heading">
            <span>Summary</span>
            <small>Not loaded</small>
          </div>
          <div className="empty-account-list">
            <strong>No local Profile loaded</strong>
            <span>Create an empty Profile, start with an Agent template, or add an existing repository.</span>
            <button
              className="settings-secondary"
              disabled={!connection || Boolean(profileBusy)}
              type="button"
              onClick={() => setAddProfileOpen(true)}
            >
              <Plus size={14} />
              <span>Create or add Profile</span>
            </button>
            <button
              className="settings-secondary"
              disabled={!connection || Boolean(profileBusy)}
              type="button"
              onClick={submitProfileInit}
            >
              <Plus size={14} />
              <span>{profileBusy === "init" ? "Creating" : "Create starter Profile"}</span>
            </button>
          </div>
        </div>
      )}
      {addProfileOpen ? (
        <AddProfileDialog
          busy={Boolean(profileBusy)}
          onClose={() => setAddProfileOpen(false)}
          onSubmit={addProfile}
        />
      ) : null}
      {removeProfileTarget ? (
        <RemoveProfileDialog
          busy={Boolean(profileBusy)}
          entry={removeProfileTarget}
          onClose={() => setRemoveProfileTarget(null)}
          onConfirm={() => removeProfile(removeProfileTarget)}
        />
      ) : null}
      {publicationTarget && connection ? (
        <ProfilePublicationDialog
          connection={connection}
          entry={publicationTarget}
          onClose={() => setPublicationTarget(null)}
          onPublished={(message) => onToast?.(message, "success")}
        />
      ) : null}
    </section>
  );
}

function ProfilesCatalog({
  busy,
  library,
  onAdd,
  onRefresh,
  onRemove,
  onPublish,
  onSelect,
  onUpdate,
}: {
  busy: boolean;
  library: BootstrapPayload["profileLibrary"];
  onAdd: () => void;
  onRefresh: () => void;
  onRemove: (entry: OpenPondProfileCatalogEntry) => void;
  onPublish: (entry: OpenPondProfileCatalogEntry) => void;
  onSelect: (entry: OpenPondProfileCatalogEntry) => void;
  onUpdate: (entry: OpenPondProfileCatalogEntry) => void;
}) {
  return (
    <div className="account-list profile-catalog-list">
      <div className="account-list-heading profile-agent-list-heading">
        <span>Profiles</span>
        <div className="profile-skill-heading-actions">
          <small>{library.profiles.length} installed</small>
          <button className="settings-secondary" disabled={busy} type="button" onClick={onRefresh}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
          <button className="settings-secondary" disabled={busy} type="button" onClick={onAdd}>
            <Plus size={14} />
            <span>Add</span>
          </button>
        </div>
      </div>
      {library.profiles.map((entry) => {
        const active = openPondProfileRefsEqual(entry.ref, library.lastUsed);
        return (
          <div
            className={`product-row profile-catalog-row ${active ? "selected" : ""}`}
            key={`${entry.ref.source}:${entry.ref.repositoryId}:${entry.ref.profileId}`}
            role="button"
            tabIndex={busy ? -1 : 0}
            aria-disabled={busy}
            onClick={() => { if (!busy) onSelect(entry); }}
            onKeyDown={(event) => {
              if (busy || (event.key !== "Enter" && event.key !== " ")) return;
              event.preventDefault();
              onSelect(entry);
            }}
          >
            <div className="profile-agent-identity">
              <FolderGit2 size={18} />
              <div>
                <strong>{entry.name}</strong>
                <span title={entry.repoPath}>{entry.repoPath}</span>
              </div>
            </div>
            <ProfileStatusText status={{
              state: entry.state.error ? "warning" : "ready",
              label: entry.state.error ? "error" : active ? "current" : "ready",
            }} />
            <span className="profile-catalog-source">{entry.ref.source.replace("_", " ")}</span>
            <span className="profile-catalog-summary">{entry.state.summary.message}</span>
            <span className="profile-catalog-actions">
              {entry.ref.source !== "local" ? (
                <span
                  className="settings-secondary compact"
                  role="button"
                  tabIndex={0}
                  onClick={(event) => { event.stopPropagation(); onUpdate(entry); }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    onUpdate(entry);
                  }}
                >
                  <RefreshCw size={14} />
                  <span>Update</span>
                </span>
              ) : null}
              <span
                className="settings-secondary compact"
                role="button"
                tabIndex={0}
                onClick={(event) => { event.stopPropagation(); onPublish(entry); }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  event.stopPropagation();
                  onPublish(entry);
                }}
              >
                <UploadCloud size={14} />
                <span>Publish</span>
              </span>
              <span
              className="settings-secondary compact profile-remove-button"
              role="button"
              tabIndex={0}
              aria-label={`Remove ${entry.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onRemove(entry);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.stopPropagation();
                onRemove(entry);
              }}
            >
              <Trash2 size={14} />
              <span>Remove</span>
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function AddProfileDialog({
  busy,
  onClose,
  onSubmit,
}: {
  busy: boolean;
  onClose: () => void;
  onSubmit: (input:
    | { source: "blank"; path: string | null; profile: string }
    | { source: "local"; path: string; profile: string | null }
    | { source: "github" | "openpond_git"; repositoryId: string; profile: string | null }
  ) => void;
}) {
  const [source, setSource] = useState<"blank" | "local" | "github" | "openpond_git">("blank");
  const [repoPath, setRepoPath] = useState("");
  const [repositoryId, setRepositoryId] = useState("");
  const [profileName, setProfileName] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (source === "blank") {
      const profile = profileName.trim();
      if (!profile) return;
      onSubmit({ source, path: repoPath.trim() || null, profile });
      return;
    }
    if (source === "local") {
      const localPath = repoPath.trim();
      if (!localPath) return;
      onSubmit({ source, path: localPath, profile: profileName.trim() || null });
      return;
    }
    const repository = repositoryId.trim();
    if (!repository) return;
    onSubmit({ source, repositoryId: repository, profile: profileName.trim() || null });
  }
  return (
    <div className="git-dialog-backdrop" role="presentation" onMouseDown={onClose}>
      <form className="git-dialog" role="dialog" aria-modal="true" aria-labelledby="add-profile-title" onMouseDown={(event) => event.stopPropagation()} onSubmit={submit}>
        <button className="git-dialog-close" disabled={busy} type="button" aria-label="Close" onClick={onClose}><X size={14} /></button>
        <div className="git-dialog-icon"><FolderGit2 size={18} /></div>
        <h2 id="add-profile-title">Add Profile</h2>
        <p>Create a blank Profile, add a local repository, or install a shareable Profile from Git.</p>
        <div className="profile-add-source-options">
          <label><input type="radio" checked={source === "blank"} onChange={() => setSource("blank")} />New blank</label>
          <label><input type="radio" checked={source === "local"} onChange={() => setSource("local")} />Local</label>
          <label><input type="radio" checked={source === "github"} onChange={() => setSource("github")} />GitHub</label>
          <label><input type="radio" checked={source === "openpond_git"} onChange={() => setSource("openpond_git")} />OpenPond Git</label>
        </div>
        {source === "blank" ? (
          <label className="git-dialog-field">
            <span>Repository path (optional)</span>
            <input disabled={busy} value={repoPath} placeholder="Uses the default local Profile repository" onChange={(event) => setRepoPath(event.currentTarget.value)} />
          </label>
        ) : source === "local" ? (
          <label className="git-dialog-field">
            <span>Repository path</span>
            <input autoFocus disabled={busy} value={repoPath} placeholder="/path/to/profile-repo" onChange={(event) => setRepoPath(event.currentTarget.value)} />
          </label>
        ) : (
          <label className="git-dialog-field">
            <span>{source === "github" ? "GitHub" : "OpenPond Git"} repository</span>
            <input autoFocus disabled={busy} value={repositoryId} placeholder="owner/repository" onChange={(event) => setRepositoryId(event.currentTarget.value)} />
          </label>
        )}
        <label className="git-dialog-field">
          <span>{source === "blank" ? "Profile name" : "Profile name (optional)"}</span>
          <input
            autoFocus={source === "blank"}
            disabled={busy}
            value={profileName}
            placeholder={source === "blank" ? "research" : "Uses repository default"}
            onChange={(event) => setProfileName(event.currentTarget.value)}
          />
        </label>
        <div className="git-dialog-footer">
          <button className="git-dialog-secondary" disabled={busy} type="button" onClick={onClose}>Cancel</button>
          <button
            className="git-dialog-primary"
            disabled={busy || !(
              source === "blank"
                ? profileName
                : source === "local"
                  ? repoPath
                  : repositoryId
            ).trim()}
            type="submit"
          >
            {source === "blank" ? "Create Profile" : "Add Profile"}
          </button>
        </div>
      </form>
    </div>
  );
}

function RemoveProfileDialog({
  busy,
  entry,
  onClose,
  onConfirm,
}: {
  busy: boolean;
  entry: OpenPondProfileCatalogEntry;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="git-dialog-backdrop" role="presentation" onMouseDown={onClose}>
      <div className="git-dialog" role="dialog" aria-modal="true" aria-labelledby="remove-profile-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="git-dialog-close" disabled={busy} type="button" aria-label="Close" onClick={onClose}><X size={14} /></button>
        <div className="git-dialog-icon"><Trash2 size={18} /></div>
        <h2 id="remove-profile-title">Remove {entry.name}?</h2>
        <p>This removes the Profile from OpenPond on this device. It does not delete the repository or any source files.</p>
        <div className="profile-dialog-summary"><strong>{entry.name}</strong><span>{entry.repoPath}</span></div>
        <div className="git-dialog-footer">
          <button className="git-dialog-secondary" disabled={busy} type="button" onClick={onClose}>Cancel</button>
          <button className="git-dialog-primary danger" disabled={busy} type="button" onClick={onConfirm}>Remove</button>
        </div>
      </div>
    </div>
  );
}

type ProfileControlsProps = {
  connection: ClientConnection | null;
  onAdd?: () => void;
  onRefresh?: () => void;
  presentation?: "toolbar" | "menu";
  profile: ProfileState | null;
  profileBusy: string | null;
  profileCommitMessage: string;
  selectedDefaultTeamId: string;
  syncDisabledReason: string | null;
  setProfileCommitMessage: (value: string) => void;
  submitProfileCommit: () => void;
  submitProfilePush: (trainingSourceRevision?: string) => void;
};

function ProfileControls({
  connection,
  onAdd,
  onRefresh,
  presentation = "toolbar",
  profile,
  profileBusy,
  profileCommitMessage,
  selectedDefaultTeamId,
  syncDisabledReason,
  setProfileCommitMessage,
  submitProfileCommit,
  submitProfilePush,
}: ProfileControlsProps) {
  const [repoDialogOpen, setRepoDialogOpen] = useState(false);
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const disabled = !connection || Boolean(profileBusy);

  return (
    <>
      {presentation === "menu" && onAdd && onRefresh ? (
        <ProfileSettingsMenu
          addDisabled={Boolean(profileBusy)}
          commitDisabled={disabled}
          commitLabel={profileBusy === "commit" ? "Committing" : "Commit"}
          refreshDisabled={disabled}
          repoDisabled={Boolean(profileBusy) || !profile}
          syncDisabled={disabled || !profile}
          syncLabel={profileBusy === "push" ? "Syncing" : "Sync"}
          syncStatus={profile ? profileHostedValue(profile, selectedDefaultTeamId) : null}
          onAdd={onAdd}
          onCommit={() => setCommitDialogOpen(true)}
          onRefresh={onRefresh}
          onRepo={() => setRepoDialogOpen(true)}
          onSync={() => setSyncDialogOpen(true)}
        />
      ) : (
        <div className="profile-control-panel">
          <div className="profile-control-toolbar">
            <div className="profile-control-actions">
              <button
                className="settings-secondary"
                disabled={disabled}
                type="button"
                onClick={() => setCommitDialogOpen(true)}
              >
                <GitCommit size={14} />
                <span>{profileBusy === "commit" ? "Committing" : "Commit"}</span>
              </button>
              <button
                className="settings-secondary"
                disabled={disabled || !profile}
                type="button"
                onClick={() => setSyncDialogOpen(true)}
              >
                <UploadCloud size={14} />
                <span>{profileBusy === "push" ? "Syncing" : "Sync"}</span>
              </button>
              <button
                className="settings-secondary"
                disabled={Boolean(profileBusy) || !profile}
                type="button"
                onClick={() => setRepoDialogOpen(true)}
              >
                <FolderGit2 size={14} />
                <span>Repo</span>
              </button>
              {profile ? (
                <span
                  className="profile-hosted-status"
                  title={`Profile sync status: ${profileHostedValue(profile, selectedDefaultTeamId)}`}
                >
                  <CloudUpload size={14} />
                  <span>Profile sync</span>
                  <strong>{profileHostedValue(profile, selectedDefaultTeamId)}</strong>
                </span>
              ) : null}
            </div>
            {profile ? (
              <span
                className={`profile-local-status ${profile.summary.state}`}
                title={profile.summary.message}
              >
                {profile.summary.message}
              </span>
            ) : null}
          </div>
        </div>
      )}
      {repoDialogOpen && profile ? (
        <ProfileRepoDialog
          profile={profile}
          profileBusy={profileBusy}
          onClose={() => setRepoDialogOpen(false)}
        />
      ) : null}
      {commitDialogOpen ? (
        <ProfileCommitDialog
          disabled={disabled}
          profileBusy={profileBusy}
          profileCommitMessage={profileCommitMessage}
          setProfileCommitMessage={setProfileCommitMessage}
          submitProfileCommit={submitProfileCommit}
          onClose={() => setCommitDialogOpen(false)}
        />
      ) : null}
      {syncDialogOpen && profile ? (
        <ProfileSyncDialog
          disabled={disabled}
          profile={profile}
          profileBusy={profileBusy}
          selectedDefaultTeamId={selectedDefaultTeamId}
          syncDisabledReason={syncDisabledReason}
          submitProfilePush={submitProfilePush}
          onClose={() => setSyncDialogOpen(false)}
        />
      ) : null}
    </>
  );
}

function ProfileCommitDialog({
  disabled,
  profileBusy,
  profileCommitMessage,
  setProfileCommitMessage,
  submitProfileCommit,
  onClose,
}: {
  disabled: boolean;
  profileBusy: string | null;
  profileCommitMessage: string;
  setProfileCommitMessage: (value: string) => void;
  submitProfileCommit: () => void;
  onClose: () => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    submitProfileCommit();
    onClose();
  }

  return (
    <div className="git-dialog-backdrop" role="presentation" onMouseDown={onClose}>
      <form
        className="git-dialog profile-commit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-commit-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <button className="git-dialog-close" disabled={Boolean(profileBusy)} type="button" title="Close" aria-label="Close" onClick={onClose}>
          <X size={14} />
        </button>
        <div className="git-dialog-icon">
          <GitCommit size={18} />
        </div>
        <h2 id="profile-commit-dialog-title">Commit profile</h2>
        <label className="git-dialog-field">
          <span>Commit message</span>
          <input
            autoFocus
            value={profileCommitMessage}
            disabled={Boolean(profileBusy)}
            placeholder="Update OpenPond profile"
            onChange={(event) => setProfileCommitMessage(event.target.value)}
          />
        </label>
        <div className="git-dialog-footer">
          <button className="git-dialog-secondary" disabled={Boolean(profileBusy)} type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="git-dialog-primary" disabled={disabled} type="submit">
            <GitCommit size={14} />
            <span>{profileBusy === "commit" ? "Committing" : "Commit"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

function ProfileSyncDialog({
  disabled,
  profile,
  profileBusy,
  selectedDefaultTeamId,
  syncDisabledReason,
  submitProfilePush,
  onClose,
}: {
  disabled: boolean;
  profile: ProfileState;
  profileBusy: string | null;
  selectedDefaultTeamId: string;
  syncDisabledReason: string | null;
  submitProfilePush: (trainingSourceRevision?: string) => void;
  onClose: () => void;
}) {
  const [publishTraining, setPublishTraining] = useState(false);
  const differences = profileSyncDifferences(profile, selectedDefaultTeamId);
  const outOfSyncCount = differences.reduce((count, difference) => count + difference.count, 0);
  const canSync = !disabled && !syncDisabledReason;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSync) return;
    submitProfilePush(publishTraining ? profile.git?.head ?? undefined : undefined);
    onClose();
  }

  return (
    <div className="git-dialog-backdrop" role="presentation" onMouseDown={onClose}>
      <form
        className="git-dialog profile-sync-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-sync-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <button className="git-dialog-close" disabled={Boolean(profileBusy)} type="button" title="Close" aria-label="Close" onClick={onClose}>
          <X size={14} />
        </button>
        <div className="git-dialog-icon">
          <UploadCloud size={18} />
        </div>
        <h2 id="profile-sync-dialog-title">Sync profile</h2>
        <p className="profile-sync-explainer">
          Sync publishes this committed Profile source for your team, so its Agents can be shared in team chat and attached to hosted sandboxes.
        </p>
        <div className="profile-dialog-summary">
          <strong>{outOfSyncCount} {outOfSyncCount === 1 ? "item" : "items"} out of sync</strong>
          <span>
            Local {shortSha(profile.summary.localHead ?? profile.git?.head)} - Last pushed{" "}
            {shortSha(profile.hosted?.lastPushedLocalHead)}
          </span>
        </div>
        {differences.length ? (
          <div className="profile-dialog-diff-list" aria-label="Profile sync differences">
            {differences.map((difference) => (
              <div className={`profile-dialog-diff-row ${difference.tone ?? ""}`} key={difference.label}>
                <strong>{difference.label}</strong>
                <span>{difference.detail}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="profile-dialog-diff-list" aria-label="Profile sync differences">
            <div className="profile-dialog-diff-row">
              <strong>Aligned</strong>
              <span>Current local profile source has already been pushed.</span>
            </div>
          </div>
        )}
        <label className="profile-sync-training">
          <input type="checkbox" checked={publishTraining} disabled={!canSync}
            onChange={event => setPublishTraining(event.target.checked)} />
          Publish this commit as a training Harness release
        </label>
        {syncDisabledReason ? <div className="profile-dialog-warning">{syncDisabledReason}</div> : null}
        <div className="git-dialog-footer">
          <button className="git-dialog-secondary" disabled={Boolean(profileBusy)} type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="git-dialog-primary" disabled={!canSync} type="submit">
            <UploadCloud size={14} />
            <span>{profileBusy === "push" ? "Syncing" : "Confirm sync"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

function ProfileRepoDialog({
  profile,
  profileBusy,
  onClose,
}: {
  profile: ProfileState;
  profileBusy: string | null;
  onClose: () => void;
}) {
  return (
    <div className="git-dialog-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        className="git-dialog profile-path-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-path-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="git-dialog-close" disabled={Boolean(profileBusy)} type="button" title="Close" aria-label="Close" onClick={onClose}>
          <X size={14} />
        </button>
        <div className="git-dialog-icon">
          <FolderGit2 size={18} />
        </div>
        <h2 id="profile-path-dialog-title">Profile repo</h2>
        <label className="git-dialog-field">
          <span>Profile repo path</span>
          <input
            aria-label="Profile repo path"
            readOnly
            value={profile.repoPath ?? ""}
          />
        </label>
        <div className="profile-dialog-summary">
          <strong>{profile.git?.isRepo ? "Git-backed" : "Git setup required"}</strong>
          <span>
            {profile.git?.branch ?? "No branch"}, {shortSha(profile.git?.head)}
          </span>
        </div>
        <div className="git-dialog-footer">
          <button className="git-dialog-secondary" disabled={Boolean(profileBusy)} type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function ProfileSkillsSection({
  onSkillCommand,
  onEvaluate,
  profile,
}: {
  onSkillCommand?: (command: string) => void;
  onEvaluate?: (skillPath: string) => void;
  profile: ProfileState;
}) {
  const skills = profile.skills.slice().sort((left, right) => left.name.localeCompare(right.name));
  const commandDisabled = !onSkillCommand;

  function runCommand(command: string) {
    onSkillCommand?.(command);
  }

  return (
    <div className="account-list profile-skill-list">
      <div className="account-list-heading profile-agent-list-heading">
        <span>Skills</span>
        <div className="profile-skill-heading-actions">
          <small>{profile.skillCatalog.skillCount} tracked</small>
        </div>
      </div>
      {skills.length ? (
        <div className="profile-table-frame">
          <table className="profile-data-table profile-skill-table" aria-label="Profile skills table">
            <colgroup>
              <col className="profile-skill-name-column" />
              <col className="profile-skill-trigger-column" />
              <col className="profile-skill-status-column" />
              <col className="profile-skill-source-column" />
              <col className="profile-skill-actions-column" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Skill</th>
                <th scope="col">Trigger</th>
                <th scope="col">Status</th>
                <th scope="col">Source</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {skills.map((skill) => (
                <ProfileSkillRow
                  commandDisabled={commandDisabled}
                  key={skill.name}
                  onSkillCommand={runCommand}
                  onEvaluate={onEvaluate}
                  skill={skill}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-account-list">
          <strong>No profile skills found</strong>
          <span>Use /skill create to add reusable profile instructions.</span>
        </div>
      )}
    </div>
  );
}

function ProfileSkillRow({
  commandDisabled,
  onSkillCommand,
  onEvaluate,
  skill,
}: {
  commandDisabled: boolean;
  onSkillCommand: (command: string) => void;
  onEvaluate?: (skillPath: string) => void;
  skill: ProfileSkill;
}) {
  const status: ProfileStatusCell =
    skill.validationStatus === "valid"
      ? { state: "ready", label: "valid" }
      : { state: "warning", label: skill.validationStatus };
  return (
    <tr className="profile-skill-row">
      <td>
        <div className="profile-agent-identity">
          <FileText size={18} />
          <div>
            <strong>{skill.name}</strong>
            <span title={skill.path}>{skill.path}</span>
          </div>
        </div>
      </td>
      <td className="profile-skill-description" title={skill.description}>
        {skill.description || "No description"}
      </td>
      <td><ProfileStatusText status={status} /></td>
      <td>
        <div className="profile-agent-action">
          <span className="profile-skill-source" title={skill.sourcePath}>
            {skill.sourcePath}
          </span>
        </div>
      </td>
      <td>
        <div className="profile-skill-actions">
          {onEvaluate ? <button className="settings-secondary compact" type="button" onClick={() => onEvaluate(skill.path)}>Evaluate</button> : null}
          <button
            className="settings-secondary compact"
            disabled={commandDisabled || !skill.enabled}
            type="button"
            title={`Use ${skill.name}`}
            onClick={() => onSkillCommand(`$${skill.name} `)}
          >
            <span>Use</span>
          </button>
          <button
            className="settings-secondary compact"
            disabled={commandDisabled}
            type="button"
            title={`Edit ${skill.name}`}
            onClick={() => onSkillCommand(`/skill edit ${skill.name} `)}
          >
            <span>Edit</span>
          </button>
        </div>
      </td>
    </tr>
  );
}

function ProfileStatusText({ status }: { status: ProfileStatusCell }) {
  return <span className={`profile-status-text ${status.state}`}>{status.label}</span>;
}

function shortSha(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : "None";
}

function profileHostedValue(
  profile: NonNullable<BootstrapPayload["profile"]>,
  selectedDefaultTeamId: string,
): string {
  if (profileHostedTeamMismatch(profile, selectedDefaultTeamId)) return "Sync this account";
  if (!profile.hosted?.sourceCommitSha) return "Not pushed";
  const promotion = profile.hosted.promotionStatus ?? "uploaded";
  return `${promotion} ${shortSha(profile.hosted.sourceCommitSha)}`;
}

function profileSyncDisabledReason(profile: ProfileState, selectedDefaultTeamId: string): string | null {
  if (!selectedDefaultTeamId) return "Select a default team before syncing.";
  if (!profile.git?.head) return "Commit the profile before syncing.";
  if (profile.git.dirty) return "Commit local profile changes before syncing.";
  return null;
}

function profileSyncDifferences(profile: ProfileState, selectedDefaultTeamId: string): ProfileSyncDifference[] {
  const differences: ProfileSyncDifference[] = [];
  const localHead = profile.summary.localHead ?? profile.git?.head ?? null;
  const pushedLocalHead = profile.hosted?.lastPushedLocalHead ?? null;
  const hostedUploadHead = profile.summary.hostedHead ?? profile.hosted?.sourceCommitSha ?? null;

  if (profileHostedTeamMismatch(profile, selectedDefaultTeamId)) {
    differences.push({
      label: "Account",
      detail: "Hosted profile metadata was synced under a different default team.",
      count: 1,
      tone: "warning",
    });
  }

  if (!hostedUploadHead && !pushedLocalHead) {
    differences.push({
      label: "Hosted source",
      detail: "No hosted profile commit has been recorded.",
      count: 1,
    });
  } else if (localHead && pushedLocalHead && localHead !== pushedLocalHead) {
    differences.push({
      label: "Commit",
      detail: `Local ${shortSha(localHead)} has not been pushed since ${shortSha(pushedLocalHead)}.`,
      count: 1,
    });
  }

  if (profile.git?.dirty) {
    const fileCount =
      (profile.git.fileCount ?? profile.git.files.length) ||
      (profile.diff.fileCount ?? profile.diff.files.length) ||
      1;
    differences.push({
      label: "Uncommitted files",
      detail: `${fileCount} local ${fileCount === 1 ? "file" : "files"} changed.`,
      count: fileCount,
      tone: "warning",
    });
  }

  const profileDiffCount =
    profile.diff.changedAgents.length +
    profile.diff.newAgents.length +
    profile.diff.deletedAgents.length +
    profile.diff.changedSkills.length +
    profile.diff.changedActions.length +
    profile.diff.changedExtensions.length +
    profile.diff.setupChanges.length +
    profile.diff.envRequirementChanges.length;
  if (profileDiffCount > 0) {
    differences.push({
      label: "Profile changes",
      detail: profileDiffSummary(profile),
      count: profileDiffCount,
      tone: profile.git?.dirty ? "warning" : undefined,
    });
  }

  if (profile.catalog.stale) {
    differences.push({
      label: "Catalog",
      detail: "Action catalog artifacts are stale or missing.",
      count: 1,
      tone: "warning",
    });
  }

  if (profile.setupGate.blockingCount > 0) {
    differences.push({
      label: "Setup",
      detail: `${profile.setupGate.blockingCount} blocking setup ${profile.setupGate.blockingCount === 1 ? "requirement" : "requirements"}.`,
      count: profile.setupGate.blockingCount,
      tone: "warning",
    });
  }

  return differences;
}

function profileDiffSummary(profile: ProfileState): string {
  const parts: string[] = [];
  const agentCount =
    profile.diff.changedAgents.length +
    profile.diff.newAgents.length +
    profile.diff.deletedAgents.length;
  if (agentCount) parts.push(`${agentCount} agent ${agentCount === 1 ? "change" : "changes"}`);
  if (profile.diff.changedActions.length) {
    parts.push(`${profile.diff.changedActions.length} action ${profile.diff.changedActions.length === 1 ? "change" : "changes"}`);
  }
  if (profile.diff.changedSkills.length) {
    parts.push(`${profile.diff.changedSkills.length} skill ${profile.diff.changedSkills.length === 1 ? "change" : "changes"}`);
  }
  if (profile.diff.changedExtensions.length) {
    parts.push(`${profile.diff.changedExtensions.length} extension ${profile.diff.changedExtensions.length === 1 ? "change" : "changes"}`);
  }
  if (profile.diff.setupChanges.length) {
    parts.push(`${profile.diff.setupChanges.length} setup ${profile.diff.setupChanges.length === 1 ? "change" : "changes"}`);
  }
  if (profile.diff.envRequirementChanges.length) {
    parts.push(`${profile.diff.envRequirementChanges.length} env ${profile.diff.envRequirementChanges.length === 1 ? "change" : "changes"}`);
  }
  return parts.join(", ") || "Profile source has local changes.";
}

function profileHostedTeamMismatch(profile: ProfileState, selectedDefaultTeamId: string): boolean {
  const hostedTeamId = profile.hosted?.teamId?.trim() ?? "";
  return Boolean(hostedTeamId && selectedDefaultTeamId && hostedTeamId !== selectedDefaultTeamId);
}
