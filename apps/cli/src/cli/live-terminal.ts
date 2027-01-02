import { randomUUID } from "node:crypto";
import { emitKeypressEvents, type Key } from "node:readline";
import {
  LiveError, liveModes, type LiveCommand, type LiveEvent, type LiveQuery,
  type LiveQuestion, type OpenPondLiveClient,
} from "@openpond/cloud";
import { canLocate, renderLive, type Screen } from "./live-screen";

function canReadQuestions(event: LiveEvent) {
  return event.actions.includes("questions") || event.actions.includes("answer");
}

function sameTarget(a: LiveEvent, b: LiveEvent) {
  return a.id === b.id && a.thread === b.thread && a.ref === b.ref &&
    a.revision === b.revision && a.scope === b.scope && a.actor === b.actor;
}

// Snapshots are oldest first. Only the interactive list folds progress;
// keep the full snapshot to revalidate an expanded target independently.
function visibleRows(items: LiveEvent[]) {
  const latest = new Map<string, LiveEvent>();
  for (const item of items) if (item.type === "agent.progress") latest.set(item.thread, item);
  return items.filter(item => item.type !== "agent.progress" || latest.get(item.thread) === item);
}

function answer(question: LiveQuestion, value: string): string[] | undefined {
  const text = value.trim();
  if (!text) return;
  if (!question.options.length) return question.allowOther ? [text] : undefined;
  if (question.allowOther && /^other\s+\S/i.test(text)) return [text.slice(6).trim()];
  const choices = text.split(",").map((v) => v.trim());
  if (!question.multiple && choices.length > 1) return;
  if (!choices.every((v) => /^[1-9]\d*$/.test(v) && Number(v) <= question.options.length)) return;
  if (new Set(choices).size !== choices.length) return;
  return choices.map((v) => question.options[Number(v) - 1]!);
}

export async function runTerminal(
  client: OpenPondLiveClient, query: LiveQuery, team: string,
  account: { baseUrl: string | null; apiOrigin: string; handle: string },
) {
  const { baseUrl } = account;
  const web = baseUrl && URL.parse(baseUrl);
  const screen: Screen = {
    team, mode: query.mode ?? "all", web: web && web.protocol === "https:" ? web.origin : null,
    connected: false, busy: false, message: "", items: [], index: 0, expanded: false,
    stale: false, pending: 0, offset: 0,
  };
  const modes = ["all", ...liveModes] as const;
  let latest: LiveEvent[] = [];
  let scope = new AbortController();
  let done!: () => void;
  const closed = new Promise<void>((resolve) => { done = resolve; });
  let failure: Error | undefined;
  function finish(error?: Error) {
    failure ??= error;
    scope.abort();
    done();
  }
  const stop = () => finish();
  const draw = () => {
    if (!scope.signal.aborted) renderLive(screen);
  };
  const current = () => screen.items[screen.index];

  function refresh(items: LiveEvent[], online = true) {
    const old = current();
    latest = items;
    const rows = visibleRows(items);
    if (screen.expanded && old) {
      const ids = new Set(screen.items.map((item) => item.id));
      screen.pending = rows.filter((item) => !ids.has(item.id)).length;
      const replacement = items.find((item) => sameTarget(old, item));
      if (!replacement || (screen.draft && !replacement.actions.includes(screen.draft.action))) {
        screen.stale = true;
        screen.detail = undefined;
        screen.local = undefined;
        screen.items[screen.index] = { ...old, actions: [], payload: undefined };
      } else if (!screen.stale) {
        if (!canLocate(replacement)) screen.local = undefined;
        if ((screen.detail?.view && !replacement.actions.includes("view")) ||
          (screen.detail?.questions && !canReadQuestions(replacement))) screen.detail = undefined;
        screen.items[screen.index] = replacement;
      }
    } else {
      screen.items = rows;
      const index = old ? rows.findIndex(entry => sameTarget(entry, old) ||
        (old.type === "agent.progress" && entry.type === old.type && entry.thread === old.thread)) : -1;
      screen.index = index >= 0 ? index : Math.max(0, rows.length - 1);
    }
    if (online) {
      screen.connected = true;
      screen.seenAt = new Date().toLocaleTimeString();
    }
    draw();
  }

  async function observe(signal: AbortSignal) {
    try {
      let items = new Map<string, LiveEvent>();
      for await (const page of client.pages(query, {
        signal, snapshots: true,
        onStatus: (status) => {
          if (!signal.aborted && status === "reconnecting") {
            screen.connected = false;
            screen.detail = undefined;
            screen.local = undefined;
            draw();
          }
        },
      })) {
        if (signal.aborted) break;
        if (page.resync) items.clear();
        for (const { event } of page.records) items.set(event.id, event);
        if (items.size > 2000) throw new LiveError("protocol");
        if (page.hasMore) continue;
        refresh(Array.from(items.values()));
        items = new Map();
      }
    } catch (error) {
      if (!signal.aborted) finish(error instanceof Error ? error : new LiveError("unavailable"));
    }
  }

  async function perform(fn: (signal: AbortSignal) => Promise<void>) {
    if (screen.busy || !screen.connected || screen.stale) return;
    screen.busy = true;
    screen.message = "";
    draw();
    const signal = scope.signal;
    try {
      await fn(signal);
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof LiveError) || error.code === "protocol" || error.code === "revoked") {
        finish(error instanceof LiveError ? error : new LiveError("unavailable"));
        return;
      }
      if (error.code === "stale") screen.stale = true;
      if (error.code === "unavailable") screen.connected = false;
      screen.message = error.message;
    } finally {
      screen.busy = false;
      draw();
    }
  }

  function inspect(item: LiveEvent, action: "view" | "questions") {
    void perform(async (signal) => {
      const { id, ref, thread, revision } = item;
      const detail = await client.inspect({ id, ref, thread, revision, action, requestId: randomUUID() }, signal);
      const fresh = current();
      if (!signal.aborted && screen.connected && !screen.stale && fresh && sameTarget(item, fresh) &&
        (action === "questions" ? canReadQuestions(fresh) : fresh.actions.includes("view"))) {
        if (screen.draft?.action === "answer" && screen.draft.form !== JSON.stringify(detail.questions)) {
          throw new LiveError("stale");
        }
        screen.detail = { ...screen.detail, ...detail };
        if (screen.draft) screen.message = "Reconnected. Check the question before continuing.";
      }
    });
  }

  function locate(item: LiveEvent) {
    if (!canLocate(item) || !item.agent || !item.owner) return;
    const input = {
      ownerId: item.owner, teamId: client.teamId, audience: account.apiOrigin, handle: account.handle,
      watchId: item.agent, provider: item.actor, revision: item.revision, ref: item.ref,
    };
    void perform(async (signal) => {
      screen.local = undefined;
      const { locateWatch } = await import("./watch");
      const result = await locateWatch(input, signal).catch(() => undefined);
      const fresh = current();
      if (signal.aborted || !screen.connected || screen.stale || !fresh ||
          !sameTarget(item, fresh) || !canLocate(fresh)) return;
      screen.local = result;
      screen.offset = 0;
      screen.message = result ? "" : "No matching local thread here. Return to the original computer.";
    });
  }

  function send(item: LiveEvent) {
    const draft = screen.draft;
    if (!draft) return;
    if (!screen.connected) {
      screen.message = "Wait for reconnection before sending.";
      draw();
      return;
    }
    const questions = screen.detail?.questions ?? item.payload?.questions;
    if (draft.action === "answer") {
      if (!questions && item.source === "local" && canReadQuestions(item)) {
        inspect(item, "questions");
        return;
      }
      if (!questions || draft.form !== JSON.stringify(questions)) {
        screen.message = "Reopen this question before answering.";
        draw();
        return;
      }
      if (draft.question < questions.length) {
        const value = answer(questions[draft.question]!, draft.text);
        if (!value) screen.message = "Check the available choices.";
        else {
          draft.answers.push(value);
          draft.text = "";
          draft.question++;
          screen.offset = 0;
          screen.message = draft.question === questions.length ? "Enter to send these answers." : "";
        }
        draw();
        return;
      }
    } else if (draft.action !== "stop" && !draft.text.trim()) return;
    const { id, thread, ref, revision } = item;
    const base = { id, thread, ref, revision, requestId: randomUUID() };
    const command: LiveCommand = draft.action === "answer"
      ? { ...base, action: "answer", answers: Object.fromEntries(questions!.map((q, i) => [q.id, draft.answers[i]!])) }
      : draft.action === "stop" ? { ...base, action: "stop" }
        : { ...base, action: draft.action, text: draft.text.trim() };
    const body = JSON.stringify({ ...command, requestId: undefined });
    if (draft.retry?.body === body) command.requestId = draft.retry.requestId;
    void perform(async (signal) => {
      // A stale selection must never target the next item, even after reconnect.
      let page = await client.page(query, signal);
      let fresh = page.records.find(({ event }) => sameTarget(item, event))?.event;
      while (!fresh && page.hasMore && !signal.aborted && screen.connected && !screen.stale) {
        page = await client.page({ ...query, after: page.cursor }, signal);
        if (page.resync) break;
        fresh = page.records.find(({ event }) => sameTarget(item, event))?.event;
      }
      if (!fresh?.actions.includes(command.action) || screen.stale) throw new LiveError("stale");
      if (!screen.connected || signal.aborted) return;
      draft.retry = { body, requestId: command.requestId };
      const receipt = await client.command(command, signal);
      if (signal.aborted) return;
      screen.draft = undefined;
      screen.detail = undefined;
      screen.message = "Confirmed " + receipt.status + "   " + receipt.receipt;
    });
  }

  let paste = false;
  function keypress(str: string | undefined, key: Key) {
    const name = key?.name;
    if (name === "paste-start") { paste = true; return; }
    if (name === "paste-end") { paste = false; return; }
    if (key?.ctrl && (name === "c" || name === "d")) return stop();
    if (screen.busy || scope.signal.aborted) return;
    const item = current();
    const draft = screen.draft;
    if (paste && !draft) return;
    if (!paste && name === "escape") {
      screen.draft = undefined;
      screen.message = "";
      screen.offset = 0;
      if (!draft) {
        screen.expanded = false;
        screen.stale = false;
        screen.detail = undefined;
        screen.local = undefined;
        screen.pending = 0;
        refresh(latest, false);
      }
    } else if (draft && item) {
      if (!paste && (name === "return" || name === "enter")) return send(item);
      if (!paste && name === "backspace") draft.text = Array.from(draft.text).slice(0, -1).join("");
      else if (name === "down" || name === "up") screen.offset += name === "down" ? 1 : -1;
      else if (str && draft.action !== "stop" && !/[\p{Cc}]/u.test(str) &&
        draft.text.length + str.length <= 4000) draft.text += str;
    } else if (name === "q") return stop();
    else if (!screen.expanded && name === "f") {
      scope.abort();
      scope = new AbortController();
      const mode = modes[(modes.indexOf(query.mode ?? "all") + 1) % modes.length]!;
      query = { ...query, mode: mode === "all" ? undefined : mode };
      screen.mode = mode;
      screen.connected = false;
      screen.message = "";
      screen.items = latest = [];
      screen.seenAt = undefined;
      void observe(scope.signal);
    } else if (item && (name === "up" || name === "down")) {
      const delta = name === "up" ? -1 : 1;
      if (screen.expanded) screen.offset += delta;
      else screen.index = Math.max(0, Math.min(screen.items.length - 1, screen.index + delta));
    } else if (item && !screen.expanded && (name === "return" || name === "enter")) {
      screen.expanded = true;
      screen.message = "";
      if (item.source === "local" && canReadQuestions(item)) inspect(item, "questions");
    } else if (item && screen.expanded && !screen.stale && screen.connected) {
      if (name === "o") locate(item);
      if (name === "v" && item.actions.includes("view")) inspect(item, "view");
      const action = name === "a" ? "answer" : name === "r" ? "reply"
        : name === "s" ? "steer" : name === "x" ? "stop" : undefined;
      if (action && item.actions.includes(action)) {
        const questions = screen.detail?.questions ?? item.payload?.questions;
        if (action === "answer" && !questions?.length) {
          if (item.source === "local") inspect(item, "questions");
          else screen.message = "Open the original item to answer.";
        } else {
          screen.draft = { action, text: "", answers: [], question: 0, form: JSON.stringify(questions) };
          screen.offset = 0;
          screen.message = action === "stop" ? "Confirm stop for this turn." : "";
        }
      }
    }
    draw();
  }

  const { stdin, stdout } = process;
  const raw = stdin.isRaw;
  emitKeypressEvents(stdin);
  try {
    stdin.setRawMode(true);
    stdout.write("\x1b[?1049h\x1b[?25l\x1b[?2004h");
    stdin.on("keypress", keypress);
    stdin.once("end", stop);
    stdout.on("resize", draw);
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    process.once("SIGHUP", stop);
    stdin.resume();
    draw();
    void observe(scope.signal);
    await closed;
  } finally {
    scope.abort();
    stdin.off("keypress", keypress);
    stdin.off("end", stop);
    stdout.off("resize", draw);
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    process.off("SIGHUP", stop);
    stdin.setRawMode(raw);
    stdin.pause();
    stdout.write("\x1b[2J\x1b[?2004l\x1b[?25h\x1b[?1049l");
  }
  if (failure) throw failure;
}
