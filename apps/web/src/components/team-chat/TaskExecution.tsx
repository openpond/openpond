import { useState, useContext, useRef } from "react";
import type { TeamTaskBoard, TeamTaskItem, TeamTaskRule } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import { apiFetch } from "../../api/api-client";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { TaskScope } from "./TeamTasks";
import type { TaskActions } from "./TeamTasks";
import { connectionQueryScope } from "../../lib/query-scope";

export function TaskExecution({
  actions: a,
  page,
}: {
  actions: TaskActions & { board: TeamTaskBoard };
  page: { kind: "run" | "rule"; task: TeamTaskItem };
}) {
  const { connection } = useContext(TaskScope)!;
  const { teamId, userId } = a.board;
  const t = page.task;
  const rules = page.kind === "rule";
  const [action, setAction] = useState("agent");
  const [outputTitle, title] = useState("");
  const [message, setMessage] = useState("");
  const [definitionId, select] = useState("");
  const [trigger, setTrigger] = useState<TeamTaskRule["trigger"]>("done");
  const [expiresAt, expire] = useState("");
  const verify = trigger === "verified_output";
  const [busy, setBusy] = useState(false);
  const [receipt, saved] = useState<{ runId: string; conversationId: string } | null>(null);
  const request = useRef(crypto.randomUUID());
  const submitLock = useRef(false);
  const toast = useAppToast();
  const inventory = useQuery({
    queryKey: ["task-agents", connectionQueryScope(connection), teamId, userId],
    queryFn: ({ signal }) => api.hostedSavedWork(connection!, signal),
    retry: false,
    enabled: !verify && action === "agent",
  });
  useErrorToast(inventory.error?.message);
  const agents =
    inventory.data?.definitions.filter((d) => {
      if (d.teamId !== teamId) return false;
      // Device grants are attached to enabled schedules and cannot run manually.
      if (d.runTarget === "device") return rules && d.schedules.some((schedule) => schedule.enabled);
      return d.runTarget === "cloud" && d.canRunNow !== false;
    }) ?? [];
  const agent = agents.find((d) => d.id === definitionId);
  async function submit() {
    if (!connection || submitLock.current || (!verify && !agent && action === "agent")) return;
    submitLock.current = true;
    setBusy(true);
    try {
      if (rules) {
        const result = await a.save({
          action: "rule",
          taskId: t.id,
          revision: t.revision,
          trigger,
          expiresAt: new Date(expiresAt).toISOString(),
          ...(verify
            ? { outputTitle: outputTitle.trim() }
            : action === "agent"
              ? { definitionId }
              : { message: message.trim() }),
        });
        if (result) a.open({ kind: "tasks", id: t.id });
        return;
      }
      const query = new URLSearchParams({ teamId, actorId: userId });
      const run =
        receipt ??
        (await apiFetch<{ runId: string; conversationId: string }>(
          connection,
          "/v1/saved-work/definitions/" + encodeURIComponent(definitionId) + "/run?" + query,
          {
            method: "POST",
            body: JSON.stringify({
              clientRequestId: request.current,
              teamTask: { id: t.id, revision: t.revision },
            }),
          },
        ));
      saved(run);
      const result = await a.save({
        action: "update",
        taskId: t.id,
        revision: t.revision,
        links: [...t.links, { kind: "run", id: run.runId, title: agent!.name }],
      });
      if (result) {
        toast?.("Run requested. Follow its progress in Activity.", "success");
        a.open({ kind: "tasks", id: t.id });
      }
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Could not start work.", "error");
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h3>{t.title}</h3>
      <fieldset disabled={a.saving || busy}>
        {rules && (
          <>
            <DropdownSelect
              label="When"
              floating
              topLayer
              value={trigger}
              onChange={(value) => setTrigger(value as TeamTaskRule["trigger"])}
              options={[
                { value: "done", label: "When completed" },
                { value: "blocked", label: "When blocked" },
                ...(t.assigneeId === userId
                  ? [{ value: "verified_output", label: "Complete with verified output" }]
                  : []),
                ...(t.dependsOn.length ? [{ value: "ready", label: "When prerequisites are complete" }] : []),
              ]}
            />
            {!verify && (
              <DropdownSelect
                label="Action"
                floating
                topLayer
                value={action}
                onChange={setAction}
                options={[
                  { value: "agent", label: "Run an agent" },
                  ...(t.threadId ? [{ value: "message", label: "Send an approved Team Chat message" }] : []),
                ]}
              />
            )}
            <label>
              Expires at (local time)
              <input
                type="datetime-local"
                required
                value={expiresAt}
                onChange={(event) => expire(event.target.value)}
              />
            </label>
          </>
        )}
        {verify ? (
          <>
            <label>
              Required filename
              <input value={outputTitle} maxLength={240} required onChange={(e) => title(e.target.value)} />
            </label>
            <p>
              Close this task only after you attach a newly generated, verified Work file with this exact
              name. Existing files do not qualify. This does not share the file.
            </p>
          </>
        ) : action === "agent" ? (
          <>
            <DropdownSelect
              value={definitionId}
              onChange={(value) => {
                request.current = crypto.randomUUID();
                select(value);
              }}
              label="Saved Work"
              triggerContent={agent ? undefined : "Choose an agent"}
              disabled={!!receipt}
              floating
              topLayer
              searchable
              options={agents.map((d) => ({
                value: d.id,
                label: d.name,
                description: (d.runTarget === "device" ? "Desktop" : "OpenPond Cloud") + " / v" + d.version,
              }))}
            />
            {!agents.length && !inventory.isFetching && <p>No eligible saved agents in this workspace.</p>}
            {agent && (
              <>
                <div className="tt-review">
                  <strong>
                    {agent.runTarget === "device" ? "Desktop" : "OpenPond Cloud"} / {agent.modelId}
                  </strong>
                  <p className="tt-notes">{agent.prompt}</p>
                </div>
                <p>Includes this task’s title, notes and permitted link metadata.</p>
                {agent.runTarget === "device" ? (
                  <p>
                    Uses the Desktop and permissions approved for the enabled schedule. The device must
                    be available. This rule cannot switch to the cloud.
                  </p>
                ) : (
                  <p>
                    The agent runs with its configured tools and delivery settings. Model and execution
                    charges may apply. Check Activity before retrying an uncertain start.
                  </p>
                )}
              </>
            )}
            {receipt && <small>Run submitted. You can link this receipt without starting another run.</small>}
          </>
        ) : (
          <label>
            Exact message to the original task thread
            <textarea
              required
              rows={4}
              maxLength={2000}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </label>
        )}
        {rules && (
          <p>
            This authorizes one automatic action on this task before the expiry. You can cancel a waiting rule
            from task detail.
          </p>
        )}
        <button
          className="tt-primary"
          type="submit"
          disabled={verify ? !outputTitle.trim() : action === "agent" ? !agent : !message.trim()}
        >
          {rules
            ? "Authorize automation"
            : receipt
              ? "Link existing run"
              : "Run in OpenPond Cloud"}
        </button>
      </fieldset>
    </form>
  );
}
