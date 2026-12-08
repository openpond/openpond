import type { Dispatch, DragEvent, SetStateAction } from "react";
import type {
  AccountState,
  BootstrapPayload,
  ChatContextTarget,
  Session,
  SidebarFileBookmark,
  TeamChatMember,
  ProductArea,
  TrainingNavigationResponse,
} from "@openpond/contracts";
import type { SidebarSectionMenuId } from "../../app/app-state";
import type {
  AppView,
  PinnedSidebarItem,
  SidebarDragItem,
  SidebarProjectItem,
} from "../../lib/app-models";
import type { TerminalScopeSummary } from "../terminal/terminal-state";
import type { GoalRuntimeStatus } from "../../lib/goal-runtime";
import type { SubagentRuntimeStatus } from "../../lib/subagent-runtime";
import type { OpenPondOrganization } from "../../lib/organization-types";
import type { ClientConnection } from "../../api";

export type SidebarProps = {
  openChats?: readonly { id: string; title: string; active: boolean; select(): void }[];
  onOpenPonder?: () => void;
  onOpenBenchmarkSetup: (sessionId: string) => void;
  allSessions?: Session[];
  workflowSessions?: Session[];
  trainingSessionIds?: ReadonlySet<string>;
  onOpenTeamChat: () => void;
  onSelectSession?: (session: Session) => void;
  activityTimes?: Readonly<Record<string, string>>;
  productArea: ProductArea;
  view: AppView;
  modelProjects: TrainingNavigationResponse["projects"];
  resourceWorkspaceId: string | null;
  relatedWorkspaceTools?: import("../labs/workspace/workspace-relations").RelatedWorkspaceView[];
  isWorkspaceToolFixed?: (page: import("../labs/models-route").ModelsPage) => boolean;
  workspaceToolRoute?: (page: import("../labs/models-route").ModelsPage) => import("../labs/models-route").ModelsRoute;
  onSelectModelContext: (modelId: string) => void;
  modelContextRequest?: { id: string; target: ChatContextTarget | null } | null;
  modelTrainingActivityByProjectId: TrainingNavigationResponse["activityByProjectId"];
  selectedProjectId: string | null;
  selectedSessionId: string | null;
  teamChatEnabled: boolean;
  organizations: OpenPondOrganization[];
  selectedTeamId: string | null;
  teamChatOrganization: OpenPondOrganization | null;
  currentUserId: string | null;
  teamMembers: TeamChatMember[];
  account: AccountState | null;
  connection: ClientConnection | null;
  profile: BootstrapPayload["profile"] | null | undefined;
  sectionMenuOpen: SidebarSectionMenuId | null;
  dragItem: SidebarDragItem | null;
  taskDragSessionId: string | null;
  taskPreviewSessionIds: string[] | null;
  activeSessions: Session[];
  archivedSessions: Session[];
  pinnedRows: PinnedSidebarItem[];
  projectRows?: SidebarProjectItem[];
  localProjectRows: SidebarProjectItem[];
  cloudProjectRows: SidebarProjectItem[];
  childSessionRowsByParentId?: Record<string, Session[]>;
  sidebarProjectIdBySessionId: Record<string, string>;
  terminalSummaries: Record<string, TerminalScopeSummary>;
  runningSessionIds: ReadonlySet<string>;
  goalRuntimeBySessionId?: ReadonlyMap<string, GoalRuntimeStatus>;
  subagentRuntimeBySessionId?: ReadonlyMap<string, SubagentRuntimeStatus>;
  chatRowsVisibleCount: number;
  setView: Dispatch<SetStateAction<AppView>>;
  setSelectedAppId: Dispatch<SetStateAction<string | null>>;
  setSelectedProjectId: Dispatch<SetStateAction<string | null>>;
  setSelectedSessionId: Dispatch<SetStateAction<string | null>>;
  requestComposerFocus: () => void;
  setSectionMenuOpen: Dispatch<SetStateAction<SidebarSectionMenuId | null>>;
  onSelectTeam: (teamId: string | null) => Promise<void>;
  onLogOut: () => Promise<void>;
  setChatRowsVisibleCount: Dispatch<SetStateAction<number>>;
  openHomeChat: () => void;
  beginProjectChat: (projectId: string) => void;
  onAddProject: () => void;
  onViewProjects: () => void;
  dockSessionRight: (session: Session) => void;
  openTeamDm: (userId: string) => void;
  toggleSessionPinned: (session: Session, pinned?: boolean) => void;
  toggleProjectPinned: (item: SidebarProjectItem) => void;
  toggleSessionSavedForLater: (session: Session) => void;
  openSidebarFile: (file: SidebarFileBookmark) => void;
  setSidebarFileStatus: (
    file: SidebarFileBookmark,
    status: "pinned" | "saved_for_later" | "none"
  ) => void;
  archiveSession: (session: Session) => void;
  restoreSession: (session: Session) => void;
  renameSession: (session: Session, title: string) => void;
  removeProject: (item: SidebarProjectItem) => void;
  startPinnedDrag: (
    event: DragEvent<HTMLDivElement>,
    item: SidebarDragItem
  ) => void;
  clearSidebarDrag: () => void;
  previewPinnedDrop: (
    event: DragEvent<HTMLDivElement>,
    target: SidebarDragItem
  ) => void;
  commitPinnedDrop: (
    event: DragEvent<HTMLDivElement>,
    target: SidebarDragItem
  ) => void;
  commitPinnedPreviewDrop: () => void;
  startTaskDrag: (
    event: DragEvent<HTMLDivElement>,
    input: {
      allSessionIds: string[];
      visibleSessionIds: string[];
      sessionId: string;
    }
  ) => void;
  clearTaskDrag: () => void;
  previewTaskDrop: (
    event: DragEvent<HTMLDivElement>,
    targetSessionId: string
  ) => void;
  commitTaskDrop: (
    event: DragEvent<HTMLDivElement>,
    targetSessionId: string
  ) => void;
  commitTaskPreviewDrop: () => void;
};
