import type { z } from "zod";
import { LiveTransport, type LiveConnection } from "./live-transport.js";
import {
  LiveError, checked, detail, grant, inspect, liveCommand, livePage, liveQuery,
  milestone, receipt, unwatch, watch,
  type LiveCommand, type LiveDetail, type LiveInspection, type LiveMilestone, type LivePage,
  type LiveQuery, type LiveReceipt, type LiveUpdate, type LiveWatch,
} from "./live-wire.js";

export { LiveError, liveModes } from "./live-wire.js";
export type {
  LiveCommand, LiveDetail, LiveEvent, LiveInspection, LiveMilestone, LivePage, LiveQuery,
  LiveQuestion, LiveReceipt, LiveUpdate, LiveWatch,
} from "./live-wire.js";
export type { LiveConnection } from "./live-transport.js";

export type LiveSubscription = {
  signal?: AbortSignal;
  onStatus?: (state: "connected" | "reconnecting") => void;
};

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    if (signal.aborted) done();
    else signal.addEventListener("abort", done, { once: true });
  });
}

/** One fixed account and workspace. No delivery pickup, read mark or implicit command. */
export class OpenPondLiveClient {
  #transport: LiveTransport;

  constructor(connection: LiveConnection) {
    this.#transport = new LiveTransport(connection);
  }

  get teamId() {
    return this.#transport.teamId;
  }

  async #read<S extends z.ZodType<{ teamId: string }>>(
    schema: S, query: URLSearchParams | null, signal?: AbortSignal, body?: object,
  ): Promise<z.output<S>> {
    const parsed = schema.safeParse(await this.#transport.read(query, signal, body));
    if (!parsed.success || parsed.data.teamId !== this.teamId) throw new LiveError("protocol");
    return parsed.data;
  }

  async page(input: LiveQuery = {}, signal?: AbortSignal): Promise<LivePage> {
    const options = checked(liveQuery, input);
    const query = new URLSearchParams({ live: "v1", teamId: this.teamId });
    for (const [key, value] of Object.entries(options)) {
      if (value !== undefined && value !== false) query.set(key, value === true ? "1" : value);
    }
    const page = await this.#read(livePage, query, signal);
    if (page.hasMore && page.cursor === options.after) throw new LiveError("protocol");
    for (const { event } of page.records) {
      if (event.scope !== this.teamId || (!options.content && event.payload !== undefined))
        throw new LiveError("protocol");
    }
    return page;
  }

  /** In snapshot mode each wake replaces the visible set, including retractions. */
  async *pages(input: LiveQuery = {}, options: LiveSubscription & { snapshots?: boolean } = {}) {
    const query = checked(liveQuery, input);
    const signal = options.signal ?? new AbortController().signal;
    let after = query.after;
    let delay = 500;
    while (!signal.aborted) {
      let retryAfter = 0;
      const connection = new AbortController();
      const current = AbortSignal.any([signal, connection.signal]);
      try {
        let connected = false;
        for await (const _ of this.#transport.signals(current)) {
          if (options.snapshots) after = undefined;
          for (;;) {
            const page = await this.page({ ...query, after }, current);
            if (current.aborted) return;
            if (!connected) options.onStatus?.("connected");
            connected = true;
            delay = 500;
            yield page;
            after = page.cursor;
            if (!page.hasMore || signal.aborted) break;
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof LiveError) || !["unavailable", "rate_limit"].includes(error.code)) throw error;
        retryAfter = error.retryAfter * 1000;
      } finally {
        connection.abort();
      }
      if (signal.aborted) return;
      options.onStatus?.("reconnecting");
      await pause(Math.max(delay, retryAfter), signal);
      delay = Math.min(15_000, delay * 2);
    }
  }

  /** Save each cursor after successfully handling its record. On resync discard cached data. */
  async *subscribe(input: LiveQuery = {}, options: LiveSubscription = {}): AsyncGenerator<LiveUpdate> {
    const seen = new Set<string>();
    for await (const page of this.pages(input, options)) {
      if (page.resync) {
        seen.clear();
        yield { resync: true };
      }
      for (const record of page.records) {
        if (options.signal?.aborted) return;
        if (seen.has(record.event.id)) continue;
        seen.add(record.event.id);
        if (seen.size > 4096) seen.delete(seen.values().next().value!);
        yield record;
      }
    }
  }

  async command(input: LiveCommand, signal?: AbortSignal): Promise<LiveReceipt> {
    return this.#read(receipt, null, signal, checked(liveCommand, input));
  }

  async inspect(input: LiveInspection, signal?: AbortSignal): Promise<LiveDetail> {
    const data = await this.#read(detail, null, signal, checked(inspect, input));
    if (input.action === "view" ? data.view === undefined || data.questions !== undefined
      : !data.questions || data.view !== undefined) throw new LiveError("protocol");
    return data;
  }

  async publish(input: LiveMilestone, signal?: AbortSignal): Promise<LiveReceipt> {
    const result = await this.#read(receipt, null, signal, { ...checked(milestone, input), action: "publish" });
    if (result.status !== "sent") throw new LiveError("protocol");
    return result;
  }

  async watch(input: { requestId: string }, signal?: AbortSignal): Promise<LiveWatch> {
    return this.#read(grant, null, signal, { ...checked(watch, input), action: "watch" });
  }

  pauseWatch(input: { requestId: string; thread: string }, signal?: AbortSignal) {
    return this.#change("pauseWatch", input, signal);
  }

  resumeWatch(input: { requestId: string; thread: string }, signal?: AbortSignal) {
    return this.#change("resumeWatch", input, signal);
  }

  unwatch(input: { requestId: string; thread: string }, signal?: AbortSignal) {
    return this.#change("unwatch", input, signal);
  }

  async #change(action: "pauseWatch" | "resumeWatch" | "unwatch",
    input: { requestId: string; thread: string }, signal?: AbortSignal): Promise<LiveWatch> {
    const result = await this.#read(grant, null, signal, { ...checked(unwatch, input), action });
    const status = action === "pauseWatch" ? "paused" : action === "resumeWatch" ? "watching" : "stopped";
    if (result.status !== status || input.thread !== result.thread) throw new LiveError("protocol");
    return result;
  }
}
