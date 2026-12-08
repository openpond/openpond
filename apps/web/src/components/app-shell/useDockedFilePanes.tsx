import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type Dispatch,
  type SetStateAction,
} from "react";
import { projectFolderWorkspaceId } from "@openpond/contracts";
import { sha256 } from "@openpond/harness/common";
import type { useLabCandidateReview } from "../../hooks/useLabCandidateReview";
import type { useTrainingSidebarContext } from "../../hooks/useTrainingSidebarContext";
import type {
  resolveRightSidebarFileSource,
  RightSidebarFileSource,
} from "../../lib/right-sidebar-file-source";
import type { ComposerCreateImproveRuntime } from "../chat/ComposerCreateImproveStrip";
import { PythonFileContext, usePythonWorkspace } from "../terminal/PythonWorkspace";
import { navigateDesktopRoute } from "../labs/lab-primary-tab-state";
import type { TrainingSidebarSummary } from "../training/TrainingRunSidebarSummary";
import { useProjectFileSources } from "../workspace-diff/useProjectFileSources";
import {
  workspaceSnapshotPath,
  type WorkspaceDiffOpenFileRequest,
  type WorkspaceFileSourceSwitcher,
} from "../workspace-diff/workspace-diff-panel-model";
import { FILE_TRUNCATED_MARKER } from "../workspace-diff/workspace-diff-file-model";
import { WorkspaceDockBody } from "../workspace/dock/WorkspaceDock";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { toolForRoute } from "../workspace/dock/workspace-tools";
import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { WorkspaceTabs } from "../workspace/ui/WorkspaceTabs";
import type { ProjectFileActions } from "./WorkspaceProjects";
import { skillPackageSourceOwner } from "./skill-package-source";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { OutputsPage, WorkspaceDiffPanel } from "./MainPaneLazyViews";
import type { MainPaneProps } from "./main-pane-types";

type DiffPanelProps = ComponentProps<typeof WorkspaceDiffPanel>;

type FilePaneState = {
  pane: MainPaneProps;
  workspaceHidden?: boolean;
  accountTeamScopeKey: string;
  runtimeEvents: DiffPanelProps["runtimeEvents"];
  openDiffFileRequest: WorkspaceDiffOpenFileRequest | null;
  setOpenDiffFileRequest: Dispatch<SetStateAction<WorkspaceDiffOpenFileRequest | null>>;
  rightSidebarSourceState: ReturnType<typeof resolveRightSidebarFileSource>;
  rightSidebarSandboxId: string | null;
  rightSidebarSourceSwitcher: WorkspaceFileSourceSwitcher | null;
  setRightSidebarSourceOverride: Dispatch<SetStateAction<RightSidebarFileSource | null>>;
  showLabCandidateDiffPanel: boolean;
  labCandidateReview: ReturnType<typeof useLabCandidateReview>;
  trainingTasksetRootPath: string | null;
  trainingSidebarSummary: TrainingSidebarSummary | null;
  trainingLabel: ReturnType<typeof useTrainingSidebarContext>;
  createImproveRuntime: ComposerCreateImproveRuntime | null;
  onOpenBrowserUrl: DiffPanelProps["onOpenBrowserUrl"];
  browserTabs: DiffPanelProps["additionalTabs"];
};

export function useDockedFilePanes({
  pane,
  workspaceHidden,
  accountTeamScopeKey,
  runtimeEvents,
  openDiffFileRequest,
  setOpenDiffFileRequest,
  rightSidebarSourceState,
  rightSidebarSandboxId,
  rightSidebarSourceSwitcher,
  setRightSidebarSourceOverride,
  showLabCandidateDiffPanel,
  labCandidateReview,
  trainingTasksetRootPath,
  trainingSidebarSummary,
  trainingLabel,
  createImproveRuntime,
  onOpenBrowserUrl,
  browserTabs,
}: FilePaneState) {
  const {
    activeWorkspaceAppId,
    bootstrap,
    connection,
    diffBusy,
    fileProject,
    fileProjectAction,
    goalRuntime,
    onActivateRightChatPanel,
    onAddRightChat,
    onChangeProjectFolder,
    onCloseRightChatPanel,
    onOpenProjectResources,
    onOpenSession,
    onSetSidebarFileStatus,
    onShowBrowserPanel,
    onShowFilePreview,
    onShowFilesPanel,
    onShowRightChatPanel,
    onWorkspaceDiffPanelViewStateChange,
    projects,
    trainingProjects,
    projectsScopeKey,
    refreshWorkspaceDiff,
    rightChatPanels,
    rightPanelMode,
    selectedSessionId,
    sessionProjectIds,
    sidebarFileBookmarks,
    subagentRuntime,
    view,
    workspaceBusy,
    workspaceDiff,
    workspaceDiffPanelViewState,
    workspaceName,
    workspaceState,
  } = pane;
  const dock = useWorkspaceDock();
  const generated = dock.resume["files.section"] === "outputs";
  const editorSection = dock.resume["editor.section"] === "changes" ? "changes" : "files";
  const editorActive = !workspaceHidden && dock.isVisible("editor");
  const rightSidebarSource = rightSidebarSourceState.source;
  const rightSidebarUsesSandbox = rightSidebarSource === "sandbox";
  const workspaceStatusLoading = workspaceBusy && Boolean(activeWorkspaceAppId) && !workspaceState;
  const candidateSidebarId = labCandidateReview.selection
    ? `candidate:${labCandidateReview.selection.runId}:${labCandidateReview.selection.candidateId}`
    : null;
  const python = usePythonWorkspace();
  const traceFrame = python?.frame;
  const localPythonFiles = Boolean(
    activeWorkspaceAppId &&
    python?.appId === activeWorkspaceAppId &&
    !rightSidebarUsesSandbox &&
    !showLabCandidateDiffPanel &&
    workspaceState?.repoPath === python?.root,
  );
  const fileSourceChangeGuard = useRef<(() => boolean) | null>(null);
  const refusedRequest = useRef<number | null>(null);
  const [allowedRequest, allowRequest] = useState<WorkspaceDiffOpenFileRequest | null>(null);
  const requestNeedsOwner = Boolean(openDiffFileRequest?.projectFolderWorkspaceId || openDiffFileRequest?.workingSource);
  const fileRequest = requestNeedsOwner ? allowedRequest : openDiffFileRequest;
  const requestedProjectFolder = fileRequest?.projectFolderWorkspaceId;
  const workingSource = fileRequest?.workingSource;
  const requestedChatSource = workingSource && workingSource.workspaceId === (workingSource.kind === "sandbox" ? rightSidebarSandboxId : activeWorkspaceAppId)
    ? workingSource.kind : undefined;
  const {
    checkoutDrafts,
    checkoutLoading,
    localFileProject,
    fileProjectOwner,
    setFileSourceOverride,
    projectFolders,
    fileSource,
    activeProjectFolder,
    reviewProjectFolder,
    folderDiff,
    reviewFolderDiff,
    filesSourceSwitcher,
  } = useProjectFileSources({
    connection,
    projects,
    fileProject,
    trainingFolders: trainingProjects.catalog?.folders,
    chat: rightSidebarSourceState,
    scope: [
      accountTeamScopeKey,
      projectsScopeKey,
      bootstrap?.profile.activeProfile,
      bootstrap?.profile.repoPath,
    ],
    requestedFolder: requestedProjectFolder,
    requestedChatSource,
    candidateReview: showLabCandidateDiffPanel,
    hasSession: Boolean(selectedSessionId),
    filesVisible:
      !workspaceHidden && (editorActive && editorSection === "files" || (!generated && dock.isVisible("files"))),
    changesVisible: editorActive && editorSection === "changes",
    clearRequest: () => setOpenDiffFileRequest(null),
    selectChatSource: setRightSidebarSourceOverride,
  });
  const { projectKey: fileScopeProject, unavailableFolders } = useProjectMemberships();
  const editorRoots = activeProjectFolder && !unavailableFolders.has(activeProjectFolder.folder)
    ? projectFolders.filter(source => (fileScopeProject || source.projectKey === activeProjectFolder.projectKey) && !unavailableFolders.has(source.folder))
    : undefined;
  const remainsInProjectEditor = (source: string) => editorRoots?.some(root => root.value === source);
  const openFolder = projectFolders.find(option => option.value === openDiffFileRequest?.projectFolderWorkspaceId && !unavailableFolders.has(option.folder));
  const openOwner = openDiffFileRequest?.workingSource;
  const openTarget = openFolder?.value ?? (openOwner && openOwner.workspaceId === (openOwner.kind === "sandbox" ? rightSidebarSandboxId : activeWorkspaceAppId) ? openOwner.kind : null);
  const canRetainOpenTarget = Boolean(openTarget && remainsInProjectEditor(openTarget));
  useEffect(() => {
    if (!openDiffFileRequest || !requestNeedsOwner) {
      allowRequest(null);
      return;
    }
    if (!openTarget || allowedRequest === openDiffFileRequest || refusedRequest.current === openDiffFileRequest.id) return;
    if (openTarget !== fileSource && !canRetainOpenTarget && fileSourceChangeGuard.current?.() === false) {
      refusedRequest.current = openDiffFileRequest.id;
      return;
    }
    if (openTarget !== fileSource) setFileSourceOverride({ owner: fileProjectOwner, value: openTarget });
    allowRequest(openDiffFileRequest);
  }, [allowedRequest, canRetainOpenTarget, fileProjectOwner, fileSource, openDiffFileRequest, openTarget, requestNeedsOwner]);
  const openedTrace = useRef<typeof traceFrame>(undefined);
  useEffect(() => {
    if (!traceFrame || !localPythonFiles || openedTrace.current === traceFrame) return;
    openedTrace.current = traceFrame;
    setOpenDiffFileRequest({ id: Date.now(), path: traceFrame.path, source: true, exactPath: true, range: { line: traceFrame.line },
      workingSource: { kind: "local", workspaceId: activeWorkspaceAppId! } });
    python?.reveal();
    onShowFilePreview();
  }, [traceFrame, localPythonFiles, onShowFilePreview, fileProjectOwner]);
  const fileOwner = JSON.stringify([
    accountTeamScopeKey,
    rightSidebarSource,
    showLabCandidateDiffPanel ? candidateSidebarId : activeWorkspaceAppId,
    rightSidebarSandboxId,
  ]);
  const changesOwner = reviewProjectFolder ? JSON.stringify([fileProjectOwner, reviewProjectFolder.value]) : fileOwner;
  const [explorerTarget, setExplorerTarget] = useState<HTMLDivElement | null>(null);
  const [editorTarget, setEditorTarget] = useState<HTMLDivElement | null>(null);
  const revealEditor = () => {
    dock.setResume("editor", { section: "files" });
    dock.reveal("editor");
  };
  const revealExplorer = () => {
    dock.setResume("files", { section: "files" });
    dock.reveal("files");
  };
  const showFileTool = (
    id: "files" | "changes" | "details",
    tabRequest?: DiffPanelProps["tabRequest"],
    renderOutputs?: DiffPanelProps["renderOutputs"],
  ) => {
    const requested = id === "details" ? tabRequest : id === "files" ? null : defaultChangesRequest;
    const projectFolder =
      id === "files" ? activeProjectFolder : id === "changes" ? reviewProjectFolder : undefined;
    const projectDiff = id === "changes" ? reviewFolderDiff : folderDiff;
    const folderOwner = id === "files" && editorRoots ? editorRoots.map(root => {
      const registration = projects.find(item => item.id === root.projectKey);
      return JSON.stringify([root.value, registration?.kind === "local" ? registration.project.createdAt : null]);
    }).sort() : projectFolder?.value;
    const recoveryKey =
      projectFolder &&
      localFileProject &&
      (editorRoots && id === "files" ? JSON.stringify([fileProjectOwner, folderOwner]) : JSON.stringify([localFileProject.project.createdAt, folderOwner]));
    const usesSandbox = projectFolder
      ? false
      : id === "files" && !showLabCandidateDiffPanel
        ? !projectFolder && fileSource === "sandbox"
        : rightSidebarUsesSandbox;
    const toolOwner = projectFolder ? JSON.stringify([fileProjectOwner, folderOwner])
      : id === "files" && !showLabCandidateDiffPanel ? JSON.stringify([fileProjectOwner, fileSource,
        usesSandbox ? rightSidebarSandboxId : activeWorkspaceAppId]) : fileOwner;
    return (
      <WorkspaceDiffPanel
        key={toolOwner}
        visible={
          id === "files"
            ? editorActive && editorSection === "files" || (dock.isVisible("files") && !generated)
            : id === "changes" ? editorActive && editorSection === "changes" : dock.isVisible("details")
        }
        dockTool={id}
        dockSurfaces={
          id === "files"
            ? {
                explorer: explorerTarget,
                editor: editorTarget,
                editorVisible: editorActive && editorSection === "files",
                owner: toolOwner,
                projectRoots: editorRoots,
                returnToOrigin: (origin) => {
                  if (origin.kind === "skill") {
                    const currentOwner = origin.source === "native-skill" ? pane.nativeSkillSidebar?.path :
                      pane.extensionSkillSidebar && skillPackageSourceOwner(pane.extensionSkillSidebar);
                    if (origin.owner === currentOwner) dock.reveal("details");
                    else pane.showToast("The skill source for this file is no longer selected.", "info");
                    return;
                  }
                  if (origin.kind === "changes") {
                    if (origin.owner === changesOwner) dock.setResume("editor", { section: "changes" });
                    else pane.showToast("The Changes source for this file is no longer selected.", "info");
                    return;
                  }
                  void navigateDesktopRoute(origin).then((allowed) => {
                    const tool = toolForRoute(origin);
                    if (allowed && tool) dock.reveal(tool);
                  });
                },
                revealExplorer,
                revealEditor,
                sourceChangeGuard: fileSourceChangeGuard,
                ...(recoveryKey
                  ? {
                      checkoutDrafts,
                      recoveryKey,
                      captureCheckoutDrafts: true,
                    }
                  : {}),
              }
            : undefined
        }
        appId={
          projectFolder?.value ??
          (showLabCandidateDiffPanel
            ? candidateSidebarId
            : usesSandbox
              ? null
              : activeWorkspaceAppId)
        }
        workspaceId={
          projectFolder?.value ??
          (showLabCandidateDiffPanel
            ? candidateSidebarId
            : usesSandbox
              ? rightSidebarSandboxId
              : activeWorkspaceAppId)
        }
        workspaceKind={
          showLabCandidateDiffPanel ? "local_project" : usesSandbox ? null : "local_project"
        }
        connection={connection}
        runtimeEvents={runtimeEvents}
        diff={
          projectFolder
            ? projectDiff.isError
              ? null
              : (projectDiff.data ?? null)
            : showLabCandidateDiffPanel
              ? labCandidateReview.diff
              : usesSandbox
                ? null
                : workspaceDiff
        }
        fileRootPath={
          projectFolder
            ? null
            : showLabCandidateDiffPanel
              ? (labCandidateReview.selection?.fileRootPath ?? null)
              : usesSandbox
                ? null
                : trainingTasksetRootPath
        }
        scopedProjectFolder={Boolean(projectFolder)}
        onManageProject={
          id === "files" && fileProject && onOpenProjectResources
            ? () => onOpenProjectResources(fileProject.id)
            : undefined
        }
        filesWithPreview={id !== "files" && showLabCandidateDiffPanel}
        editorPreferences={bootstrap?.preferences.editor ?? null}
        loading={
          projectFolder
            ? projectDiff.isFetching
            : showLabCandidateDiffPanel
              ? labCandidateReview.loading
              : usesSandbox
                ? workspaceBusy
                : diffBusy || workspaceStatusLoading
        }
        openFileRequest={
          id !== "files" ||
          (requestedProjectFolder && requestedProjectFolder !== projectFolder?.value) ||
          (workingSource && !requestedProjectFolder && !requestedChatSource)
            ? null
            : fileRequest?.path.startsWith("openpond-source:/")
              ? fileRequest
              : showLabCandidateDiffPanel
                ? labCandidateReview.openFileRequest
                : fileRequest
        }
        sidebarFileBookmarks={sidebarFileBookmarks}
        sidebarFileSourceSessionId={selectedSessionId}
        onSetSidebarFileStatus={onSetSidebarFileStatus}
        readOnly={showLabCandidateDiffPanel || id === "changes"}
        sideChatTabs={
          id === "files"
            ? []
            : rightChatPanels.map((panel) => ({
                id: panel.id,
                title: panel.title,
                running: panel.running,
              }))
        }
        sourceSwitcher={
          showLabCandidateDiffPanel
            ? null
            : id === "files"
              ? filesSourceSwitcher
              : projectFolder
                ? null
                : rightSidebarSourceSwitcher
        }
        tabRequest={requested}
        additionalTabs={id !== "files" && view === "chat" ? browserTabs : undefined}
        renderOutputs={renderOutputs}
        outputsLabel={trainingLabel}
        viewState={id === "files" && !projectFolder ? workspaceDiffPanelViewState : undefined}
        workspaceName={
          projectFolder?.label ??
          (showLabCandidateDiffPanel
            ? (labCandidateReview.selection?.title ?? "Change")
            : usesSandbox
              ? (workspaceName ?? "Sandbox")
              : workspaceName)
        }
        workspaceInitialized={
          projectFolder
            ? Boolean(projectDiff.data?.initialized)
            : showLabCandidateDiffPanel
              ? true
              : usesSandbox
                ? Boolean(rightSidebarSandboxId)
                : Boolean(workspaceState?.initialized)
        }
        workspaceError={
          projectFolder
            ? (projectDiff.error?.message ?? projectDiff.data?.error ?? null)
            : showLabCandidateDiffPanel
              ? labCandidateReview.error
              : usesSandbox
                ? null
                : (workspaceState?.error ?? workspaceDiff?.error ?? null)
        }
        expanded={false}
        onResizeStart={ignoreDockCallback}
        onRefresh={(options) =>
          projectFolder
            ? projectDiff.refetch().then(() => undefined)
            : void (showLabCandidateDiffPanel
                ? labCandidateReview.refresh(options)
                : refreshWorkspaceDiff(options))
        }
        onToggleExpanded={() => dock.toggleFocus(id === "changes" ? "editor" : id)}
        onOpenBrowser={onShowBrowserPanel}
        onOpenSource={
          id === "changes"
            ? (path, line) => {
                const origin = { kind: "changes", owner: changesOwner } as const;
                if (line || showLabCandidateDiffPanel) {
                  const review = showLabCandidateDiffPanel ? labCandidateReview.selection : null;
                  const retained = line?.file ?? labCandidateReview.diff?.files.find(file => file.path === path);
                  if ((showLabCandidateDiffPanel && !review) || retained?.content == null || retained.content.endsWith(FILE_TRUNCATED_MARKER)) {
                    pane.showToast("Complete source is unavailable for this change.", "error");
                    return;
                  }
                  const contentRevision = sha256(retained.content);
                  const revision = review?.revision ?? line?.revision ?? contentRevision;
                  const identity = review
                    ? [accountTeamScopeKey, "candidate-review", review.runId, review.candidateId]
                    : [accountTeamScopeKey, "changes", changesOwner];
                  const documentPath = workspaceSnapshotPath([...identity, revision, contentRevision], path);
                  setOpenDiffFileRequest({
                    id: Date.now(), path: documentPath,
                    file: { ...retained, path: documentPath, patch: line ? "" : retained.patch }, source: true,
                    origin, documentLabel: path, documentRevision: revision, range: line ? { line: line.line } : undefined,
                  });
                }
                else {
                  setOpenDiffFileRequest({
                    id: Date.now(),
                    path,
                    source: true,
                    exactPath: true,
                    origin,
                    projectFolderWorkspaceId: projectFolder?.value,
                    workingSource: !projectFolder && rightSidebarUsesSandbox && rightSidebarSandboxId
                      ? { kind: "sandbox", workspaceId: rightSidebarSandboxId }
                      : !projectFolder && activeWorkspaceAppId ? { kind: "local", workspaceId: activeWorkspaceAppId } : undefined,
                  });
                }
                revealEditor();
              }
            : undefined
        }
        onOpenBrowserUrl={onOpenBrowserUrl}
        onViewStateChange={
          id === "files" && !projectFolder ? onWorkspaceDiffPanelViewStateChange : undefined
        }
        onCloseSideChat={onCloseRightChatPanel}
        onOpenSideChat={id !== "files" && view === "chat" ? onAddRightChat : undefined}
        onSelectSideChat={(panelId) => {
          onActivateRightChatPanel(panelId);
          onShowRightChatPanel();
        }}
        goalDetails={
          id === "files"
            ? null
            : {
                active: rightPanelMode === "goal",
                createRuntime: createImproveRuntime,
                goalRuntime,
                subagentRuntime,
              }
        }
        sandboxFileSource={
          usesSandbox
            ? {
                sandboxId: rightSidebarSandboxId,
                emptyMessage: "No sandbox filesystem yet.",
              }
            : null
        }
        trainingSummary={id === "files" ? null : trainingSidebarSummary}
      />
    );
  };
  const browseProjectFolder = (project: MainPaneProps["projects"][number], folder: string) => {
    if (project.kind !== "local" || unavailableFolders.has(folder)) return "unavailable";
    const value = projectFolderWorkspaceId(project.project.id, folder);
    if (!projectFolders.some(source => source.value === value)) return checkoutLoading ? "loading" : "unavailable";
    if (value !== fileSource) {
      if (!remainsInProjectEditor(value) && fileSourceChangeGuard.current?.() === false) return "blocked";
      setOpenDiffFileRequest(null);
      setFileSourceOverride({ owner: fileProjectOwner, value });
    }
    revealExplorer();
    return "opened";
  };
  const projectBrowse = pane.projectBrowseRequest;
  useEffect(() => {
    if (!projectBrowse || projectBrowse.projectKey !== fileScopeProject || !dock.ready) return;
    const status = browseProjectFolder(projectBrowse.project, projectBrowse.folder);
    if (status === "loading") return;
    if (status === "unavailable") pane.showToast("This project folder is unavailable in Files.", "error");
    pane.onFinishProjectBrowse();
  }, [projectBrowse, fileScopeProject, dock.ready, browseProjectFolder, pane]);

  const projectFileActions: ProjectFileActions = {
    canDetachTrainingFolder: localProjectKey =>
      activeProjectFolder?.projectKey !== localProjectKey || fileSourceChangeGuard.current?.() !== false,
    canChangeCheckout: (association) =>
      fileProject?.id !== association.cloudProjectKey ||
      fileSourceChangeGuard.current?.() !== false,
    onChangeProjectFolder: onChangeProjectFolder
      ? async (project, folder, action) => {
          if (
            action === "remove" &&
            project.id === localFileProject?.id &&
            folder === activeProjectFolder?.folder &&
            fileSourceChangeGuard.current?.() === false
          )
            return false;
          return onChangeProjectFolder(project, folder, action);
        }
      : undefined,
    onBrowseProjectFolder: (project, folder) => {
      const status = browseProjectFolder(project, folder);
      if (status === "opened") pane.onCloseProjectsDialog();
      else if (status === "unavailable" && pane.projectDetailId !== fileScopeProject) pane.onBrowseProjectFolder(project, folder);
      else if (status === "unavailable") pane.showToast("This project folder is unavailable in Files.", "error");
    },
  };
  return {
    projectFileActions,
    renderDetails: (
      tab: DiffPanelProps["tabRequest"],
      renderOutputs: DiffPanelProps["renderOutputs"],
    ) => showFileTool("details", tab, renderOutputs),
    panes: (
      <>
        <WorkspaceDockBody tool="files">
          <div className="workspace-file-sections">
            <div className="inspection-actions" role="group" aria-label="File views">
              <button
                aria-pressed={!generated}
                onClick={() => {
                  dock.setResume("files", { section: "files" });
                  onShowFilesPanel();
                }}
              >
                Workspace
              </button>
              <button
                aria-pressed={generated}
                onClick={() => dock.setResume("files", { section: "outputs" })}
              >
                Generated
              </button>
            </div>
            {!generated &&
            fileProject?.kind === "cloud" &&
            !projectFolders.length &&
            !activeWorkspaceAppId &&
            !rightSidebarSandboxId &&
            !showLabCandidateDiffPanel ? (
              <div className="workspace-diff-empty workspace-project-files-start">
                <p>
                  {checkoutLoading
                    ? "Loading checkout…"
                    : "Associate a checkout to browse this project’s local folders."}
                </p>
                {!checkoutLoading && onOpenProjectResources ? (
                  <button
                    type="button"
                    className="training-button secondary"
                    onClick={() => onOpenProjectResources(fileProject.id)}
                  >
                    Manage checkout
                  </button>
                ) : null}
              </div>
            ) : !generated &&
              fileProjectAction &&
              !projectFolders.length &&
              !activeWorkspaceAppId &&
              !rightSidebarUsesSandbox &&
              !showLabCandidateDiffPanel ? (
              <div className="workspace-diff-empty workspace-project-files-start">
                <p>Open a project chat to browse its files.</p>
                <button
                  type="button"
                  className="training-button secondary"
                  onClick={fileProjectAction.open}
                >
                  New chat in {fileProjectAction.name}
                </button>
              </div>
            ) : (
              <div className="workspace-file-body" hidden={generated} ref={setExplorerTarget} />
            )}
            {generated && (
              <WorkspaceFrame
                as="main"
                panel="files"
                tabIndex={-1}
                className="main-pane workspace-main-pane page-active"
              >
                <Suspense fallback={null}>
                  <OutputsPage
                    key={fileProjectOwner}
                    active={!workspaceHidden && dock.isVisible("files")}
                    connection={connection}
                    scope={accountTeamScopeKey}
                    onViewChat={onOpenSession}
                    project={fileProject && { id: fileProject.id, name: fileProject.project.name }}
                    sessions={pane.trainingSessions}
                    sessionProjectIds={sessionProjectIds}
                  />
                </Suspense>
              </WorkspaceFrame>
            )}
          </div>
        </WorkspaceDockBody>
        {dock.visited("files") || dock.visited("editor") ? (
          <PythonFileContext.Provider value={localPythonFiles}>
            <Suspense fallback={null}>{showFileTool("files")}</Suspense>
          </PythonFileContext.Provider>
        ) : null}
        <WorkspaceDockBody tool="editor">
          <div className="workspace-integrated-tool">
            <WorkspaceTabs className="workspace-integrated-tabs" label="Editor views" value={editorSection} onSelect={section => dock.setResume("editor", { section })}
              tabs={[{ value: "files", label: "Files" }, { value: "changes", label: "Changes" }]} />
            <div className="workspace-integrated-body workspace-editor-surface" ref={setEditorTarget}
              hidden={editorSection !== "files"} inert={editorSection !== "files"} />
            <div className="workspace-integrated-body workspace-editor-surface" hidden={editorSection !== "changes"} inert={editorSection !== "changes"}>
              <Suspense fallback={null}>{showFileTool("changes")}</Suspense>
            </div>
          </div>
        </WorkspaceDockBody>
      </>
    ),
  };
}

const defaultChangesRequest = { id: 0, tab: "summary" } as const;

function ignoreDockCallback() {}
