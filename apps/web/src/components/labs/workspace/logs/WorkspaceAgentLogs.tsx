import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { openEventStream } from "../../../../api/event-stream";
import { projectAgentEvent, readAgentLogPage, type AgentLogEvent } from "./agent-log-sources";
import { WorkspaceLogEntries, type LogPreferencesStore } from "./WorkspaceLogEntries";
import { logSourceKey, workspaceLogQueryKey, workspaceLogReadPolicy, type AgentLogSource } from "./workspace-log-sources";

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
    queryKey: [...workspaceLogQueryKey(connection), "agent", logSourceKey(source)],
    ...workspaceLogReadPolicy,
    initialPageParam: Number.MAX_SAFE_INTEGER,
    queryFn: ({ pageParam, signal }) => readAgentLogPage(source, pageParam, signal),
    getNextPageParam: (page, pages) => pages.length < 20 ? page.olderSequence ?? undefined : undefined,
  });
  const latestSequence = query.data?.pages[0]?.latestSequence;
  const mayTail = latestSequence !== undefined && !accessError && !query.error;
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
        const response = await fetch(input, init);
        accessDenied = response.status === 401 || response.status === 403 || response.status === 404;
        return response;
      },
    });
    return () => stream.close();
  }, [connection, mayTail, name, source.id, tailing, tails]);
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
  const liveState = error ? "Agent activity unavailable" : tailing ? connected && mayTail ? "Live" : "Connecting to agent activity" : "Paused";
  const history = query.data?.pages.flatMap(page => page.events) ?? [];
  const entries = error ? [] : [...history, ...live].map(event => ({ ...event, source }));
  return <WorkspaceLogEntries name={name} memory={memory} visible entries={entries}
    error={error} loading={query.isFetching}
    note="Desktop agent lifecycle events. Conversation and tool contents are excluded."
    refreshing={tailing} liveState={liveState}
    toggleRefresh={() => { setConnected(false); setTailing(value => !value); }}
    refresh={() => void query.refetch().then(result => { if (result.isSuccess) setAccessError(null); })}
    more={!error && query.hasNextPage ? { label: "Load older agent events", action: () => void query.fetchNextPage() } : undefined}
  />;
}
