import {
  CreateSessionRequestSchema,
  ProjectMembershipOriginSchema,
  type ChatWorkflow,
  type ProjectMembershipScope,
  type Session,
} from "@openpond/contracts";

export function sessionInWorkProject(session: Session, projectKey: string, scope: ProjectMembershipScope | null) {
  if (projectKey.startsWith("training:")) {
    const origin = ProjectMembershipOriginSchema.safeParse(session.metadata?.desktopProjectOrigin).data;
    return Boolean(origin?.projectKey === projectKey && sameProjectOwner(origin.scope, scope));
  }
  if (projectKey.startsWith("local:")) {
    return Boolean(session.localProjectId && projectKey === `local:${session.localProjectId}`);
  }
  if (session.workspaceKind === "sandbox" && session.cloudProjectId && session.cloudTeamId === scope?.teamId) {
    return projectKey === `cloud:${session.cloudProjectId}`;
  }
  return false;
}

export function automationInWorkProject(workflow: ChatWorkflow, projectKey: string, scope: ProjectMembershipScope | null) {
  if (projectKey.startsWith("training:")) {
    const origin = workflow.projectOrigin;
    return Boolean(origin?.projectKey === projectKey && sameProjectOwner(origin.scope, scope));
  }
  if (!projectKey.startsWith("local:")) return false;
  const savedRequest = CreateSessionRequestSchema.pick({ localProjectId: true }).safeParse(workflow.executionConversation?.request);
  const localId = workflow.localProjectId ?? savedRequest.data?.localProjectId;
  return Boolean(localId && projectKey === `local:${localId}`);
}

function sameProjectOwner(saved: ProjectMembershipScope, current: ProjectMembershipScope | null) {
  return Boolean(current?.actorId && current.teamId &&
    current.actorId === saved.actorId && current.teamId === saved.teamId &&
    current.apiBaseUrl === saved.apiBaseUrl &&
    current.profileId === saved.profileId && current.profileRepoPath === saved.profileRepoPath);
}
