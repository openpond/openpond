import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import type { ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";
import { openEventStream } from "../../api/event-stream";
import { IncrementalChatProjector } from "../../lib/incremental-chat-projector";
import { mergePonderHistoryEvents, ponderHistoryPage, type PonderHistorySnapshot } from "./ponder-history-cache";
import type { RuntimeEvent } from "@openpond/contracts";

const EMPTY_EVENTS:RuntimeEvent[]=[];

/** Render cached local history immediately, then resume at its exact replay cursor. */
export function usePonderSession(connection:ClientConnection,sessionId:string|null) {
  const queries=useQueryClient();
  const scope=connectionQueryScope(connection);
  const key=useMemo(()=>["ponder-history",scope,sessionId] as const,[scope,sessionId]);
  const projector=useRef(new IncrementalChatProjector());
  const history=useQuery({queryKey:key,enabled:Boolean(sessionId),staleTime:Infinity,gcTime:60_000,structuralSharing:false,
    queryFn:async({signal})=>ponderHistoryPage(await api.runtimeEventsPage(connection,{sessionId,beforeSequence:Number.MAX_SAFE_INTEGER,limit:200},signal)),
  });
  const [older,setOlder]=useState<{key:typeof key;loading:boolean;error:string|null}|null>(null);
  const ready=Boolean(history.data);
  useEffect(()=>{
    if(!sessionId||!ready)return;
    const snapshot=queries.getQueryData<PonderHistorySnapshot>(key);
    if(!snapshot)return;
    // Publish bursts together, including the last partial batch on a tab switch.
    let pending: RuntimeEvent[] = [];
    let timer: number | undefined;
    const flush = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      queries.setQueryData<PonderHistorySnapshot>(key, current =>
        current ? mergePonderHistoryEvents(current, batch) : current);
    };
    const stream = openEventStream(connection, event => {
      pending.push(event);
      if (pending.length >= 128 || event.name.startsWith("turn.")) flush();
      else timer ??= window.setTimeout(flush, 50);
    }, () => { /* The shell owns connection outage notifications. */ }, undefined, {
      afterSequence: snapshot.cursor, sessionId,
    });
    return () => {
      stream.close();
      flush();
    };
  },[connection,sessionId,ready,key,queries]);
  async function loadOlder(){
    const snapshot=queries.getQueryData<PonderHistorySnapshot>(key);
    if(!sessionId||!snapshot?.hasMore||(older?.key===key&&older.loading))return false;
    setOlder({key,loading:true,error:null});
    try{
      const page=ponderHistoryPage(await api.runtimeEventsPage(connection,{sessionId,beforeSequence:snapshot.before,limit:200}));
      queries.setQueryData<PonderHistorySnapshot>(key,current=>current?{
        ...mergePonderHistoryEvents(current,page.events),before:page.before,hasMore:page.hasMore,
      }:current);
      setOlder({key,loading:false,error:null});
      return page.events.length > 0;
    }catch(cause){setOlder({key,loading:false,error:cause instanceof Error?cause.message:String(cause)});return false;}
  }
  const events=history.data?.events??EMPTY_EVENTS;
  const messages=useMemo(()=>projector.current.project(events),[events]);
  const running = useMemo(() => latestTurnRunning(events), [events]);
  return {events,messages,error:older?.key===key&&older.error?older.error:history.error?.message??null,
    loading:(Boolean(sessionId)&&history.isPending)||(older?.key===key&&older.loading===true),
    hasMore:history.data?.hasMore??false,loadOlder,running};
}

export function latestTurnRunning(events: RuntimeEvent[]) {
  for (let index = events.length - 1; index >= 0; index--) {
    switch (events[index]!.name) {
      case "turn.started": return true;
      case "turn.completed":
      case "turn.failed":
      case "turn.interrupted": return false;
    }
  }
  return false;
}
