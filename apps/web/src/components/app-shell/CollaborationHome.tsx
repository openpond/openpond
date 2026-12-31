import { useState, useSyncExternalStore } from "react";
import type { ComposerDraftStore } from "../../lib/composer-draft-store";
import { useTeamTasks } from "../team-chat/TeamTasks";
import { Users, Bot, X } from "../icons";
import type { TeamTaskBoard } from "@openpond/contracts";
import "./collaboration-home.css";

export function chatSetupUrl(
  base: string | null | undefined,
  teamId: string,
  action: "invite" | "connect" | "inbox",
  decision?: string,
) {
  if (!base || !/^[\w-]{1,191}$/.test(teamId)) return;
  try {
    const url = new URL(`/chat/w/${teamId}/${action}`, base);
    if (url.protocol !== "https:" || url.username || url.password) return;
    if (decision !== undefined) {
      if (action !== "inbox" || !/^(mail|impact|wait|blocker):[\w-]{1,191}$/.test(decision)) return;
      url.pathname += "/" + decision.replace(":", "/");
    }
    return url.href;
  } catch {
    return;
  }
}
export function CollaborationHome({ base, draftStore }: {
  base: string | null;
  draftStore: ComposerDraftStore;
}) {
  const tasks = useTeamTasks();
  const board = tasks?.board;
  // Subscribe to presence only. Editing a draft should leave the composer mounted.
  const hasDraft = useSyncExternalStore(draftStore.subscribe, () =>
    draftStore.getSnapshot().length > 0 || !!draftStore.getResourceSetup(draftStore.getScopeKey()),
  );
  if (hasDraft || !board?.home || !tasks || !base) return null;
  return (
    <Home
      key={JSON.stringify([base, board.teamId, board.userId])}
      board={board}
      base={base}
      openTask={(id) => tasks.open({ kind: "tasks", id })}
    />
  );
}
function Home({
  base,
  board,
  openTask,
}: {
  base: string;
  board: TeamTaskBoard;
  openTask(id: string): void;
}) {
  const key = "chat-setup:" + JSON.stringify([base, board.teamId, board.userId]);
  const [hidden, setHidden] = useState(() => {
    try {
      return (localStorage.getItem(key) ?? "").split(",");
    } catch {
      return [];
    }
  });
  function dismiss(name: string) {
    const next = [...hidden, name];
    setHidden(next);
    try {
      localStorage.setItem(key, next.join(","));
    } catch {
      /* Remains dismissed for this view. */
    }
  }
  const home = board.home!;
  const url = (action: "invite" | "connect" | "inbox") => chatSetupUrl(base, board.teamId, action);
  if (!url("inbox")) return null;
  if (home.decisions.length)
    return (
      <section className="chat-home-decisions" aria-label="Pending decisions">
        {home.decisions.slice(0, 2).map((item) => {
          const label = (
            <>
              <span>
                {item.label}
                <small>{item.reason}</small>
              </span>
              <strong>{item.action}</strong>
            </>
          );
          return item.destination.kind === "task" ? (
            <button key={item.id} onClick={() => openTask(item.destination.id)}>
              {label}
            </button>
          ) : (
            <a
              key={item.id}
              target="_blank"
              rel="noreferrer"
              href={chatSetupUrl(base, board.teamId, "inbox", item.id)}
            >
              {label}
            </a>
          );
        })}
        <a href={url("inbox")} target="_blank" rel="noreferrer">
          View all in Inbox ({home.decisions.length})
        </a>
      </section>
    );
  return (
    <div className="chat-home-actions">
      {(["invite", "connect"] as const).map((name) => {
        if (
          hidden.includes(name) ||
          (name === "invite" ? !home.canInvite : !home.shared || home.connected)
        )
          return null;
        const title = name === "invite" ? "Invite teammates" : "Connect your tools";
        const Icon = name === "invite" ? Users : Bot;
        return (
          <div key={name}>
            <a href={url(name)} target="_blank" rel="noreferrer">
              <Icon size={16} />
              {title}
            </a>
            <button aria-label={"Dismiss " + title} type="button" onClick={() => dismiss(name)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
