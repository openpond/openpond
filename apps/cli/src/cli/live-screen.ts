import type { LiveCommand, LiveDetail, LiveEvent } from "@openpond/cloud";
import { displayJson } from "./common/display-json";

export type Draft = {
  action: LiveCommand["action"];
  text: string;
  answers: string[][];
  question: number;
  form?: string;
  retry?: { body: string; requestId: string };
};

export type Screen = {
  team: string;
  mode: string;
  web: string | null;
  connected: boolean;
  busy: boolean;
  message: string;
  seenAt?: string;
  items: LiveEvent[];
  index: number;
  expanded: boolean;
  stale: boolean;
  pending: number;
  detail?: LiveDetail;
  local?: { id: string; title: string };
  draft?: Draft;
  offset: number;
};

const title = { reply: "Reply", steer: "Steer", stop: "Stop", answer: "Answer" };
function time(at: string) {
  return new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
function summary(item: LiveEvent) {
  const p = item.payload;
  return time(item.at) + "  " + (p?.author || item.actor) + "  " +
    (p?.destination || item.thread) + "  " + (p?.summary || item.type);
}

// Escape terminal controls, bidi markers and embedded newlines even in titles,
// ids and pasted drafts. Only the renderer emits terminal control sequences.
function plain(text: string) {
  return displayJson(text, true).slice(1, -1).replace(/\\"/g, '"');
}
function width(c: string) {
  return c.codePointAt(0)! > 255 ? 2 : 1;
}
function truncate(text: string, cols: number, tail = false) {
  const input = Array.from(plain(text));
  if (tail) input.reverse();
  const output = [];
  let remaining = cols;
  for (const c of input) {
    remaining -= width(c);
    if (remaining < 0) break;
    output.push(c);
  }
  if (remaining < 0) {
    output.splice(-2);
    output.push("…");
  }
  return (tail ? output.reverse() : output).join("");
}

export function canLocate(item: LiveEvent) {
  return item.source === "local" && item.type === "agent.question" && item.actions.includes("open") &&
    !!item.agent && !!item.owner && item.thread === "device:" + item.agent && item.id === item.thread + ":" + item.revision;
}

function expandedLines(screen: Screen, item: LiveEvent) {
  const p = item.payload;
  const lines = [p?.summary || item.type];
  if (p?.body && p.body !== p.summary) lines.push(p.body);
  if (p?.participants?.length) lines.push("With " + p.participants.join(", "));
  if (item.type === "agent.question" && item.source === "chat" && item.actions.includes("reply"))
    lines.push("Your channel reply closes this request for the agent.");
  if (p?.status) lines.push("Status " + p.status);
  if (p?.file) lines.push("File " + p.file.name);
  if (item.source !== "local" && p?.url && (item.actions.includes("open") || item.actions.includes("review"))) {
    lines.push((item.actions.includes("review") ? "Open review " : "Open ") + (screen.web ?? "") + p.url);
  }
  if (item.type === "agent.question" && item.source === "local") {
    if (screen.local && screen.connected && !screen.stale) {
      lines.push("On this computer, open OpenPond Desktop and select " + (screen.local.title || "Untitled thread"),
        "Local thread /chat/" + screen.local.id);
    } else {
      lines.push("On the computer that started this watch, open the thread in OpenPond or return to the original " +
        (item.actor === "codex" ? "Codex" : "Claude Code") + " session.");
    }
  }
  if (screen.detail?.view) lines.push(screen.detail.view);
  const questions = screen.detail?.questions ?? p?.questions;
  if (questions?.length) {
    const current = screen.draft?.action === "answer" ? screen.draft.question : undefined;
    questions.forEach((q, index) => {
      if (current !== undefined && current < questions.length && current !== index) return;
      lines.push("Question " + (index + 1) + " of " + questions.length + "  " + q.prompt);
      q.options.forEach((option, i) => lines.push("[" + (i + 1) + "] " + option));
      if (screen.draft?.answers[index]) lines.push("Selected " + screen.draft.answers[index]!.join(", "));
      if (index === current) {
        if (q.options.length) lines.push(q.multiple ? "Enter option numbers separated by commas." : "Enter one option number.");
        if (q.allowOther) lines.push(q.options.length ? "Or type Other followed by a space and your answer." : "Type your answer.");
      }
    });
  }
  return lines;
}

export function renderLive(screen: Screen) {
  const columns = Math.max(8, (process.stdout.columns || 80) - 1);
  const rows = Math.max(6, (process.stdout.rows || 24) - 1);
  const lines = [truncate("Live   " + (screen.connected ? "Connected" : screen.seenAt ? "Offline" : "Connecting")
    + "   " + screen.team + "   " + screen.mode, columns)];
  const item = screen.items[screen.index];
  const draft = screen.draft;
  const space = rows - 4;
  if (!item) lines.push(screen.connected ? "No matching activity." : "Waiting for an authorized snapshot.");
  else if (!screen.expanded) {
    const start = Math.max(0, Math.min(screen.index - Math.floor(space / 2), screen.items.length - space));
    screen.items.slice(start, start + space).forEach((entry, i) =>
      lines.push(truncate((start + i === screen.index ? "> " : "  ") + summary(entry), columns)));
  } else {
    const content: string[] = [];
    for (const value of expandedLines(screen, item)) {
      let line = "";
      let left = columns;
      for (const c of plain(value)) {
        if (width(c) > left) {
          content.push(line);
          line = "";
          left = columns;
        }
        line += c;
        left -= width(c);
      }
      content.push(line);
    }
    lines.push(truncate("> " + (item.payload?.destination || item.thread) + "   " +
      (item.payload?.author || item.actor) + "   " + time(item.at), columns));
    const available = Math.max(1, space - (draft ? 3 : 1));
    screen.offset = Math.max(0, Math.min(screen.offset, content.length - available));
    lines.push(...content.slice(screen.offset, screen.offset + available));
    if (draft) {
      lines.push(truncate(title[draft.action] + " → " + (item.payload?.destination || item.thread) +
        "   " + (item.payload?.author || item.actor), columns));
      lines.push(truncate("> " + draft.text, columns, true));
    }
  }
  const notice = screen.stale
    ? (draft ? "Target changed. Draft retained. Sending disabled." : "Target changed. Return to the list.")
    : screen.busy ? "Checking the selected item…" : screen.message;
  lines.push(truncate(notice, columns));
  const newest = screen.pending ? screen.pending + " new updates   " : "";
  if (!screen.connected && screen.seenAt) lines.push(truncate("Last confirmed " + screen.seenAt + "   Reconnecting…", columns));
  else if (screen.expanded && item && !draft && !screen.stale) {
    const choices = [
      canLocate(item) && "O Find local thread",
      item.actions.includes("reply") && (item.type === "agent.question" && item.source === "chat" ? "R Take over in channel" : "R Reply"),
      item.actions.includes("answer") && "A Answer",
      item.actions.includes("steer") && "S Steer",
      item.actions.includes("stop") && "X Stop",
      item.actions.includes("view") && "V View",
    ].filter(Boolean);
    lines.push(truncate(newest + choices.join("    "), columns));
  } else lines.push(truncate(newest + (draft && draft.action === "answer" &&
    draft.question < (screen.detail?.questions ?? item?.payload?.questions ?? []).length
    ? "Enter Next question" : ""), columns));
  const action = draft?.action === "answer"
    ? (!screen.detail?.questions && !item?.payload?.questions ? "Refresh questions" :
      draft.question < (screen.detail?.questions ?? item?.payload?.questions ?? []).length ? "Continue" : "Send answers")
    : draft?.action === "stop" ? "Confirm stop" : draft?.action === "steer" ? "Send guidance" : "Send reply";
  const help = !screen.expanded ? "↑ ↓ Select    Enter Expand    F Filter    Q Quit" :
    (draft ? (screen.connected && !screen.stale ? "Enter " + action + "    " : "") + "Esc Cancel" :
      "↑ ↓ Scroll    Esc Collapse    Q Quit");
  lines.push(truncate(help, columns));
  process.stdout.write("\x1b[H\x1b[2J" + lines.join("\r\n"));
}
