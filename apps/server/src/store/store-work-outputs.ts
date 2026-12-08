import type { RuntimeEvent } from "@openpond/contracts";
import { runtimeEventWithSequence } from "./store-codecs.js";
import { publicSessionPredicate } from "../openpond/project-agent-origin.js";

export type WorkOutputEventRow = { session_id: string; sequence: number; payload: string };

export async function readWorkOutputEvents(allRows: (sql: string) => Promise<WorkOutputEventRow[]>) {
  // Save and delete results carry FileOutputRef values inside their event data.
  // Start with Work sessions so SQLite can seek through their event index.
  // The output projector validates each candidate.
  const rows = await allRows(`SELECT events.session_id, events.sequence, events.payload
    FROM projection_session_shells AS sessions CROSS JOIN events ON events.session_id = sessions.id
    WHERE json_extract(sessions.payload, '$.experience') = 'work' AND ${publicSessionPredicate("events.session_id")}
      AND instr(events.payload, '"sourceTaskId"') > 0
    ORDER BY sessions.sort_index, events.sequence`);
  const sessions = new Map<string, RuntimeEvent[]>();
  for (const row of rows) {
    const event = runtimeEventWithSequence(row.payload, row.sequence);
    const session = sessions.get(row.session_id);
    if (session) session.push(event);
    else sessions.set(row.session_id, [event]);
  }
  return [...sessions.values()];
}
