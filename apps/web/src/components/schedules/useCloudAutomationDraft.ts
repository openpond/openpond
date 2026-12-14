import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AutomationDraft, AutomationDraftSource } from "@openpond/contracts";
import { api, type AutomationOwner, type ClientConnection } from "../../api";
import { connectionQueryScope } from "../../lib/query-scope";
import { AutomationActionPinSchema } from "@openpond/contracts";

export function draftActions(source?: AutomationDraftSource) {
  return AutomationActionPinSchema.array().max(8).parse(source?.options?.actions ?? []);
}

function sameSource(a: AutomationDraftSource, b: AutomationDraftSource) {
  return a.name.trim() === b.name.trim() && a.markdown === b.markdown &&
    JSON.stringify(draftActions(a)) === JSON.stringify(draftActions(b)) &&
    JSON.stringify(a.initialRecurrence) === JSON.stringify(b.initialRecurrence);
}

// This form is for scheduled prompts only. Editing a webhook, device or tool-backed
// draft here could silently replace the owner's steps or grants.
function editable(draft: AutomationDraft) {
  return draft.activeVersion === null && !draft.activeVersionChanged &&
    !Object.entries(draft.source.options ?? {}).some(([key, value]) => key !== "actions" && Boolean(value)) &&
    AutomationActionPinSchema.array().max(8).safeParse(draft.source.options?.actions ?? []).success &&
    draft.source.markdown.length <= 20_000;
}

export function useCloudAutomationDraft(connection: ClientConnection, owner: AutomationOwner | null, active: boolean) {
  const [selected, setSelected] = useState<AutomationDraft>();
  const requestId = useRef<string | null>(null);
  const query = useQuery({
    queryKey: ["automation-drafts", connectionQueryScope(connection), owner],
    enabled: active && !!owner,
    queryFn: ({ signal }) => api.automationDrafts(connection, owner!, signal),
    gcTime: 0,
    retry: false,
  });
  const drafts = (query.data?.drafts ?? []).filter(editable);
  if (selected && !drafts.some(draft => draft.taskId === selected.taskId)) drafts.unshift(selected);

  async function save(source: AutomationDraftSource, refresh = true) {
    if (!owner) throw new Error("Choose a signed-in workspace to save a cloud draft.");
    let current = selected;
    if (!current) {
      requestId.current ??= crypto.randomUUID();
      current = (await api.createAutomationDraft(connection, owner, { clientRequestId: requestId.current, source })).draft;
      if (!editable(current)) throw new Error("This draft is already published or has changed. Reopen Activity.");
      setSelected(current);
    }
    if (!sameSource(current.source, source)) {
      current = (await api.saveAutomationDraft(connection, owner, current.taskId, {
        source, baseRevision: current.revision, activeVersion: current.activeVersion,
      })).draft;
      setSelected(current);
    }
    if (refresh) void query.refetch();
    return current;
  }

  async function publish(source: AutomationDraftSource) {
    if (!owner) throw new Error("Choose a signed-in workspace to enable a cloud automation.");
    const saved = await save(source, false);
    const result = await api.publishAutomationDraft(connection, owner, saved.taskId, {
      baseRevision: saved.revision, activeVersion: saved.activeVersion,
    });
    if (!result.scheduleId) throw new Error("The automation was published without a schedule. Check Activity → Scheduled.");
    void query.refetch();
    return result.scheduleId;
  }

  return {
    drafts, selected, save, publish, loading: query.isLoading, error: query.error,
    saved: (source: AutomationDraftSource) => Boolean(selected && sameSource(selected.source, source)),
    select(draft?: AutomationDraft) {
      setSelected(draft);
      requestId.current = null;
    },
  };
}
