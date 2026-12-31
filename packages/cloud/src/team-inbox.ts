import { DEFAULT_OPENPOND_API_BASE_URL, DEFAULT_OPENPOND_WEB_BASE_URL } from "./urls.js";

/** Deliberately independent of account, importer and ordinary Team Chat credentials. */
export class InboxFailure extends Error {
  constructor(
    readonly code: string,
    readonly exitCode: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
  }
}

const domain = "." + new URL(DEFAULT_OPENPOND_WEB_BASE_URL).hostname;

function isInboxSubdomain(origin: string) {
  const url = URL.parse(origin);
  return (
    url !== null &&
    url.origin === origin &&
    url.protocol === "https:" &&
    !url.port &&
    origin !== DEFAULT_OPENPOND_API_BASE_URL &&
    url.hostname.endsWith(domain) &&
    /^[a-z0-9-]+$/.test(url.hostname.slice(0, -domain.length))
  );
}

export function inboxOrigins(api: string, web: string) {
  if (api === DEFAULT_OPENPOND_API_BASE_URL && web === DEFAULT_OPENPOND_WEB_BASE_URL)
    return { api, web };

  // A command or saved hook cannot choose a different pair for an existing grant.
  if (
    api !== process.env.OPENPOND_API_URL?.replace(/\/$/, "") ||
    web !== process.env.OPENPOND_BASE_URL?.replace(/\/$/, "") ||
    api === web ||
    !isInboxSubdomain(api) ||
    !isInboxSubdomain(web)
  )
    throw new InboxFailure("invalid_origin_pair", 2);
  return { api, web };
}

export function createTeamInboxClient(input: {
  api: string;
  web: string;
  credential?: string;
}) {
  const { api, web } = inboxOrigins(input.api, input.web);
  return async (
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> => {
    if (!/^[a-z0-9-]+(?:\/[a-zA-Z0-9_-]+){0,2}(?:\?[^#]+)?$/.test(path))
      throw new InboxFailure("invalid_path", 2);
    const headers = new Headers({ accept: "application/json" });
    if (input.credential) headers.set("authorization", "Bearer " + input.credential);
    if (body !== undefined) headers.set("content-type", "application/json");
    const timeout = AbortSignal.timeout(20000);
    const res = await fetch(api + "/v1/team-inbox/" + path, {
      method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "manual",
      headers,
      cache: "no-store",
    });
    if (res.status >= 300 && res.status < 400) throw new InboxFailure("network_access_required", 4);
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || json?.v !== 1) {
      const retry = Number(res.headers.get("retry-after"));
      const code =
        typeof json?.code === "string" && /^[a-z_]{1,80}$/.test(json.code)
          ? json.code
          : "service_unavailable";
      throw new InboxFailure(
        code,
        res.status === 409
          ? 5
          : [401, 402, 403, 404, 410].includes(res.status)
            ? 4
            : [400, 413, 422].includes(res.status)
              ? 2
              : 6,
        retry > 0 ? Math.ceil(retry) : undefined,
      );
    }
    for (const key of ["verificationUrl", "reviewUrl"]) {
      const value = json[key];
      if (
        value !== undefined &&
        (typeof value !== "string" ||
          !value.startsWith(web + "/") ||
          !/^\/(connect|review)\/[a-zA-Z0-9_-]+$/.test(value.slice(web.length)))
      )
        throw new InboxFailure("untrusted_approval_link", 4);
    }
    return json;
  };
}

/** Only locally recognized events leave this parser. A stream carries no message text. */
export async function* watchTeamInbox(
  input: { api: string; web: string; credential: string },
  signal: AbortSignal,
) {
  const { api } = inboxOrigins(input.api, input.web);
  const headers = new Headers({
    accept: "text/event-stream",
    authorization: "Bearer " + input.credential,
  });
  // The server sends a heartbeat every 20 seconds. A stalled handshake or
  // silently dropped stream should reconnect before the normal renewal.
  const stalled = new AbortController();
  const timeout = setTimeout(() => stalled.abort(), 45000);
  timeout.unref();
  const response = await fetch(api + "/v1/team-inbox/updates", {
    headers,
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.any([signal, stalled.signal, AbortSignal.timeout(260000)]),
  }).catch((error) => {
    clearTimeout(timeout);
    throw error;
  });
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get("content-type")?.startsWith("text/event-stream")
  ) {
    clearTimeout(timeout);
    await response.body?.cancel();
    throw new InboxFailure(
      "watch_unavailable",
      response.status < 429 ? 4 : 6,
      Number(response.headers.get("retry-after")) || undefined,
    );
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let ready = false;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      if (buffer.length > 16384) throw new InboxFailure("invalid_event", 6);
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      // A single scan after subscription covers every invalidation in this
      // chunk, including ones sent while the broker was getting ready.
      if (!ready && lines.some((line) => line.trim() === 'data: {"type":"ready"}')) {
        ready = true;
        timeout.refresh();
        yield "ready";
      } else if (ready) {
        timeout.refresh();
        if (lines.some((line) => line.trim() === 'data: {"type":"dirty"}')) yield "dirty";
      }
    }
  } finally {
    clearTimeout(timeout);
    await reader.cancel().catch(() => {});
  }
}
