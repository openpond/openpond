import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { openEventStream } from "../../../../api/event-stream";
import { projectAgentPath } from "../../../ponder/project-agents";
import { projectAgentEvent, readAgentLogPage, type AgentLogEvent } from "./agent-log-sources";
import { WorkspaceLogEntries, type LogPreferencesStore } from "./WorkspaceLogEntries";
import { agentLogQueryKey, workspaceLogReadPolicy, type AgentLogSource } from "./workspace-log-sources";

export type AgentLogTailStore = Map<string, { events: AgentLogEvent[]; sequence: number }>;

export function WorkspaceAgentLogs({ source, name, memory, tails }: {
  source: AgentLogSource;
  name: string;
  memory: LogPreferencesStore;
  tails: AgentLogTailStore;
}) {
  const [tailing, setTailing] = useState(memory.get(name)?.refreshing ?? false);
  const [live, setLive] = useState<AgentLogEvent[]>(() => tails.get(name)?.events ?? []);
  const [connected, setConnected] = useState(false);
  const [accessError, setAccessError] = useState<Error | null>(null);
  const lastSequence = useRef(tails.get(name)?.sequence);
  const retainedSequence = useRef<number | undefined>(undefined);
  const { connection } = source.api;
  const query = useInfiniteQuery({
    queryKey: agentLogQueryKey(source),
    ...workspaceLogReadPolicy,
    refetchOnMount: source.projectAgent ? "always" : true,
    initialPageParam: Number.MAX_SAFE_INTEGER,
    queryFn: ({ pageParam, signal }) => readAgentLogPage(source, pageParam, signal),
    getNextPageParam: (page, pages) => pages.length < 20 ? page.olderSequence ?? undefined : undefined,
  });
  const verified = !source.projectAgent || query.isFetchedAfterMount;
  const latestSequence = verified ? query.data?.pages[0]?.latestSequence : undefined;
  const mayTail = latestSequence !== undefined && Number.isSafeInteger(latestSequence) && latestSequence >= 0 && !accessError && !query.error;
  useEffect(() => {
    retainedSequence.current = latestSequence;
  }, [latestSequence]);
  useEffect(() => {
    if (!tailing || !mayTail) return;
    // History establishes the first live cursor. Refreshing its bounded page
    // cannot skip unread events when an established stream resumes.
    const afterSequence = lastSequence.current ?? retainedSequence.current;
    if (afterSequence === undefined) return;
    lastSequence.current = afterSequence;
    setConnected(false);
    let accessDenied = false;
    const stream = openEventStream(connection, event => {
      if (event.sessionId !== source.id) return;
      if (event.sequence && Number.isSafeInteger(event.sequence) && event.sequence > (lastSequence.current ?? 0)) {
        lastSequence.current = event.sequence;
        const retained = tails.get(name);
        if (retained) retained.sequence = event.sequence;
      }
      const entry = projectAgentEvent(event, source.id);
      if (entry) setLive(previous => previous.some(item => item.id === entry.id) ? previous : [...previous.slice(-499), entry]);
    }, () => {
      setConnected(false);
      if (!accessDenied) return;
      stream.close();
      lastSequence.current = undefined;
      setLive([]);
      setAccessError(new Error("This connection cannot read the selected agent activity."));
    }, () => setConnected(true), {
      afterSequence,
      sessionId: source.id,
      fetchImpl: async (input, init) => {
        if (source.projectAgent) {
          const original = new URL(String(input));
          const scoped = new URL(projectAgentPath(source.projectKey, source.id, "events"), original);
          scoped.pathname = original.pathname.replace(/\/v1\/events$/, scoped.pathname);
          const after = original.searchParams.get("afterSequence");
          if (after) scoped.searchParams.set("afterSequence", after);
          input = scoped;
        }
        const response = await fetch(input, init);
        accessDenied = [401, 403, 404, 409].includes(response.status);
        return response;
      },
    });
    return () => stream.close();
  }, [connection, mayTail, name, source.id, source.projectAgent, source.projectKey, tailing, tails]);
  useEffect(() => {
    if (accessError || query.error) {
      tails.delete(name);
      return;
    }
    const sequence = lastSequence.current;
    if (sequence === undefined) return;
    tails.delete(name);
    tails.set(name, { events: live, sequence });
    if (tails.size > 20) tails.delete(tails.keys().next().value!);
  }, [accessError, live, name, query.error, tailing, tails]);
  const error = accessError ?? query.error;
  const liveState = mayTail ? tailing ? connected ? "Live" : "Connecting to agent activity" : "Paused" : undefined;
  const history = query.data?.pages.flatMap(page => page.events) ?? [];
  const entries = error || !verified ? [] : [...history, ...live].map(event => ({ ...event, source }));
  return <WorkspaceLogEntries name={name} memory={memory} visible entries={entries}
    error={error} loading={query.isFetching}
    note="Desktop agent lifecycle events. Conversation and tool contents are excluded."
    refreshing={mayTail && tailing} liveState={liveState}
    toggleRefresh={mayTail ? () => { setConnected(false); setTailing(value => !value); } : undefined}
    refresh={() => void query.refetch().then(result => { if (result.isSuccess) setAccessError(null); })}
    more={!error && query.hasNextPage ? { label: "Load older agent events", action: () => void query.fetchNextPage() } : undefined}
  />;
}
