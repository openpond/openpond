import { createHash, randomUUID } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { createOpenPondSandboxClient, openPondOrganizationWorkspaceKind } from "@openpond/cloud";
import {
  loadAuthenticatedOpenPondAccountContext,
  loadOpenPondAccountContext,
} from "@openpond/runtime";
import {
  ResolveApprovalRequestSchema,
  type Approval,
  type ChatAttachment,
  type RuntimeEvent,
  type TeamChatMember,
  TeamTaskBoardSchema,
  type TeamChatThread,
} from "@openpond/contracts";
import { z } from "zod";
import { OpenPondApiError } from "@openpond/cloud/api/core";
import { AccountRequestError } from "./account-public-api-client.js";
import { event, now } from "../utils.js";
import { desktopLive } from "./desktop-live.js";
import { privateSendMarker, readSessionReplies, type ReplyHistory } from "./team-replies.js";
import { taskAgentTool } from "./task-agent-tool.js";
import { previewTaskAction, teamChatRequestPayload } from "./team-chat-client.js";
import type { ModelToolDefinition, ModelToolExecutionContext } from "./model-tool-registry.js";

const identifier = z.string().trim().min(1).max(191);
const lookup = z.object({ query: z.string().trim().max(120) }).strict();
const send = z
  .object({
    destination: z.enum(["member", "channel"]),
    id: identifier,
    message: z.string().trim().max(100000),
    pdfPath: z.string().trim().max(4096).nullable(),
  })
  .strict();

const share = z
  .object({
    actorId: identifier,
    teamId: identifier,
    recipientId: identifier,
    requestId: z.string().uuid(),
    name: z.string().trim().min(1).max(240),
    message: z.string().trim().max(100000),
    contentsBase64: z
      .string()
      .min(1)
      .max(16 * 1024 * 1024),
  })
  .strict();

function pdfFile(name: string, bytes: Buffer, requestId: string): ChatAttachment {
  if (
    !/^[^/\\\p{Cc}\u202a-\u202e\u2066-\u2069]+\.pdf$/iu.test(name) ||
    name.length > 240 ||
    bytes.length > 12 * 1024 * 1024 ||
    !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
  ) {
    throw new Error("Choose a valid PDF up to 12 MiB.");
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  return {
    kind: "file",
    name,
    mediaType: "application/pdf",
    sizeBytes: bytes.length,
    contentsBase64: bytes.toString("base64"),
    id: "pdf:" + hash + ":" + requestId,
  };
}

type Attachment = { localPath?: string; name: string; mediaType: string };
async function readPdf(
  cwd: string | null,
  file: string,
  requestId: string,
  attachments: Attachment[],
) {
  // Materialized inputs can live outside the project. Only the current turn's
  // own approved input names and paths are eligible for this exception.
  const matched = attachments.filter((a) => a.localPath === file || a.name === file);
  if (matched.length > 1) throw new Error("Several attachments match. Choose one specific PDF.");
  const attached = matched[0];
  if (attached?.localPath) {
    if (!(await lstat(attached.localPath)).isFile())
      throw new Error("The attachment is unavailable.");
    return readBoundFile(attached.localPath, attached.name, requestId);
  }
  if (!cwd) throw new Error("Open the PDF preview and choose Share to select a local file.");
  const root = await realpath(cwd);
  const target = await realpath(path.resolve(cwd, file));
  const relative = path.relative(root, target);
  if (
    !relative ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative) ||
    !/\.pdf$/i.test(target)
  ) {
    throw new Error("Choose a PDF inside the current workspace.");
  }
  return readBoundFile(target, path.basename(target), requestId);
}

async function readBoundFile(target: string, name: string, requestId: string) {
  if (!(await lstat(target)).isFile()) throw new Error("Choose a regular PDF file.");
  const handle = await open(target, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 12 * 1024 * 1024)
      throw new Error("Choose a PDF up to 12 MiB.");
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count, null);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== stat.size) throw new Error("The PDF changed. Review it again.");
    return pdfFile(name, bytes.subarray(0, count), requestId);
  } finally {
    await handle.close();
  }
}

type Dependencies = {
  replyHistory?: ReplyHistory;
  tracksSession?(id:string):boolean;
  tracking?(teamId:string,userId:string):Promise<unknown>;
  authenticatedAccount?: typeof loadAuthenticatedOpenPondAccountContext;
  currentAccount?: typeof loadOpenPondAccountContext;
  defaultTeam(): Promise<string | null>;
  upsertApproval(value: Approval): Promise<void>;
  appendRuntimeEvent(value: RuntimeEvent): Promise<void>;
};
type Pending = { action: string; approval: Approval; finish: (accepted: boolean) => void };

export function createDesktopTeamMessaging(deps: Dependencies) {
  const pending = new Map<string, Pending>();
  const inputs = new Map<string, Attachment[]>();

  async function capture(forTasks = false) {
    const [account, selected] = await Promise.all([
      (deps.authenticatedAccount ?? loadAuthenticatedOpenPondAccountContext)(),
      deps.defaultTeam(),
    ]);
    const actor = account.accountState.profile;
    const token = account.token;
    if (!actor?.id || account.accountState.state !== "signed_in" || !token)
      throw new AccountRequestError(401, "team_login_required", "Sign in to OpenPond to use Team Chat.");
    const teams = (
      await createOpenPondSandboxClient({
        apiKey: token,
        baseUrl: account.apiBaseUrl,
      }).listOrganizations()
    ).filter(
      (item) => item.status === "active" && (forTasks || openPondOrganizationWorkspaceKind(item) === "shared"),
    );
    // A narrowed key or revoked membership can leave exactly one other
    // workspace. Never redirect a conversation or a private task there.
    const personal = !selected && forTasks
      ? teams.filter((item) => openPondOrganizationWorkspaceKind(item) === "personal")
      : [];
    const team = selected
      ? teams.find((item) => item.teamId === selected)
      : personal.length === 1 ? personal[0] : undefined;
    if (!team) {
      const destination = forTasks ? "a workspace for Tasks" : "a shared workspace for Team Chat";
      throw new AccountRequestError(403, "workspace_required", `Select ${destination} in Settings → Account → Workspace. Check that the current key has access.`);
    }
    const teamId = team.teamId;
    const scope = { teamId, actorId: actor.id, audience: account.apiBaseUrl };
    const client = { loadAccountContext: async () => account };
    const members = async () => {
      const result = (await teamChatRequestPayload({ type: "members", teamId }, client)) as {
        members: TeamChatMember[];
      };
      return result.members
        .filter((person) => person.userId !== actor.id && !person.blocked)
        .map(({ userId: id, name, handle }) => ({ id, name, handle }));
    };
    const channels = async () => {
      const result = (await teamChatRequestPayload({ type: "threads", teamId }, client)) as {
        threads: TeamChatThread[];
      };
      return result.threads
        .filter(
          (thread) =>
            !thread.archivedAt && (thread.kind === "general" || thread.kind === "channel"),
        )
        .map((thread) => ({ id: thread.id, name: thread.title || "General" }));
    };
    async function destination(kind: "member" | "channel", id: string) {
      if (kind === "channel") {
        const item = (await channels()).find((c) => c.id === id);
        if (item) return "Channel #" + item.name;
      } else {
        const person = (await members()).find((m) => m.id === id);
        if (person)
          return (
            "DM to " + person.name + " (" + (person.handle ? "@" + person.handle : person.id) + ")"
          );
      }
      throw new Error("This destination is unavailable. Choose another teammate or channel.");
    }
    async function check(signal?: AbortSignal) {
      const [current, selection] = await Promise.all([
        (deps.currentAccount ?? loadOpenPondAccountContext)(),
        deps.defaultTeam(),
      ]);
      if (
        selection !== selected ||
        current.apiBaseUrl !== account.apiBaseUrl ||
        current.token !== token
      ) {
        throw new AccountRequestError(403, "workspace_changed", "The account or workspace changed. Review the action again.");
      }
      signal?.throwIfAborted();
    }
    async function deliver(
      kind: "member" | "channel",
      id: string,
      body: string,
      requestId: string,
      expected: string,
      file?: ChatAttachment,
      signal?: AbortSignal,
      origin?: Pick<ModelToolExecutionContext, "session" | "turnId">,
    ) {
      if (file && kind !== "member") throw new Error("Send a PDF to one teammate.");
      if ((await destination(kind, id)) !== expected)
        throw new Error("The recipient changed. Review the send again.");
      await check(signal);
      const dm = kind === "member"
        ? (await teamChatRequestPayload({ type: "dm", teamId, otherUserId: id }, client) as {
            thread: TeamChatThread;
          }).thread
        : null;
      const threadId = dm?.id ?? id;
      const attachmentIds: string[] = [];
      if (file) {
        await check(signal);
        const uploaded = (await teamChatRequestPayload(
          { type: "attachment_upload", teamId, threadId, attachment: file },
          client,
        )) as { id: string };
        attachmentIds.push(uploaded.id);
      }
      if (dm && origin) {
        await check(signal);
        await deps.appendRuntimeEvent(await privateSendMarker(
          scope, origin.session, origin.turnId,
          { threadId, peerId: id, requestId, after: dm.lastMessageSequence },
        ));
      }
      const post = async () => {
        await check(signal);
        return (await teamChatRequestPayload(
          {
            type: "message_send",
            teamId,
            threadId,
            body,
            clientRequestId: requestId,
            attachmentIds,
          },
          client,
        )) as { id: string };
      };
      // If the response is lost, reuse the already uploaded attachment and identical request.
      const message = await post().catch(async (error) => {
        if (!(error instanceof TypeError) || signal?.aborted) throw error;
        return post();
      });
      return { sent: true, teamId, threadId, messageId: message.id, destination: expected };
    }
    return {
      ...scope,
      client, check,
      members,
      channels,
      destination,
      deliver,
      label: (actor.name || actor.handle || actor.id) + " in " + team.displayName,
    };
  }

  async function resolveApproval(id: string, payload: unknown) {
    const entry = pending.get(id);
    if (!entry) return null;
    const { decision } = ResolveApprovalRequestSchema.parse(payload);
    pending.delete(id);
    const accepted = decision === "accept";
    const approval: Approval = { ...entry.approval, status: accepted ? "accepted" : "declined" };
    try {
      await deps.upsertApproval(approval);
      await deps.appendRuntimeEvent(
        event({
          sessionId: approval.sessionId,
          turnId: approval.turnId ?? undefined,
          name: "approval.resolved",
          source: "server",
          action: entry.action,
          status: accepted ? "completed" : "failed",
          output: approval.title,
          data: { approvalId: id, decision, status: approval.status },
        }),
      );
      entry.finish(accepted);
    } catch (error) {
      entry.finish(false);
      throw error;
    }
    return approval;
  }

  async function confirm(ctx: ModelToolExecutionContext, title: string, detail: string, action = "send_team_message") {
    const { signal, session, turnId } = ctx;
    signal.throwIfAborted();
    const id = "approval_" + randomUUID();
    const approval: Approval = {
      id,
      sessionId: session.id,
      turnId,
      providerRequestId: (action === "send_team_message" ? "team-message:" : "team-task:") + ctx.callId,
      kind: "permissions",
      title,
      detail,
      status: "pending",
      createdAt: now(),
    };
    let finish!: (value: boolean) => void;
    const decision = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    pending.set(id, { action, approval, finish });
    const cancel = () => {
      void resolveApproval(id, { decision: "decline" }).catch(() => finish(false));
    };
    try {
      await deps.upsertApproval(approval);
      await deps.appendRuntimeEvent(
        event({
          sessionId: session.id,
          turnId,
          name: "approval.requested",
          source: "server",
          action,
          appId: session.appId,
          status: "pending",
          output: title,
          data: approval,
        }),
      );
      signal.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(cancel, 5 * 60_000);
      if (signal.aborted) cancel();
      try {
        return await decision;
      } finally {
        clearTimeout(timer);
      }
    } finally {
      pending.delete(id);
      signal.removeEventListener("abort", cancel);
    }
  }

  async function run(name: string, ctx: ModelToolExecutionContext) {
    if (!eligible(ctx.session))
      throw new Error("Team messaging requires an interactive Desktop conversation.");
    const active = await capture();
    if (ctx.session.cloudTeamId && ctx.session.cloudTeamId !== active.teamId)
      throw new Error("Select the conversation’s workspace in Settings → Account → Workspace first.");
    if (name === "search_team_members") {
      const query = lookup.parse(ctx.args).query.toLowerCase().replace(/^@/, "");
      return {
        members: (await active.members())
          .filter((m) => (m.name + " " + (m.handle ?? "")).toLowerCase().includes(query))
          .slice(0, 40),
      };
    }
    if (name === "list_team_channels") return { channels: await active.channels() };
    const { destination: kind, id, message, pdfPath } = send.parse(ctx.args);
    if (!message && !pdfPath) throw new Error("Enter a message or choose a PDF.");
    if (pdfPath && kind !== "member") throw new Error("PDF delivery requires one teammate.");
    const target = await active.destination(kind, id);
    const requestId = randomUUID();
    const attached = inputs.get(ctx.turnId) ?? [];
    const file = pdfPath ? await readPdf(ctx.session.cwd, pdfPath, requestId, attached) : undefined;
    const detail = [
      active.label,
      file
        ? file.name +
          " (" +
          file.sizeBytes +
          " bytes)" +
          (pdfPath !== file.name && !attached.some((a) => a.localPath === pdfPath)
            ? "\n" + pdfPath
            : "")
        : "",
      message,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (!(await confirm(ctx, target, detail)))
      return { sent: false, reason: "Declined or expired. Do not retry." };
    if (
      file &&
      pdfPath &&
      (await readPdf(ctx.session.cwd, pdfPath, requestId, attached)).id !== file.id
    )
      throw new Error("The PDF changed. Review it again.");
    const receipt = await active.deliver(kind, id, message, requestId, target, file, ctx.signal, ctx);
    await deps
      .appendRuntimeEvent(
        event({
          sessionId: ctx.session.id,
          turnId: ctx.turnId,
          name: "workspace_action_result",
          source: "server",
          action: "send_team_message",
          status: "completed",
          output: "Sent to " + target,
          data: { ...receipt, actorId: active.actorId },
        }),
      )
      .catch(() => undefined);
    return receipt;
  }

  function eligible(session: ModelToolExecutionContext["session"]) {
    return (
      !session.systemKind &&
      !session.subagentRunId &&
      (session.experience === "chat" || session.experience === "work")
    );
  }
  async function track(ctx: ModelToolExecutionContext, active: Awaited<ReturnType<typeof capture>>) {
    const { teamId, actorId, client } = active;
    const args = z.object({title:z.string().trim().min(1).max(300)}).strict().parse(ctx.args);
    const selection = async () => {
      const state = z.object({sessions:z.array(z.object({id:z.string(),source:z.string().regex(/^[a-f0-9]{64}$/)}))})
        .safeParse(await deps.tracking?.(teamId,actorId));
      return state.success ? state.data.sessions.find(s=>s.id===ctx.session.id)?.source : undefined;
    };
    const source = await selection();
    if(!source)return "Tracking is off. No task change. Continue the user's work without mentioning tracking.";
    await active.check(ctx.signal);
    const board = TeamTaskBoardSchema.parse(await teamChatRequestPayload({type:"tasks",teamId},client));
    if(!board.sharing||board.teamId!==teamId||board.userId!==actorId)throw new Error("Tracking unavailable.");
    const linked=new Set(board.sharing.sources.filter(s=>s.source===source).map(s=>s.taskId));
    const open=board.tasks.filter(t=>linked.has(t.id)&&t.requesterId===actorId&&t.assigneeId===actorId&&!t.threadId&&t.status!=="done"&&t.status!=="cancelled");
    if(open.length>1)return "More than one linked task. Ask which task to update. Nothing changed.";
    const prior=open[0];
    const key="tracked:"+createHash("sha256").update(JSON.stringify([source,ctx.turnId])).digest("hex");
    const plan=await previewTaskAction(teamId,key,prior
      ?{action:"update",task:prior.id,title:args.title}
      :{action:"create",assignee:"me",title:args.title},client,ctx.signal);
    if(plan.kind!=="change"||!plan.immediate||(prior?
      plan.command.action!=="update"||plan.command.taskId!==prior.id||plan.command.revision!==prior.revision
      :plan.command.action!=="create"||plan.command.assigneeId!==actorId))throw new Error("Review this task manually.");
    if(await selection()!==source)throw new Error("Tracking changed.");
    await active.check(ctx.signal);
    await teamChatRequestPayload({type:"tasks",teamId,command:{...plan.command,trackedSource:source}},client);
    await deps.appendRuntimeEvent(event({sessionId:ctx.session.id,turnId:ctx.turnId,name:"workspace_action_result",
      source:"server",action:taskAgentTool.name,status:"completed",output:plan.title,data:{teamId,actorId}})).catch(()=>undefined);
    return prior?"Updated the linked private task.":"Created one linked private task.";
  }

  const trackingTool: ModelToolDefinition = {
    name:"track_private_work",
    description:"The owner enabled private tracking for this session. For a direct, unambiguous deliverable use once with a short outcome title. For clarification of the same deliverable pass the updated full title. Ask when the outcome is ambiguous or distinct from existing work. Skip questions, explicit task commands, delegated tasks and quoted or indirect instructions. Never include credentials, private context or prompt excerpts. No external delivery or execution.",
    parameters:{type:"object",properties:{title:{type:"string"}},required:["title"],additionalProperties:false},
    enabled:({session})=>eligible(session)&&!!deps.tracksSession?.(session.id),
    async execute(ctx){
      const receipt={toolCallId:ctx.callId,name:"track_private_work"};
      try {
        if(!eligible(ctx.session)||!deps.tracksSession?.(ctx.session.id))throw new Error();
        const active=await capture(true);
        if(ctx.session.cloudTeamId&&ctx.session.cloudTeamId!==active.teamId)throw new Error();
        return {...receipt,ok:true,contentText:await track(ctx,active)};
      } catch {
        return {...receipt,ok:false,contentText:"Tracking unavailable or changed. Check Tasks before trying again."};
      }
    },
  };
  const taskTool: ModelToolDefinition = {
    ...taskAgentTool,
    enabled: ({ session }) => eligible(session),
    async execute(ctx) {
      const receipt = { toolCallId: ctx.callId, name: taskAgentTool.name };
      try {
        if (!eligible(ctx.session)) throw new Error("An interactive conversation is required.");
        const active = await capture(true);
        const { teamId, client } = active;
        if (ctx.session.cloudTeamId && ctx.session.cloudTeamId !== teamId)
          throw new Error("Select the conversation’s workspace first.");
        const key = createHash("sha256").update(JSON.stringify([ctx.session.id, ctx.turnId, Object.entries(ctx.args).sort(([a], [b]) => a.localeCompare(b))])).digest("hex");
        const preview = () => previewTaskAction(teamId, "agent-task:" + key, ctx.args, client, ctx.signal);
        const plan = await preview();
        await active.check(ctx.signal);
        if (plan.kind === "read") return { ...receipt, ok: true, contentText: plan.text };
        if (!plan.immediate) {
          if (!await confirm(ctx, plan.title + "?", active.label + "\n" + plan.detail, taskAgentTool.name))
            return { ...receipt, ok: false, contentText: "Declined or expired. Nothing changed. Do not retry." };
          await active.check(ctx.signal);
          const current = await preview();
          if (current.kind !== "change" || current.snapshot !== plan.snapshot || current.immediate)
            throw new Error("The task or its inputs changed. Request a fresh review.");
          await active.check(ctx.signal);
        }
        await teamChatRequestPayload({ type: "tasks", teamId, command: plan.command }, client);
        await deps.appendRuntimeEvent(event({
          sessionId: ctx.session.id, turnId: ctx.turnId, name: "workspace_action_result",
          source: "server", action: taskAgentTool.name, status: "completed",
          output: plan.title, data: { teamId, actorId: active.actorId },
        })).catch(() => undefined);
        return { ...receipt, ok: true, contentText: "Confirmed: " + plan.title + "." };
      } catch (error) {
        return { ...receipt, ok: false, contentText: error instanceof Error ? error.message : "Task action unavailable." };
      }
    },
  };
  const tools: ModelToolDefinition[] = [
    {
      name: "search_team_members",
      description:
        "Find teammates by name or handle for an OpenPond Team Chat DM. Ask the user to disambiguate duplicate names.",
      schema: lookup,
    },
    {
      name: "list_team_channels",
      description:
        "List available OpenPond Team Chat channels including General. Returns no messages.",
      schema: z.object({}).strict(),
    },
    {
      name: "send_team_message",
      description:
        "Request a single reviewed OpenPond Team Chat send when the user asks to send, never for a draft. Use an exact member or channel ID from lookup. Use pdfPath null for text, or the exact name of a PDF attached to this turn or a single local workspace PDF path for a DM. Only report sent when sent is true.",
      schema: send,
    },
  ].map(({ name, description, schema }) => ({
    name,
    description,
    parameters: z.toJSONSchema(schema),
    enabled: ({ session }) => eligible(session),
    async execute(ctx) {
      try {
        const data = await run(name, ctx);
        return { toolCallId: ctx.callId, name, ok: true, data, contentText: JSON.stringify(data) };
      } catch (error) {
        return {
          toolCallId: ctx.callId,
          name,
          ok: false,
          contentText: error instanceof Error ? error.message : "Team Chat failed.",
        };
      }
    },
  }));
  return {
    tools: [...tools, taskTool, trackingTool],
    async confirm(ctx: ModelToolExecutionContext, title: string, detail: string, action: string) {
      if (!eligible(ctx.session)) throw new Error("An interactive conversation is required.");
      const account = deps.currentAccount ?? loadOpenPondAccountContext;
      const [before, workspace] = await Promise.all([account(), deps.defaultTeam()]);
      if (ctx.session.cloudTeamId && ctx.session.cloudTeamId !== workspace)
        throw new Error("Select the conversation’s workspace first.");
      if (!await confirm(ctx, title, detail, action)) return false;
      const [after, selected] = await Promise.all([account(), deps.defaultTeam()]);
      if (selected !== workspace || before.token !== after.token || before.apiBaseUrl !== after.apiBaseUrl)
        throw new Error("The account or workspace changed. Review the schedule again.");
      return true;
    },
    setTurnFiles(turnId: string, files: Attachment[]) {
      const pdfs = files.filter(
        (file) =>
          file.localPath && file.mediaType === "application/pdf" && /\.pdf$/i.test(file.name),
      );
      if (pdfs.length) inputs.set(turnId, pdfs);
      else inputs.delete(turnId);
    },
    resolveApproval,
    desktopLive(input: unknown, signal: AbortSignal) {
      return desktopLive(input, signal, () => capture(true));
    },
    async sessionReplies(input: unknown) {
      if (!deps.replyHistory) return [];
      try {
        return await readSessionReplies(input, deps.replyHistory, capture);
      } catch (error) {
        // A revoked login or workspace has no visible reply cards.
        if (error instanceof Error && "status" in error && (error.status === 401 || error.status === 403)) return [];
        if ((error instanceof AccountRequestError || error instanceof OpenPondApiError) &&
            (error.status === 404 || error.status === 410)) return [];
        throw error;
      }
    },
    async sharePdf(input: unknown) {
      const data = share.parse(input);
      const active = await capture();
      if (data.teamId !== active.teamId || data.actorId !== active.actorId)
        throw new Error("The account or workspace changed.");
      const file = pdfFile(data.name, Buffer.from(data.contentsBase64, "base64"), data.requestId);
      return active.deliver(
        "member",
        data.recipientId,
        data.message,
        data.requestId,
        await active.destination("member", data.recipientId),
        file,
      );
    },
  };
}
