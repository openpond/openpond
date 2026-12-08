import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import type { BootstrapPayload, CloudProject, LocalProject, Session, WorkspaceKind, WorkspaceState } from "@openpond/contracts";
import { api, type ClientConnection } from "../api";
import { ApiRequestError } from "../api/api-client";
import type { AppAction, ShowAppToast } from "../app/app-state";
import type { CloudSetupDialogState } from "../components/workspace/CloudSetupDialog";
import {
  isLocalSidebarProjectItem,
  projectSelectionKey,
  type SidebarProjectItem,
} from "../lib/app-models";
import {
  buildCloudEnvironmentCreateUrl,
  buildCloudProjectUrl,
} from "../lib/cloud-environment-setup";
import { canManageOpenPondOrganization, type OpenPondOrganization } from "../lib/organization-types";
import { requireProjectWorkspaceAccess } from "../lib/project-workspace";
import {
  isCloudWorkspaceKind,
  type WorkspaceLocation,
  type WorkspaceTargetValue,
} from "../lib/workspace-location";
import { confirmedLinkedCloudProject } from "../lib/cloud-link-trust";

type CloudWorkspaceSetupControls = {
  changeWorkspaceTarget: (target: WorkspaceTargetValue) => Promise<void>;
  moveProjectToCloud: (item: SidebarProjectItem) => void;
  openCloudSetupForLocalProject: (project: LocalProject, branchOverride?: string | null) => void;
  startCloudSetupUpload: () => Promise<void>;
};

export function useCloudWorkspaceSetup({
  account,
  accountPending,
  accountSignedOut,
  activeWorkspaceKind,
  activeWorkspaceLocation,
  appDispatch,
  applyBootstrapPayload,
  busy,
  cloudSetupDialog,
  cloudProjects,
  connection,
  projectOrganization,
  scopeKey,
  expandProject,
  localProjectById,
  selectedCloudProject,
  selectedProject,
  selectedSession,
  selectedSessionProjectId,
  setCloudSetupDialog,
  setDiffPanelOpen,
  setError,
  setSessions,
  setWorkspaceBusy,
  showToast,
  visibleWorkspaceState,
  workspaceBusy,
}: {
  account: BootstrapPayload["account"] | null;
  accountPending: boolean;
  accountSignedOut: boolean;
  activeWorkspaceKind: WorkspaceKind | null;
  activeWorkspaceLocation: WorkspaceLocation;
  appDispatch: Dispatch<AppAction>;
  applyBootstrapPayload: (payload: BootstrapPayload) => void;
  busy: boolean;
  cloudSetupDialog: CloudSetupDialogState | null;
  cloudProjects: CloudProject[];
  connection: ClientConnection | null;
  projectOrganization: OpenPondOrganization | null;
  scopeKey: string;
  expandProject: (projectId: string) => void;
  localProjectById: Map<string, LocalProject>;
  selectedCloudProject: CloudProject | null;
  selectedProject: LocalProject | null;
  selectedSession: Session | null;
  selectedSessionProjectId: string | null;
  setCloudSetupDialog: Dispatch<SetStateAction<CloudSetupDialogState | null>>;
  setDiffPanelOpen: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setSessions: Dispatch<SetStateAction<Session[]>>;
  setWorkspaceBusy: Dispatch<SetStateAction<boolean>>;
  showToast: ShowAppToast;
  visibleWorkspaceState: WorkspaceState | null;
  workspaceBusy: boolean;
}): CloudWorkspaceSetupControls {
  const accountBaseUrl = account?.baseUrl ?? account?.activeProfile?.baseUrl ?? null;
  const ownerKey = JSON.stringify([scopeKey, projectOrganization?.teamId]);
  const currentOwner = useRef(ownerKey);
  currentOwner.current = ownerKey;
  const loadCloudSourcePreview = useCallback(
    async (project: LocalProject, branch: string, teamId: string) => {
      if (!connection) return;
      try {
        const response = await api.previewLocalProjectCloudSource(connection, project.id, { branch, teamId });
        setCloudSetupDialog((current) => {
          if (
            currentOwner.current !== ownerKey || current?.ownerKey !== ownerKey ||
            !current ||
            current.status !== "confirm" ||
            current.localProjectId !== project.id ||
            current.branch !== branch
          ) {
            return current;
          }
          const preview = response.preview;
          return {
            ...current,
            branch: preview.branch,
            cloudProjectId: preview.targetProjectId,
            preview,
            previewLoading: false,
            previewError: null,
          };
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setCloudSetupDialog((current) => {
          if (
            currentOwner.current !== ownerKey || current?.ownerKey !== ownerKey ||
            !current ||
            current.status !== "confirm" ||
            current.localProjectId !== project.id ||
            current.branch !== branch
          ) {
            return current;
          }
          return {
            ...current,
            preview: null,
            previewLoading: false,
            previewError: message,
          };
        });
      }
    },
    [connection, ownerKey, setCloudSetupDialog],
  );
  const startCloudSetupUpload = useCallback(
    async () => {
      const dialog = cloudSetupDialog;
      if (!dialog || dialog.status === "uploading") return;
      if (dialog.projectKind === "local" && (
        dialog.ownerKey !== ownerKey || !dialog.teamId || dialog.teamId !== projectOrganization?.teamId
      )) {
        setCloudSetupDialog(null);
        showToast("The workspace changed. Reopen the upload review for the current workspace.", "info");
        return;
      }
      if (dialog.projectKind === "cloud") {
        setCloudSetupDialog((current) =>
          current
            ? {
                ...current,
                status: "ready",
                error: null,
              }
            : current,
        );
        return;
      }
      if (!connection) {
        setCloudSetupDialog((current) =>
          current
            ? { ...current, status: "error", error: "OpenPond App server is not connected." }
            : current,
        );
        return;
      }
      const projectId = dialog.localProjectId ?? "";
      const project = localProjectById.get(projectId);
      if (!dialog.preview) return;
      if (!project) {
        setCloudSetupDialog((current) =>
          current
            ? { ...current, status: "error", error: "Project is no longer available." }
            : current,
        );
        return;
      }
      setWorkspaceBusy(true);
      const confirmedCloudProject = confirmedLinkedCloudProject(project, cloudProjects);
      setCloudSetupDialog((current) =>
        current
          ? {
              ...current,
              status: "uploading",
              error: null,
              previewLoading: false,
            }
          : current,
      );
      try {
        const organization = await requireProjectWorkspaceAccess(connection, dialog.teamId!);
        if (currentOwner.current !== ownerKey) return;
        if (project.linkedSandboxProject?.teamId === organization.teamId &&
          (!confirmedCloudProject || (dialog.preview && dialog.preview.targetProjectId !== confirmedCloudProject.id))) {
          throw new Error("The linked cloud project could not be verified. Reopen the upload review.");
        }
        const branch = dialog.branch || project.linkedSandboxProject?.defaultBranch || "main";
        const projectKey = projectSelectionKey("local", project.id);
        const syncSession = await api.createSession(connection, {
          provider: "openpond",
          appId: null,
          appName: null,
          workspaceKind: "local_project",
          workspaceId: project.id,
          workspaceName: project.name,
          localProjectId: project.id,
          cloudProjectId: confirmedCloudProject?.teamId === organization.teamId ? confirmedCloudProject.id : null,
          cloudTeamId: confirmedCloudProject?.teamId === organization.teamId ? organization.teamId : null,
          cwd: project.workspacePath,
          title: `Sync ${project.name} to Cloud`,
        });
        if (currentOwner.current !== ownerKey) return;
        setSessions((current) => [syncSession, ...current]);
        appDispatch({ type: "selectSession", sessionId: syncSession.id, projectId: projectKey });
        expandProject(projectKey);
        const upload = await api.uploadLocalProjectCloudSource(connection, project.id, {
          teamId: organization.teamId,
          projectName: dialog.preview.targetProjectName,
          branch,
          expectedTargetProjectId: dialog.preview.targetProjectId,
          expectedReviewHash: dialog.preview.reviewHash,
          chatSessionId: syncSession.id,
          displayPrompt: `/sync-cloud ${project.name}`,
        });
        if (currentOwner.current !== ownerKey) return;
        applyBootstrapPayload(upload.bootstrap);
        expandProject(projectKey);
        expandProject(projectSelectionKey("cloud", upload.project.id));
        const setupUrl = buildCloudEnvironmentCreateUrl({
          accountBaseUrl,
          teamId: upload.project.teamId,
          projectId: upload.project.id,
          projectName: upload.project.name,
          baseBranch: upload.upload.branch,
          localProjectId: project.id,
          source: "openpond-app",
        });
        const projectUrl = buildCloudProjectUrl({
          accountBaseUrl,
          organizationSlug: upload.project.organizationSlug,
          projectSlug: upload.project.slug,
        });
        setCloudSetupDialog({
          status: "ready",
          localProjectId: project.id,
          cloudProjectId: upload.project.id,
          teamId: upload.project.teamId,
          workspaceLabel: dialog.workspaceLabel,
          ownerKey,
          projectName: upload.project.name,
          projectKind: "local",
          projectUrl,
          setupUrl,
          branch: upload.upload.branch,
          preview: dialog.preview ?? null,
          previewLoading: false,
          previewError: null,
          upload: {
            branch: upload.upload.branch,
            headCommit: upload.upload.headCommit,
            fileCount: upload.upload.fileCount,
            byteCount: upload.upload.byteCount,
            skippedCount: upload.upload.skippedCount,
            initializedEmptyProject: upload.upload.initializedEmptyProject,
          },
          error: null,
        });
        showToast("Source uploaded to OpenPond Git. Cloud setup link is ready.", "success");
      } catch (targetError) {
        if (currentOwner.current !== ownerKey) return;
        const message = targetError instanceof Error ? targetError.message : String(targetError);
        const payload = connection ? await api.bootstrap(connection).catch(() => null) : null;
        if (currentOwner.current !== ownerKey) return;
        if (payload) applyBootstrapPayload(payload);
        if (targetError instanceof ApiRequestError && targetError.code === "cloud_source_review_changed") {
          const branch = dialog.preview.branch;
          setCloudSetupDialog(current => current?.ownerKey === ownerKey && current.localProjectId === project.id
            ? { ...current, status: "confirm", branch, preview: null, previewLoading: true, previewError: null, error: null }
            : current);
          showToast(message, "info");
          void loadCloudSourcePreview(project, branch, dialog.teamId!);
          return;
        }
        setError(message);
        setCloudSetupDialog((current) =>
          current
            ? {
                ...current,
                status: "error",
                error: message,
              }
            : current,
        );
      } finally {
        if (currentOwner.current !== ownerKey) {
          setCloudSetupDialog(current => current?.ownerKey === ownerKey ? null : current);
        }
        setWorkspaceBusy(false);
      }
    },
    [
      accountBaseUrl,
      appDispatch,
      applyBootstrapPayload,
      cloudSetupDialog,
      cloudProjects,
      connection,
      ownerKey,
      projectOrganization?.teamId,
      expandProject,
      loadCloudSourcePreview,
      localProjectById,
      setCloudSetupDialog,
      setError,
      setSessions,
      setWorkspaceBusy,
      showToast,
    ],
  );

  const openCloudSetupForLocalProject = useCallback(
    (project: LocalProject, branchOverride?: string | null) => {
      if (!connection) {
        showToast("OpenPond App server is not connected.", "error");
        return;
      }
      if (accountPending) {
        showToast("Checking OpenPond account. Try again in a moment.", "info");
        return;
      }
      if (accountSignedOut) {
        showToast("Add an OpenPond account before using Cloud.", "error");
        return;
      }

      if (!projectOrganization || !canManageOpenPondOrganization(projectOrganization)) {
        showToast("Select a workspace where you have permission to upload projects.", "error");
        return;
      }
      const linkedBranch = project.linkedSandboxProject?.teamId === projectOrganization.teamId
        ? project.linkedSandboxProject.defaultBranch : null;
      const branch = branchOverride || linkedBranch || "main";
      setCloudSetupDialog({
        status: "confirm",
        localProjectId: project.id,
        projectName: project.name,
        projectKind: "local",
        teamId: projectOrganization.teamId,
        workspaceLabel: projectOrganization.displayName,
        ownerKey,
        projectUrl: null,
        setupUrl: null,
        branch,
        preview: null,
        previewLoading: true,
        previewError: null,
        upload: null,
        error: null,
      });
      void loadCloudSourcePreview(project, branch, projectOrganization.teamId);
    },
    [accountPending, accountSignedOut, connection, loadCloudSourcePreview, ownerKey, projectOrganization, setCloudSetupDialog, showToast],
  );

  const changeWorkspaceTarget = useCallback(
    async (target: WorkspaceTargetValue) => {
      if (target === activeWorkspaceLocation || workspaceBusy || busy) return;
      setError(null);

      if (target === "upload_cloud") {
        if (!selectedProject) {
          showToast("Select a local Project before uploading source.", "error");
          return;
        }
        openCloudSetupForLocalProject(selectedProject, visibleWorkspaceState?.currentBranch ?? null);
        return;
      }

      if (target === "local") {
        const localProjectId =
          selectedSession?.localProjectId ??
          selectedProject?.id ??
          selectedSessionProjectId ??
          null;
        const localProject = localProjectId ? (localProjectById.get(localProjectId) ?? null) : null;
        if (!localProject) {
          showToast("No linked local workspace for this Cloud chat.", "error");
          return;
        }
        if (
          isCloudWorkspaceKind(activeWorkspaceKind) &&
          !window.confirm("Switch to Local? Cloud changes will stay in the hosted workspace until you preserve or export them.")
        ) {
          return;
        }
        const projectKey = projectSelectionKey("local", localProject.id);
        appDispatch({ type: "selectProject", projectId: projectKey });
        expandProject(projectKey);
        setDiffPanelOpen(false);
        showToast(`Switched to Local: ${localProject.name}`, "info");
        return;
      }

      if (!connection) {
        showToast("OpenPond App server is not connected.", "error");
        return;
      }
      if (accountPending) {
        showToast("Checking OpenPond account. Try again in a moment.", "info");
        return;
      }
      if (accountSignedOut) {
        showToast("Add an OpenPond account before using Cloud.", "error");
        return;
      }

      if (selectedCloudProject) {
        setCloudSetupDialog({
          status: "ready",
          cloudProjectId: selectedCloudProject.id,
          teamId: selectedCloudProject.teamId,
          workspaceLabel: selectedCloudProject.organizationName ?? undefined,
          projectName: selectedCloudProject.name,
          projectKind: "cloud",
          projectUrl: buildCloudProjectUrl({
            accountBaseUrl,
            organizationSlug: selectedCloudProject.organizationSlug,
            projectSlug: selectedCloudProject.slug,
          }),
          setupUrl: buildCloudEnvironmentCreateUrl({
            accountBaseUrl,
            teamId: selectedCloudProject.teamId,
            projectId: selectedCloudProject.id,
            projectName: selectedCloudProject.name,
            baseBranch: selectedCloudProject.defaultBranch,
            source: "openpond-app",
          }),
          branch: selectedCloudProject.defaultBranch ?? "main",
          preview: null,
          previewLoading: false,
          previewError: null,
          upload: null,
          error: null,
        });
        return;
      }

      const project = selectedProject;
      if (!project) {
        showToast("Select a Project before Cloud coding.", "error");
        return;
      }
      openCloudSetupForLocalProject(project, visibleWorkspaceState?.currentBranch ?? null);
    },
    [
      accountBaseUrl,
      accountPending,
      accountSignedOut,
      activeWorkspaceKind,
      activeWorkspaceLocation,
      appDispatch,
      busy,
      connection,
      cloudProjects,
      expandProject,
      localProjectById,
      openCloudSetupForLocalProject,
      selectedCloudProject,
      selectedProject,
      selectedSession,
      selectedSessionProjectId,
      setCloudSetupDialog,
      setDiffPanelOpen,
      setError,
      showToast,
      visibleWorkspaceState?.currentBranch,
      workspaceBusy,
    ],
  );

  const moveProjectToCloud = useCallback(
    (item: SidebarProjectItem) => {
      if (!isLocalSidebarProjectItem(item)) return;
      openCloudSetupForLocalProject(item.project);
    },
    [openCloudSetupForLocalProject],
  );

  return {
    changeWorkspaceTarget,
    moveProjectToCloud,
    openCloudSetupForLocalProject,
    startCloudSetupUpload,
  };
}
