import type {
  ConnectedAppConnectionLike,
  MentionedConnectedAppRef,
  RuntimeEvent,
  Session,
  TaskInput,
  Turn,
} from "@openpond/contracts";
import type { SandboxIntegrationConnectionStatusFilter } from "@openpond/cloud";
import {
  connectedAppProviderToolNames,
} from "../../openpond/connected-app-tool-registry.js";
import {
  mentionedConnectedAppRefsFromPrompt,
  promptMentionsConnectedAppProvider,
  resolveMentionedConnectedAppContexts,
  type ResolvedConnectedAppContext,
} from "../../openpond/connected-app-context.js";
import { remoteMcpContexts } from "../../openpond/remote-mcp-tools.js";
import { desktopWorkflow } from "../../openpond/ponder-desktop-workflow-context.js";
import { experienceAllowsConnectedApps } from "../experience-policy.js";
import { isTerminalOneShotTurn } from "../turns/request-context.js";
import { event, textFromUnknown } from "../../utils.js";

export type ConnectedAppIntegrationConnectionLookup = (input: {
  teamId?: string;
  status?: SandboxIntegrationConnectionStatusFilter;
}) => Promise<{
  teamId: string | null;
  connections: ConnectedAppConnectionLike[];
  remoteMcpTools?: import("@openpond/contracts").RemoteMcpTool[];
}>;

export async function resolveConnectedAppContextsForTurn(input: {
  refs: MentionedConnectedAppRef[] | undefined;
  prompt?: string | null;
  cloudTeamId?: string | null;
  listIntegrationConnections: ConnectedAppIntegrationConnectionLookup;
}): Promise<ResolvedConnectedAppContext[]> {
  const explicitRefs = input.refs ?? [];
  if (explicitRefs.length === 0 && !promptMentionsConnectedAppProvider(input.prompt)) return [];
  const teamId = input.cloudTeamId?.trim();
  if (!teamId || explicitRefs.some(ref => ref.teamId && ref.teamId !== teamId)) return [];
  const result = await input.listIntegrationConnections({teamId, status:"active"});
  if (result.teamId !== teamId) return [];
  const connections = result.connections.filter(row => row.teamId === teamId);
  const mentionedRefs = explicitRefs.length ? explicitRefs : mentionedConnectedAppRefsFromPrompt({
    prompt: input.prompt, connections,
  });
  // Personal Google access always comes from a user-selected account, never prompt text.
  const builtins = withConnectedAppToolNames(resolveMentionedConnectedAppContexts({
    mentionedRefs: mentionedRefs.filter(ref => (ref.provider !== "gmail" && ref.provider !== "drive") ||
      (ref.teamId === teamId && ref.connectionIds?.length === 1)), connections,
  }));
  return [...builtins, ...remoteMcpContexts(teamId, explicitRefs, result.remoteMcpTools ?? [])];
}

export function createConnectedAppTurnResolver(deps: {
  listIntegrationConnections?: ConnectedAppIntegrationConnectionLookup;
  appendRuntimeEvent(runtimeEvent: RuntimeEvent): Promise<void>;
}) {
  return async function connectedAppsForTurn(input: {
    refs: MentionedConnectedAppRef[] | undefined;
    prompt: string;
    session: Session;
    turn: Turn;
    peerInput?: TaskInput | null;
    defaultTeamId?: string | null;
    candidateAuthoring: boolean;
    isolatedProfileEvaluation: boolean;
  }): Promise<ResolvedConnectedAppContext[]> {
    const { session, peerInput, turn } = input;
    if (
      !deps.listIntegrationConnections ||
      input.candidateAuthoring ||
      input.isolatedProfileEvaluation ||
      session.metadata?.standaloneExperiment !== undefined ||
      session.metadata?.localProfileExperiment !== undefined ||
      !experienceAllowsConnectedApps(session.experience)
    ) return [];
    const cloudTeamId = session.cloudTeamId ?? input.defaultTeamId;
    const refs = input.refs?.filter(ref => (ref.provider !== "gmail" && ref.provider !== "drive" && ref.provider !== "mcp") || (
      ref.teamId === cloudTeamId &&
      (ref.provider === "gmail" || session.experience === "work") &&
      !session.systemKind &&
      !session.subagentRunId &&
      !session.metadata?.profileEvaluationRun &&
      !desktopWorkflow(peerInput) &&
      peerInput?.payload.taskReportingOnly !== true &&
      !isTerminalOneShotTurn(turn)
    ));
    if (!refs?.length && !promptMentionsConnectedAppProvider(input.prompt)) return [];
    try {
      return await resolveConnectedAppContextsForTurn({
        refs,
        prompt: input.prompt,
        cloudTeamId,
        listIntegrationConnections: deps.listIntegrationConnections,
      });
    } catch (error) {
      await deps.appendRuntimeEvent(event({
        sessionId: input.session.id,
        turnId: turn.id,
        name: "diagnostic",
        source: "server",
        appId: input.session.appId,
        status: "failed",
        output: "Connected app references could not be resolved for this turn.",
        data: {
          kind: "connected_app_resolution",
          providerCount: refs?.length ?? 0,
          error: textFromUnknown(error) || "Unknown connected app resolution error.",
        },
      }));
      return [];
    }
  };
}

function withConnectedAppToolNames(
  contexts: ResolvedConnectedAppContext[],
): ResolvedConnectedAppContext[] {
  return contexts.map((context) => ({
    ...context,
    toolNames: Array.from(
      new Set([
        ...context.toolNames,
        "connected_app_skill_read",
        ...connectedAppProviderToolNames(context),
      ]),
    ),
  }));
}
