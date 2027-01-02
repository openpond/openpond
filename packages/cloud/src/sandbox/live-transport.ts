import { LiveError, checked, opaque } from "./live-wire.js";

export type LiveConnection = {
  apiKey: string;
  teamId: string;
  baseUrl?: string;
  fetch?: typeof fetch;
};

export class LiveTransport {
  readonly teamId: string;
  #apiKey: string;
  #origin: string;
  #fetch: typeof fetch;

  constructor(options: LiveConnection) {
    const url = URL.parse(options.baseUrl ?? "https://api.openpond.ai");
    if (!url || url.username || url.password || url.search || url.hash ||
      !/^\/(v1\/?)?$/.test(url.pathname) ||
      (url.protocol !== "https:" && !(url.protocol === "http:" &&
        ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)))) {
      throw new LiveError("invalid");
    }
    this.#origin = url.origin;
    this.#apiKey = checked(opaque, options.apiKey);
    this.teamId = checked(opaque, options.teamId);
    this.#fetch = options.fetch ?? fetch;
  }

  async #request(path: string, signal: AbortSignal, body?: string, stream = false) {
    const headers = {
      ...(this.#apiKey.startsWith("opk_") ? { "openpond-api-key": this.#apiKey } : { authorization: "Bearer " + this.#apiKey }),
      "x-openpond-team-id": this.teamId,
      accept: stream ? "text/event-stream" : "application/json",
      ...(body ? { "content-type": "application/json" } : {}),
    };
    let response: Response;
    try {
      const send = this.#fetch;
      response = await send(this.#origin + "/v1/team-chat/" + path, {
        method: body ? "POST" : "GET", headers, signal, body,
        redirect: "error", cache: "no-store", credentials: "omit",
      });
    } catch {
      throw new LiveError("unavailable");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const status = response.status;
      if ([401, 403, 404, 410].includes(status)) throw new LiveError("revoked", status);
      if (status === 409) throw new LiveError("stale", status);
      if (status === 429) {
        const delay = Number(response.headers.get("retry-after")) || 5;
        throw new LiveError("rate_limit", status, Math.max(1, Math.min(600, delay)));
      }
      throw new LiveError(status >= 500 || status === 408 ? "unavailable" : "invalid", status);
    }
    if (!response.body || (stream && !response.headers.get("content-type")?.startsWith("text/event-stream"))) {
      await response.body?.cancel().catch(() => {});
      throw new LiveError("protocol");
    }
    return response.body;
  }

  async read(query: URLSearchParams | null, signal?: AbortSignal, data?: object): Promise<unknown> {
    const timeout = AbortSignal.timeout(30_000);
    const body = data && JSON.stringify({ live: "v1", teamId: this.teamId, ...data });
    if (body && Buffer.byteLength(body) > 64 * 1024) throw new LiveError("invalid");
    const stream = await this.#request(query ? "events?" + query : "events",
      signal ? AbortSignal.any([timeout, signal]) : timeout, body);
    const reader = stream.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let total = 0;
    let raw = "";
    try {
      for (;;) {
        const chunk = await reader.read().catch(() => { throw new LiveError("unavailable"); });
        if (chunk.done) break;
        total += chunk.value.length;
        if (total > 4 * 1024 * 1024) throw new LiveError("protocol");
        raw += decoder.decode(chunk.value, { stream: true });
      }
      return JSON.parse(raw + decoder.decode());
    } catch (error) {
      if (error instanceof LiveError) throw error;
      throw new LiveError("protocol");
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  // Subscribe before fetching a snapshot. A bounded timer also rechecks access
  // when no signal was sent. Only one stream read can be outstanding.
  async *signals(signal: AbortSignal): AsyncGenerator<void> {
    const stalled = new AbortController();
    const timer = setTimeout(() => stalled.abort(), 45_000);
    timer.unref();
    try {
      const input = await this.#request("updates?" + new URLSearchParams({ teamId: this.teamId }),
        AbortSignal.any([signal, stalled.signal]), undefined, true);
      const reader = input.pipeThrough(new TextDecoderStream()).getReader();
      let ready = false;
      let buffered = "";
      let next = reader.read();
      let last = Date.now();
      try {
        while (!signal.aborted) {
          let wake: ReturnType<typeof setTimeout> | undefined;
          const item = await Promise.race([
            next,
            new Promise<null>((resolve) => {
              wake = setTimeout(() => resolve(null), Math.max(0, 19_000 - (Date.now() - last)));
            }),
          ]).finally(() => clearTimeout(wake));
          let dirty = false;
          if (item === null) {
            dirty = true;
          } else {
            if (item.done) break;
            buffered += item.value;
            if (buffered.length > 65_536) throw new LiveError("protocol");
            const lines = buffered.split("\n");
            buffered = lines.pop()!;
            for (const line of lines) {
              if (!line.startsWith("data:")) continue;
              let type: unknown;
              try { type = JSON.parse(line.slice(5))?.type; } catch { throw new LiveError("protocol"); }
              if (type === "ready") ready = true;
              if (["ready", "chat.updated", "tasks.updated", "connections.updated", "policy.updated"].includes(String(type)))
                dirty = true;
            }
            if (ready) timer.refresh();
            next = reader.read();
          }
          // Account for a rejected read while the downstream consumer is busy.
          void next.catch(() => {});
          if (dirty) {
            last = Date.now();
            if (ready) yield;
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    } catch (error) {
      if (error instanceof LiveError) throw error;
      throw new LiveError("unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
}
