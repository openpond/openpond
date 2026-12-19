import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { connectionQueryScope } from "../../lib/query-scope";
import { useEffect, useMemo, useState } from "react";
import type { Session, PonderHostedAssignment } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useErrorToast } from "../../app/AppToastContext";
import { PonderAgentsPanel, type AgentPanelItem } from "./PonderAgentsPanel";
import type { LocalPonderAgent } from "./ponder-local-types";
import { localPonderError } from "./local-ponder-error";
import { useWorkspaceDock } from "../workspace/dock/workspace-dock-context";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import { sessionInWorkProject } from "../../lib/project-work-attribution";
import { ProjectAgentActions } from "./ProjectAgentActions";

/** Content of the shared right sidebar's Agents tool tab. */
export function PonderAgentsView({connection, ponder, accountScopeKey, parentSessionId, sessions, onOpenChat, selectionRequest, docked}: {
  docked?: boolean; connection: ClientConnection; ponder: boolean; accountScopeKey: string; parentSessionId: string | null; sessions: readonly Session[];
  selectionRequest?: {sessionId:string; version:number};
  onOpenChat(sessionId:string): void | Promise<unknown>;
}) {
  const dock = useWorkspaceDock();
  const { projectKey, scope, owner, available, inventoryBlock, authorityLost } = useProjectMemberships();
  const visible = !docked || dock.isVisible("agents");
  const [agents,setAgents] = useState<LocalPonderAgent[]>([]);
  const [error,setError] = useState<string|null>(null);
  useErrorToast(error);
  useEffect(() => {
    if (!ponder || !visible) return;
    let active=true, pending=false;
    const controller = new AbortController();
    async function refresh() {
      if(pending || document.hidden)return;
      pending=true;
      try {
        const response=await apiFetch<{items:LocalPonderAgent[]}>(connection,"/v1/ponder/local/agents", { signal: controller.signal });
        if(active){setAgents(response.items);setError(null);}
      }catch(cause){if(active)setError(localPonderError(cause));}
      finally{pending=false;}
    }
    void refresh();const timer=window.setInterval(()=>void refresh(),3000);
    return()=>{active=false;controller.abort();window.clearInterval(timer);};
  },[connection,ponder,accountScopeKey,visible]);
  useEffect(() => { setAgents([]); setError(null); }, [connection, ponder, accountScopeKey]);
  const hosted = useQuery({
    queryKey: ["ponder-hosted-agents", connectionQueryScope(connection), accountScopeKey], enabled: visible && ponder && !projectKey,
    staleTime: 2000, refetchInterval: visible && ponder && !projectKey ? 5000 : false,
    queryFn: ({signal}) => apiFetch<{items: PonderHostedAssignment[]}>(connection, "/v1/ponder/local/hosted-agents", { signal }),
  });
  useErrorToast(projectKey ? null : hosted.error);
  const children = useInfiniteQuery({
    queryKey: ["native-agent-children", connectionQueryScope(connection), accountScopeKey, parentSessionId],
    enabled: Boolean(visible && !ponder && parentSessionId), staleTime: 5000,
    refetchInterval: visible && !ponder && parentSessionId ? 5000 : false,
    initialPageParam: {} as { beforeOffset?: number; cursors?: Record<string, string> },
    queryFn: ({ pageParam, signal }) => apiFetch<{ items: Session[]; beforeOffset: number | null; cursors?: Record<string, string> }>(connection, "/v1/native-history/children", {
      method: "POST", body: JSON.stringify({ parentSessionId, ...pageParam }), signal,
    }),
    getNextPageParam: page => page.beforeOffset !== null ? { beforeOffset: page.beforeOffset } :
      page.cursors && Object.keys(page.cursors).length ? { cursors: page.cursors } : undefined,
  });
  useErrorToast(children.error);
  const nativeChildren = useMemo<AgentPanelItem[]>(() => {
    if (ponder || !parentSessionId) return [];
    const associated = new Map<string, Session>();
    for (const session of sessions) if (session.parentSessionId === parentSessionId) associated.set(session.id, session);
    for (const page of children.data?.pages ?? []) for (const child of page.items) associated.set(child.id, child);
    return [...associated.values()].map(session => ({
      session, status: session.status === "active" ? "working" : session.status === "failed" ? "failed" : "idle",
      assignment: session.title, latestActivity: null,
    }));
  }, [children.data?.pages, parentSessionId, ponder, sessions]);
  const items: AgentPanelItem[] = (ponder ? agents : nativeChildren).filter(item =>
    !projectKey || sessionInWorkProject(item.session, projectKey, scope));
  async function control(item:AgentPanelItem,owner:"user"|"ponder") {
    const current=agents.find(agent=>agent.session.id===item.session.id);
    if(!current)throw new Error("This agent has no Chief control relationship.");
    const updated=await apiFetch<LocalPonderAgent>(connection,`/v1/ponder/local/agents/${encodeURIComponent(item.session.id)}/control`,{
      method:"POST",body:JSON.stringify({owner,revision:current.revision}),
    });
    setAgents(rows=>rows.map(row=>row.session.id===updated.session.id?updated:row));
    if(owner==="user")await onOpenChat(item.session.id);
  }
  async function openChat(sessionId: string) {
    const session = items.find(item => item.session.id === sessionId)?.session;
    if (session?.metadata?.nativeWorker && session.hiddenFromDefaultSidebar) {
      const path = `/v1/sessions/${encodeURIComponent(sessionId)}`;
      await apiFetch(connection, path, { method: "PATCH", body: JSON.stringify({ hiddenFromDefaultSidebar: false }) });
    }
    await onOpenChat(sessionId);
  }
  return <>
    {visible && available && scope?.actorId && projectKey?.startsWith("local:") && !inventoryBlock && !authorityLost &&
      <ProjectAgentActions key={JSON.stringify([owner, projectKey])} connection={connection} owner={owner} projectKey={projectKey} />}
    <PonderAgentsPanel docked={docked} selectionRequest={selectionRequest} key={JSON.stringify([projectKey, ponder ? accountScopeKey : parentSessionId])} connection={connection} accountScopeKey={accountScopeKey} agents={items} hostedAgents={ponder && !projectKey ? hosted.data?.items ?? [] : []} onControl={control} onOpenChat={openChat}/>{!ponder && children.hasNextPage ? <button type="button" disabled={children.isFetchingNextPage} onClick={() => void children.fetchNextPage()}>Load earlier agents</button> : null}
  </>;
}
