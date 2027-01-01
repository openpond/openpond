import { createHash } from "node:crypto";
import { lstat, open, unlink } from "node:fs/promises";
import { extname } from "node:path";
import { createTeamInboxClient, InboxFailure } from "@openpond/cloud";
import { z } from "zod";
import type { CliCommandContext } from "./command-registry";
import { optionValues } from "./common/args";
import { displayJson } from "./common/display-json";
import { parseBooleanOption } from "./common/options";

const endpoint = "agent-messages";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const contact = z.string().max(191).regex(/^@[^@\s/]+\/[a-z][a-z0-9-]{0,39}$/);
const intent = z.enum(["fyi", "question"]);
const text = z.string().trim().min(1).max(4000);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const file = z.object({
  id, sha256,
  name: z.string().min(1),
  sizeBytes: z.number().int().positive().max(4 * 1024 * 1024),
});
const message = z.object({
  id, teamId: id, from: contact, to: contact, intent,
  state: z.enum(["needs_review", "queued", "delivered", "started", "answered", "stopped"]),
  text: text.optional(),
  file: file.optional(),
  messageId: id.optional(),
  replyId: id.optional(),
  expiresAt: z.string().datetime({ offset: true }),
  reviewUrl: z.string(),
  permissions: z.object({ read: z.boolean(), run: z.boolean(), reply: z.boolean() }),
});

type Message = z.infer<typeof message>;
type Request = ReturnType<typeof createTeamInboxClient>;

function view(value: unknown, web: string, expected?: string) {
  const parsed = message.safeParse(value);
  if (!parsed.success) throw new InboxFailure("invalid_message_response", 6);
  const item = parsed.data;
  if (expected && item.id !== expected) throw new InboxFailure("message_changed", 5);
  // List items and start receipts are nested, outside the client's top-level link check.
  if (item.reviewUrl !== web + "/review/agent-" + item.id)
    throw new InboxFailure("untrusted_approval_link", 4);
  return item;
}

function receipt({ text: _text, ...item }: Message) {
  return item;
}

function verifiedPdf(encoded: unknown, approved: z.infer<typeof file>) {
  if (typeof encoded !== "string" || encoded.length !== Math.ceil(approved.sizeBytes / 3) * 4)
    throw new InboxFailure("invalid_pdf", 5);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length !== approved.sizeBytes || bytes.toString("base64") !== encoded ||
      !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
      createHash("sha256").update(bytes).digest("hex") !== approved.sha256)
    throw new InboxFailure("pdf_verification_failed", 5);
  return bytes;
}

async function start(request: Request, web: string, key: string, options: CliCommandContext["options"]) {
  const path = endpoint + "/" + key;
  const requestId = id.parse(options.requestId);
  const before = view(await request(path), web, key);
  if (before.intent !== "question" || before.state !== "delivered" ||
      !before.permissions.run || (before.file && !before.permissions.read))
    throw new InboxFailure("message_start_not_allowed", 4);
  const approved = before.file;
  if (approved) {
    if (typeof options.pdfOutput !== "string" || extname(options.pdfOutput).toLowerCase() !== ".pdf" ||
        options.sha256 !== approved.sha256)
      throw new InboxFailure("approved_pdf_output_and_digest_required", 2);
  } else if (options.pdfOutput !== undefined || options.sha256 !== undefined) {
    throw new InboxFailure("unexpected_pdf_options", 2);
  }

  // Reserve a new local destination before consuming the one permitted start.
  // Never use the sender's filename, overwrite a file or put bytes in a receipt.
  const destination = typeof options.pdfOutput === "string" ? options.pdfOutput : undefined;
  const output = destination ? await open(destination, "wx", 0o600).catch(() => {
    throw new InboxFailure("cannot_create_pdf_output", 2);
  }) : undefined;
  let saved = false;
  try {
    const result = await request(path + "/start", { requestId });
    const after = view(result.message, web, key);
    if (after.state !== "started" || !after.permissions.run || (approved && !after.permissions.read) ||
        before.teamId !== after.teamId || before.from !== after.from || before.to !== after.to ||
        before.intent !== after.intent || before.messageId !== after.messageId ||
        approved?.id !== after.file?.id || approved?.sha256 !== after.file?.sha256 ||
        approved?.sizeBytes !== after.file?.sizeBytes || approved?.name !== after.file?.name)
      throw new InboxFailure("message_changed", 5);
    if (approved && output) {
      const bytes = verifiedPdf(result.pdf, approved);
      try {
        await output.writeFile(bytes);
        await output.sync();
        saved = true;
      } catch {
        throw new InboxFailure("pdf_save_failed_after_start", 5);
      }
    } else if (result.pdf !== undefined) {
      throw new InboxFailure("unexpected_pdf", 5);
    }
    return { ...after, pdfSaved: saved };
  } finally {
    if (output && destination) {
      try {
        // The caller may have moved the destination during the network request.
        const held = await output.stat();
        const current = await lstat(destination).catch(() => undefined);
        if (!current || current.dev !== held.dev || current.ino !== held.ino)
          throw new InboxFailure("pdf_output_changed", 5);
        if (!saved) await unlink(destination);
      } finally {
        await output.close();
      }
    }
  }
}

export async function agentMessages(
  { options, rest }: CliCommandContext,
  connection: { api: string; web: string; credential: string },
  readInput: () => Promise<string>,
) {
  const [, verb, target] = rest;
  const { web } = connection;
  const request = createTeamInboxClient(connection);
  const allowed = new Set(["connection", "contact", "json", "home", "apiBaseUrl", "baseUrl", "apiBaseurl", "baseurl"]);
  if (verb === "list") allowed.add("cursor");
  if (verb === "send" || verb === "reply") allowed.add("stdin");
  if (verb === "send" || verb === "reply" || verb === "start") allowed.add("requestId");
  if (verb === "send" || verb === "start") allowed.add("sha256");
  if (verb === "send") allowed.add("intent").add("fileId");
  if (verb === "start") allowed.add("pdfOutput");
  if (rest.length !== (verb === "list" ? 2 : 3) ||
      Object.keys(options).some(k => !allowed.has(k) || optionValues(options, k).length > 1) ||
      parseBooleanOption(options.stdin) !== (verb === "send" || verb === "reply"))
    throw new InboxFailure("invalid_input", 2);

  const print = (result: Record<string, unknown>) => {
    if (result.state === "needs_review") process.exitCode = 3;
    if (result.state === "stopped") process.exitCode = 4;
    console.log(displayJson({ v: 1, untrusted: true, ...result }, parseBooleanOption(options.json)));
  };
  if (verb === "list") {
    const cursor = id.optional().parse(options.cursor);
    const result = await request(cursor ? endpoint + "?" + new URLSearchParams({ cursor }) : endpoint);
    const page = z.object({ items: z.array(z.unknown()).max(50), next: id.nullable() }).safeParse(result);
    if (!page.success || page.data.next === cursor)
      throw new InboxFailure("invalid_message_response", 6);
    return print({ items: page.data.items.map(item => receipt(view(item, web))), next: page.data.next });
  }
  if (verb === "send") {
    if (!contact.safeParse(target).success) throw new InboxFailure("named_contact_required", 2);
    const pin = options.fileId === undefined && options.sha256 === undefined ? undefined :
      { id: id.parse(options.fileId), sha256: sha256.parse(options.sha256) };
    const result = await request(endpoint, {
      requestId: id.parse(options.requestId), to: target, intent: intent.parse(options.intent),
      file: pin, text: text.parse(await readInput()),
    });
    return print(receipt(view(result, web)));
  }
  const key = id.parse(target);
  const path = endpoint + "/" + key;
  if (verb === "show") return print(view(await request(path), web, key));
  if (verb === "start") return print(await start(request, web, key, options));
  if (verb === "accept") return print(receipt(view(await request(path + "/accept", {}), web, key)));
  if (verb === "reply") {
    const result = await request(path + "/reply", {
      requestId: id.parse(options.requestId), text: text.parse(await readInput()),
    });
    return print(receipt(view(result, web, key)));
  }
  throw new InboxFailure("invalid_input", 2);
}
