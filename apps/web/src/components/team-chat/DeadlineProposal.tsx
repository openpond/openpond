import { useContext, useState } from "react";
import { useAppToast } from "../../app/AppToastContext";
import { apiFetch } from "../../api/api-client";
import { VoiceInputButton } from "../voice/VoiceInputButton";
import { TaskScope, type TaskActions } from "./TeamTasks";
import { dateFields } from "./TaskEditor";

export function DeadlineProposal({
  actions: a,
  onChange,
  zone,
}: {
  actions: TaskActions;
  onChange: (date: string, time: string) => void;
  zone: string;
}) {
  const scope = useContext(TaskScope)!;
  const toast = useAppToast();
  const [text, edit] = useState("");
  const [busy, lock] = useState(false);
  const [id, rekey] = useState(() => crypto.randomUUID());
  async function propose() {
    if (!scope.connection || !text.trim() || busy) return;
    lock(true);
    try {
      const result = await apiFetch<{ proposals: { dueAt: string | null }[] }>(
        scope.connection,
        "/v1/team-chat/tasks/propose",
        {
          method: "POST",
          body: JSON.stringify({
            teamId: scope.teamId,
            clientRequestId: id,
            timeZone: zone,
            instruction:
              "Assign one reminder to myself. Interpret only its deadline from this change request. Leave uncertain dates empty. " +
              JSON.stringify(text),
          }),
        },
      );
      if (!a.current()) return;
      const date = result.proposals[0]?.dueAt;
      if (result.proposals.length !== 1 || !date)
        throw new Error("Specify a single date and time or enter it directly.");
      onChange(...dateFields(date));
      toast?.("Check the proposed deadline before saving.", "info");
    } catch (error) {
      if (a.current())
        toast?.(error instanceof Error ? error.message : "Could not preview the deadline.", "error");
    } finally {
      lock(false);
    }
  }
  return (
    <details>
      <summary>Change deadline by voice or text</summary>
      <fieldset disabled={busy}>
        <label>
          Private instruction
          <input
            value={text}
            maxLength={2000}
            onChange={(e) => {
              edit(e.target.value);
              rekey(crypto.randomUUID());
            }}
          />
        </label>
        {toast && (
          <VoiceInputButton
            connection={scope.connection}
            showToast={toast}
            buttonClassName="tt-voice"
            transcriptionChannelKey={"deadline:" + id}
            submitLabel="Use transcript"
            onTranscript={(value) => {
              edit((old) => [old, value].filter(Boolean).join(" "));
              rekey(crypto.randomUUID());
            }}
          />
        )}
        <small>Preview uses workspace credits. Only the deadline fields change.</small>
        <button type="button" disabled={!text.trim()} onClick={() => void propose()}>
          Preview deadline
        </button>
      </fieldset>
    </details>
  );
}
