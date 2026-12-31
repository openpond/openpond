import { lazy } from "react";

export const WorkspaceProjects = lazy(() =>
  import("./WorkspaceProjects").then(module => ({ default: module.WorkspaceProjects })),
);
export const PonderAgentsView = lazy(() =>
  import("../ponder/PonderAgentsView").then(module => ({ default: module.PonderAgentsView })),
);
export const MainPanePonder = lazy(() =>
  import("./MainPanePonder").then(module => ({ default: module.MainPanePonder })),
);
export const RightSidebarOverview = lazy(() =>
  import("./RightSidebarOverview").then(module => ({ default: module.RightSidebarOverview })),
);
export const RightSidebarHomeActions = lazy(() =>
  import("./RightSidebarHomePanel").then(module => ({ default: module.RightSidebarHomeActions })),
);
export const WorkspaceDiffPanel = lazy(() =>
  import("../workspace-diff/WorkspaceDiffPanel").then((module) => ({ default: module.WorkspaceDiffPanel })),
);
export const AppTerminalPanel = lazy(() =>
  import("./AppTerminalPanel").then((module) => ({ default: module.AppTerminalPanel })),
);
export const RightSidebarHomePanel = lazy(() =>
  import("./RightSidebarHomePanel").then((module) => ({ default: module.RightSidebarHomePanel })),
);
export const TeamOverview = lazy(() => import("../collaboration/TeamOverview"));
export const CollaborationTabs = lazy(() =>
  import("../collaboration/CollaborationTabs").then((module) => ({ default: module.CollaborationTabs })),
);
export const AppsView = lazy(() =>
  import("../apps/AppsView").then((module) => ({ default: module.AppsView })),
);
export const LabsRoute = lazy(() =>
  import("../labs/LabsRoute").then((module) => ({ default: module.LabsRoute })),
);
export const ScheduledWorkPage = lazy(() =>
  import("../schedules/ScheduledWorkPage").then((module) => ({ default: module.ScheduledWorkPage })),
);
export const OutputsPage = lazy(() =>
  import("../outputs/OutputsPage").then((module) => ({ default: module.OutputsPage })),
);
export const ProjectsPage = lazy(() =>
  import("../projects/ProjectsPage").then((module) => ({ default: module.ProjectsPage })),
);
export const LabSkillSidebar = lazy(() =>
  import("../labs/LabSkillSidebar").then((module) => ({ default: module.LabSkillSidebar })),
);
export const BrowserSidebar = lazy(() =>
  import("../browser/BrowserSidebar").then((module) => ({ default: module.BrowserSidebar })),
);
export const RightChatPanelStack = lazy(() =>
  import("./RightChatPanelStack").then((module) => ({ default: module.RightChatPanelStack })),
);
export const NativeSkillSidebar = lazy(() =>
  import("./NativeSkillSidebar").then((module) => ({ default: module.NativeSkillSidebar })),
);
export const TeamChatView = lazy(() =>
  import("../team-chat/TeamChatView").then((module) => ({ default: module.TeamChatView })),
);
export const TeamChatProView = lazy(() =>
  import("../team-chat/TeamChatView").then((module) => ({ default: module.TeamChatProView })),
);
export const CommunityView = lazy(() =>
  import("../community/CommunityView").then((module) => ({ default: module.CommunityView })),
);
export const TeamAiThreadPanel = lazy(() =>
  import("../team-chat/TeamChatView").then((module) => ({ default: module.TeamAiThreadPanel })),
);
export const TeamAgentConversationPanel = lazy(() =>
  import("../team-chat/TeamChatView").then((module) => ({
    default: module.TeamAgentConversationPanel,
  })),
);

export const ChatDatasetSidebar = lazy(() =>
  import("../chat/ChatDatasetSidebar").then((module) => ({ default: module.ChatDatasetSidebar }))
);
export const TrainingDraftPanel = lazy(() =>
  import("../training/TrainingDraftPanel").then((module) => ({
    default: module.TrainingDraftPanel,
  }))
);
export const TrainingCreationPanel = lazy(() =>
  import("../training/TrainingCreationPanel").then((module) => ({
    default: module.TrainingCreationPanel,
  }))
);
