import { ActivityAgentLinks, createdAgentPeers } from "./ActivityAgentLinks";
import { TaskMessageRow } from "./TaskMessageRow";
import { latestActivityPlan } from "../../lib/chat-task-progress";
import { ActivityPlanCard } from "./ActivityPlanCard";
import { useDockedTaskProgress } from "./ComposerTaskProgress";
import { useId, useMemo, useRef, useState } from "react";
import {
  CircleAlert,
  ChevronDown,
  Bot,
  ChartColumnStacked,
  FileText,
  FolderOpen,
  Globe2,
  ImageIcon,
  ListFilter,
  Lightbulb,
  PanelRight,
  Play,
  Search,
  SquarePen,
  SquareTerminal,
  type LucideIcon,
} from "../icons";
import type { ClientConnection } from "../../api";
import { useLocalImageUrl } from "../../hooks/useLocalImageUrl";
import { useLocalVideoUrl } from "../../hooks/useLocalVideoUrl";
import { useWorkspaceImageUrl } from "../../hooks/useWorkspaceImageUrl";
import type { ActivityItem, ChatMessage } from "../../lib/app-models";
import {
  cliActivityLabel,
  commandActivityCli,
  summarizeActivityGroup,
  summarizeShellCommand,
  type ActivityGroupSummaryKind,
} from "../../lib/chat-activity-summary";
import {
  formatWorkTraceDuration,
  workTracePresentation,
} from "../../lib/chat-work-trace";
import { OPENPOND_ICON_URL, publicAssetUrl } from "../../lib/public-assets";
import { workspaceFileName } from "../../lib/workspace-images";
import { revealLocalFile } from "../../lib/desktop-files";
import { ImageLightbox } from "../common/ImageLightbox";
import {
  SubagentAvatarButton,
  SubagentAvatarGroup,
  subagentOpenSessions,
} from "./SubagentAvatarGroup";
import { HarnessRefinerReceipt } from "./HarnessRefinerReceipt";
import { ChatActivitySummary } from "./ChatActivitySummary";
import { ActivityFileArtifact } from "./ActivityFileArtifact";
import { SubagentMessageDetailRow, SubagentMessageActivityGroup } from "./SubagentMessage";

// Only rows with plans need to subscribe to changes in the composer checklist.
function InlineActivityPlan({ message, plan }: {
  message: ChatMessage;
  plan: NonNullable<ActivityItem["plan"]>;
}) {
  const dockedProgress = useDockedTaskProgress();
  const planIsDocked = dockedProgress?.messageIds.has(message.id)
    || message.activityMessages?.some(item => dockedProgress?.messageIds.has(item.id));
  return planIsDocked ? null : <ActivityPlanCard entries={plan} />;
}

export function ActivityGroup({
  activeWorkspaceAppId,
  connection,
  message,
  onOpenFileInSidebar,
  onOpenSession,
  onOpenPonder,
}: {
  activeWorkspaceAppId: string | null;
  connection: ClientConnection | null;
  message: ChatMessage;
  onOpenFileInSidebar?: (path: string) => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenPonder?: () => void;
}) {
  const activities = message.activities ?? [];
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [openImage, setOpenImage] = useState<
    ActivityItem["imagePreview"] | null
  >(null);
  const toolListId = useId();
  const summary = useMemo(
    () => summarizeActivityGroup(activities, false),
    [activities]
  );
  const presentation = useMemo(
    () => workTracePresentation(activities, toolsExpanded),
    [activities, toolsExpanded]
  );
  const summaryImage =
    activities.find((activity) => activity.imagePreview)?.imagePreview ?? null;
  const artifacts = message.deliverables ?? [];
  const plan = latestActivityPlan(activities);
  const openImageSrc = useActivityImageUrl(
    openImage,
    connection,
    activeWorkspaceAppId
  );
  const running = message.traceState === "running";
  const activeActivity = running ? latestWorkTraceActivity(activities) : null;
  const cli = activeActivity
    ? activeActivity.kind === "command" ? commandActivityCli(activeActivity.content) : null
    : summary.kind === "command" ? activities.reduceRight<CommandCli | null>((found, activity) => found ??
      (activity.kind === "command" ? commandActivityCli(activity.content) : null), null) : null;
  const danger =
    message.traceState === "failed" || message.traceState === "interrupted";
  const duration = formatWorkTraceDuration(
    message.traceStartedAt,
    message.traceCompletedAt
  );
  const summaryText = workTraceSummaryText(
    summary.text,
    message.traceState,
    duration,
    activeActivity
  );
  const created = createdAgentPeers(activities);
  const hasAgentLinks = created.length > 0 || Boolean(message.activityMessages?.some(item => item.taskMessage || item.taskMessagePresentation));
  const summaryOpenSessions = subagentOpenSessions(activities);
  const childMessageSummary =
    activities.length > 0 &&
    activities.every((activity) => activity.subagentMessage);

  const hasDetails = presentation.toolCount > 0 || Boolean(message.refinerActivity) || Boolean(message.activityMessages?.some(item => item.taskMessage || item.taskMessagePresentation));

  if (childMessageSummary && !message.refinerActivity && !message.activityMessages) {
    return <SubagentMessageActivityGroup activities={activities} connection={connection} activeWorkspaceAppId={activeWorkspaceAppId} onOpenFileInSidebar={onOpenFileInSidebar} onOpenSession={onOpenSession} />;
  }

  return (
    <>
      {activities.length > 0 || artifacts.length > 0 || message.refinerActivity ? (
        <article
          className={`activity-group work-trace ${running ? "running" : "settled"}`}
        >
          {activities.length > 0 || message.refinerActivity ? (
            <div className="activity-summary-row">
              <ChatActivitySummary
                controls={hasDetails ? toolListId : undefined}
                danger={danger}
                expanded={presentation.toolsExpanded}
                icon={
                  summaryImage ? (
                    <ActivitySummaryImage
                      activeWorkspaceAppId={activeWorkspaceAppId}
                      connection={connection}
                      image={summaryImage}
                    />
                  ) : (
                    <ActivitySummaryIcon kind={summary.kind} cli={cli} />
                  )
                }
                onToggle={
                  hasDetails && !hasAgentLinks
                    ? () => setToolsExpanded((current) => !current)
                    : undefined
                }
                running={running}
              >
                {hasAgentLinks && hasDetails ? <button type="button" className="activity-summary-label-toggle"
                  aria-expanded={toolsExpanded} aria-controls={toolListId} onClick={() => setToolsExpanded(value => !value)}>
                  {summaryText === "Ran" ? "Ran commands" : summaryText || "Worked"}
                </button> : summaryText === "Ran" ? "Ran commands" : summaryText || "Worked"}
                {hasAgentLinks ? <ActivityAgentLinks activities={activities} messages={message.activityMessages ?? []}
                  onToggle={() => setToolsExpanded(value => !value)} expanded={toolsExpanded} controls={toolListId}
                  connection={connection} onOpenSession={onOpenSession} onOpenPonder={onOpenPonder}/> : null}
              </ChatActivitySummary>
              {hasAgentLinks && hasDetails ? <button type="button" className="activity-summary activity-tool-summary"
                aria-label="Tool activity details" aria-expanded={toolsExpanded} aria-controls={toolListId}
                onClick={() => setToolsExpanded(value => !value)}>
                <ChevronDown aria-hidden className={`activity-summary-toggle ${toolsExpanded ? "expanded" : ""}`} size={14}/>
              </button> : null}
              {summaryOpenSessions.length > 0 && onOpenSession && !hasAgentLinks ? (
                <SubagentAvatarGroup
                  onOpenSession={onOpenSession}
                  onShowAll={() => setToolsExpanded(true)}
                  sessions={summaryOpenSessions}
                />
              ) : null}
            </div>
          ) : null}
          {created.length ? <ActivityAgentLinks createdOnly activities={activities}
            messages={message.activityMessages ?? []} connection={connection}
            onOpenSession={onOpenSession} onOpenPonder={onOpenPonder}/> : null}
          {plan ? <InlineActivityPlan message={message} plan={plan} /> : null}
          {artifacts.length > 0 ? (
            <ActivityArtifacts
              artifacts={artifacts}
              connection={connection}
              onOpenFileInSidebar={onOpenFileInSidebar}
            />
          ) : null}
          {toolsExpanded && hasDetails ? (
            <div className="work-trace-flow" id={toolListId}>
              {(message.activityMessages ?? [message]).map(item => item.role === "task_message"
                ? <TaskMessageRow key={item.id} message={item} connection={connection}
                    onOpenSession={onOpenSession} onOpenPonder={onOpenPonder}/>
                : <div key={item.id} className="activity-tool-row">
                    {workTracePresentation(item.activities ?? [], true).visibleActivities.map(activity =>
                      <ActivityToolRow key={activity.id} activeWorkspaceAppId={activeWorkspaceAppId} activity={activity}
                        connection={connection} onOpenImage={setOpenImage} onOpenSession={onOpenSession} onOpenFileInSidebar={onOpenFileInSidebar}/>)}
                    <RefinerActivityRow activity={item.refinerActivity}/>
                  </div>)}
            </div>
          ) : null}
          <ImageLightbox
            open={Boolean(openImageSrc)}
            src={openImageSrc}
            title={openImage?.path ?? ""}
            onClose={() => setOpenImage(null)}
          />
        </article>
      ) : null}
    </>
  );
}

function RefinerActivityRow({
  activity,
}: {
  activity: ChatMessage["refinerActivity"];
}) {
  if (!activity) return null;
  return (
    <article className="refiner-activity-row">
      <HarnessRefinerReceipt activity={activity} />
    </article>
  );
}

function ActivityToolRow({
  activeWorkspaceAppId,
  activity,
  connection,
  onOpenImage,
  onOpenSession,
  onOpenFileInSidebar,
}: {
  activeWorkspaceAppId: string | null;
  activity: ActivityItem;
  connection: ClientConnection | null;
  onOpenImage: (image: ActivityItem["imagePreview"] | null) => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenFileInSidebar?: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  if (activity.subagentMessage) {
    return <SubagentMessageDetailRow activity={activity} connection={connection} activeWorkspaceAppId={activeWorkspaceAppId} onOpenFileInSidebar={onOpenFileInSidebar} onOpenSession={onOpenSession} />;
  }
  return (
    <div
      className={`activity-tool-row ${
        activity.controlKind === "turn_aborted" ? "danger" : ""
      }`}
    >
      <ChatActivitySummary
        className="activity-tool-summary"
        controls={detailsId}
        danger={activity.controlKind === "turn_aborted" || activity.state === "failed"}
        running={activity.state === "running" || activity.state === "pending"}
        expanded={expanded}
        icon={
          activity.kind === "command" ? (
            <ActivitySummaryIcon kind="command" cli={commandActivityCli(activity.content)} size={12} />
          ) : activity.action === "openpond_dataset" ? <ListFilter aria-hidden className="activity-summary-kind-icon" size={12}/>
            : activity.action === "openpond_experiment" ? <ChartColumnStacked aria-hidden className="activity-summary-kind-icon" size={12}/> : undefined
        }
        onToggle={() => setExpanded((current) => !current)}
      >
        {activityToolRowLabel(activity)}
      </ChatActivitySummary>
      {expanded ? (
        <ActivityToolDetails
          activeWorkspaceAppId={activeWorkspaceAppId}
          activity={activity}
          connection={connection}
          detailsId={detailsId}
          onOpenImage={onOpenImage}
          onOpenSession={onOpenSession}
        />
      ) : null}
    </div>
  );
}

function ActivityToolDetails({
  activeWorkspaceAppId,
  activity,
  connection,
  detailsId,
  onOpenImage,
  onOpenSession,
}: {
  activeWorkspaceAppId: string | null;
  activity: ActivityItem;
  connection: ClientConnection | null;
  detailsId: string;
  onOpenImage: (image: ActivityItem["imagePreview"] | null) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const imageSrc = useActivityImageUrl(
    activity.imagePreview ?? null,
    connection,
    activeWorkspaceAppId
  );
  return (
    <div className="activity-tool-details" id={detailsId}>
          {activity.kind === "command" && activity.content ? (
            <CommandTerminal
              command={activity.content}
              cli={commandActivityCli(activity.content)}
              exitCode={activity.terminal?.exitCode}
              output={activity.detail}
              state={activity.state}
            />
          ) : activity.content ? (
            isMultilineActivity(activity.content) ? (
              <pre className="activity-detail-output">{activity.content}</pre>
            ) : (
              <code className="activity-tool-content">{activity.content}</code>
            )
          ) : null}
          {activity.detail && activity.kind !== "command" ? (
            <pre className="activity-detail-output">
              {activity.detail.replace(/\r\n/g, "\n").trimEnd()}
            </pre>
          ) : null}
          {activity.meta ? (
            <small className="activity-detail-meta">{activity.meta}</small>
          ) : null}
          {activity.imagePreview && imageSrc ? (
            <button
              type="button"
              className="activity-image-preview"
              title={`Open ${activity.imagePreview.path}`}
              onClick={() => onOpenImage(activity.imagePreview ?? null)}
            >
              <img
                alt={workspaceFileName(activity.imagePreview.path)}
                decoding="async"
                loading="lazy"
                src={imageSrc}
              />
            </button>
          ) : null}
          {activity.openSession && onOpenSession ? (
            <SubagentAvatarButton
              className="activity-subagent-detail-avatar"
              openSession={activity.openSession}
              onOpenSession={onOpenSession}
            />
          ) : null}
        </div>
  );
}

function ActivityArtifacts({
  artifacts,
  connection,
  onOpenFileInSidebar,
}: {
  artifacts: NonNullable<ActivityItem["artifacts"]>;
  connection: ClientConnection | null;
  onOpenFileInSidebar?: (path: string) => void;
}) {
  return (
    <div className="activity-artifact-list">
      {artifacts.map((artifact) => {
        if (artifact.contentType.startsWith("video/")) {
          return (
            <ActivityVideoArtifact
              artifact={artifact}
              connection={connection}
              key={artifact.path}
              onOpenFileInSidebar={onOpenFileInSidebar}
            />
          );
        }
        if (artifact.contentType.startsWith("image/")) {
          return (
            <ActivityImageArtifact
              artifact={artifact}
              connection={connection}
              key={artifact.path}
            />
          );
        }
        return (
          <ActivityFileArtifact
            artifact={artifact}
            key={artifact.path}
            onOpenFileInSidebar={onOpenFileInSidebar}
          />
        );
      })}
    </div>
  );
}

function ActivityImageArtifact({
  artifact,
  connection,
}: {
  artifact: NonNullable<ActivityItem["artifacts"]>[number];
  connection: ClientConnection | null;
}) {
  const [open, setOpen] = useState(false);
  const src = useLocalImageUrl(connection, artifact.path);
  return (
    <div className="activity-artifact-image" title={artifact.path}>
      <button
        type="button"
        disabled={!src}
        onClick={() => setOpen(true)}
        title={`Open ${artifact.title}`}
      >
        {src ? (
          <img alt={artifact.title} decoding="async" loading="lazy" src={src} />
        ) : (
          <ImageIcon aria-hidden size={20} />
        )}
      </button>
      <strong>{artifact.title}</strong>
      <ImageLightbox
        open={open && Boolean(src)}
        src={src}
        title={artifact.title}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}

function ActivityVideoArtifact({
  artifact,
  connection,
  onOpenFileInSidebar,
}: {
  artifact: NonNullable<ActivityItem["artifacts"]>[number];
  connection: ClientConnection | null;
  onOpenFileInSidebar?: (path: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [started, setStarted] = useState(false);
  const src = useLocalVideoUrl(connection, artifact.path);
  const startPlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    void video
      .play()
      .then(() => setStarted(true))
      .catch(() => undefined);
  };
  return (
    <div className="activity-artifact-video" title={artifact.path}>
      <div className="activity-artifact-video-stage">
        {src ? (
          <video
            controls
            onPlay={() => setStarted(true)}
            preload="metadata"
            ref={videoRef}
            src={src}
          />
        ) : (
          <div className="activity-artifact-video-loading">
            Preparing video…
          </div>
        )}
        {src && !started ? (
          <button
            type="button"
            className="activity-artifact-video-play"
            onClick={startPlayback}
            aria-label={`Play ${artifact.title}`}
          >
            <Play aria-hidden fill="currentColor" size={22} />
          </button>
        ) : null}
      </div>
      <div className="activity-artifact-video-footer">
        <button
          type="button"
          className="activity-artifact-video-file"
          onClick={() => void revealLocalFile(artifact.path)}
          title={`Show ${artifact.path} in its folder`}
        >
          <FolderOpen aria-hidden size={13} />
          <span>
            <strong>{artifact.title}</strong>
            <code>{artifact.path}</code>
          </span>
          <small>
            {artifact.sizeBytes == null
              ? artifact.contentType
              : formatArtifactSize(artifact.sizeBytes)}
          </small>
        </button>
        {onOpenFileInSidebar ? (
          <button
            type="button"
            className="activity-artifact-video-sidebar"
            onClick={() => onOpenFileInSidebar(artifact.path)}
            title="Open video in sidebar"
          >
            <PanelRight aria-hidden size={13} />
            Open in sidebar
          </button>
        ) : null}
      </div>
    </div>
  );
}

function formatArtifactSize(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(1)} GB`;
}


function workTraceSummaryText(
  summary: string,
  traceState: ChatMessage["traceState"],
  duration: string | null,
  activeActivity: ActivityItem | null
): string {
  if (traceState === "running") {
    const latest = activeActivity && activitySummaryText(activeActivity);
    return latest || summary || "Working…";
  }
  if (traceState === "failed") {
    return `${duration ? `Failed after ${duration}` : "Failed"}${
      summary ? `, ${summary}` : ""
    }`;
  }
  if (traceState === "interrupted") {
    return `${duration ? `Interrupted after ${duration}` : "Interrupted"}${
      summary ? `, ${summary}` : ""
    }`;
  }
  return summary;
}

function latestWorkTraceActivity(
  activities: ActivityItem[]
): ActivityItem | null {
  let latestVisible: ActivityItem | null = null;
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const activity = activities[index]!;
    if (activity.kind === "reasoning") continue;
    latestVisible ??= activity;
    if (activity.state === "running" || activity.state === "pending") {
      return activity;
    }
  }
  return latestVisible;
}

function activitySummaryText(activity: ActivityItem): string | null {
  if (activity.kind === "command") {
    if (activity.state === "failed") return "Command failed";
    return (
      summarizeShellCommand(activity.content, activity.state) ??
      (activity.state === "running" || activity.state === "pending"
        ? "Running command"
        : "Ran command")
    );
  }
  return activity.label.trim() || null;
}

export function activityToolRowLabel(activity: ActivityItem): string {
  if (activity.kind !== "command") return activity.label;
  if (activity.state === "running" || activity.state === "pending") {
    return activitySummaryText(activity) ?? "Running command";
  }
  const duration = formatCommandDuration(activity.terminal?.durationMs);
  if (activity.state === "failed") {
    return `Command failed${duration ? ` in ${duration}` : ""}`;
  }
  const summary = activitySummaryText(activity) ?? "Ran command";
  return `${summary}${duration ? ` in ${duration}` : ""}`;
}

function CommandTerminal({
  command,
  cli,
  exitCode,
  output,
  state,
}: {
  command: string;
  cli: CommandCli | null;
  exitCode?: number | null;
  output?: string;
  state: ActivityItem["state"];
}) {
  const terminalStatus =
    state === "running" || state === "pending"
      ? "Running…"
      : exitCode != null
        ? `Exit code ${exitCode}`
        : state === "completed"
          ? "Exit code 0"
          : "Failed";
  return (
    <section
      aria-label="Shell command output"
      className={`activity-command-terminal ${state ?? "completed"}`}
    >
      <header>{cli && <CliActivityIcon cli={cli} size={12} />}{cli ? cliActivityLabel[cli] : "Shell"}</header>
      <pre>
        <code className="shell-command-code">
          <span className="activity-command-prompt" aria-hidden>
            $&nbsp;
          </span>
          {highlightShellCommand(command)}
          {output ? (
            <span className="activity-command-output">
              {`\n${output.replace(/\r\n/g, "\n").trimEnd()}`}
            </span>
          ) : null}
        </code>
      </pre>
      <footer>{terminalStatus}</footer>
    </section>
  );
}

function formatCommandDuration(durationMs: number | undefined): string | null {
  if (durationMs == null || durationMs < 0) return null;
  if (durationMs < 60_000) return `${Math.max(1, Math.round(durationMs / 1000))}s`;
  const minutes = Math.floor(durationMs / 60_000);
  const seconds = Math.round((durationMs % 60_000) / 1000);
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function highlightShellCommand(command: string) {
  return tokenizeShellCommand(command).map((token, index) => (
    <span
      className={`shell-token ${token.kind}`}
      key={`${index}-${token.text}`}
    >
      {token.text}
    </span>
  ));
}

type ShellToken = {
  kind:
    | "plain"
    | "command"
    | "flag"
    | "string"
    | "operator"
    | "variable"
    | "path";
  text: string;
};

function tokenizeShellCommand(command: string): ShellToken[] {
  const tokens = command.match(
    /"[^"]*"|'[^']*'|&&|\|\||[|;&()<>]|\s+|[^\s|;&()<>]+/g
  ) ?? [command];
  let expectsCommand = true;
  return tokens.map((text) => {
    if (/^\s+$/.test(text)) return { kind: "plain", text };
    if (/^(?:&&|\|\||[|;&()<>])$/.test(text)) {
      expectsCommand = text !== ")" && text !== ">";
      return { kind: "operator", text };
    }
    if (/^(['"]).*\1$/.test(text)) return { kind: "string", text };
    if (/^[A-Za-z_][A-Za-z0-9_]*=.*/.test(text))
      return { kind: "variable", text };
    if (expectsCommand) {
      expectsCommand = false;
      return { kind: "command", text };
    }
    if (/^-{1,2}[\w-]/.test(text)) return { kind: "flag", text };
    if (/^(?:\.{0,2}\/|~\/|[\w.-]+\/)/.test(text))
      return { kind: "path", text };
    return { kind: "plain", text };
  });
}

function ActivitySummaryImage({
  activeWorkspaceAppId,
  connection,
  image,
}: {
  activeWorkspaceAppId: string | null;
  connection: ClientConnection | null;
  image: NonNullable<ActivityItem["imagePreview"]>;
}) {
  const src = useActivityImageUrl(image, connection, activeWorkspaceAppId);
  if (!src) return null;
  return (
    <img
      aria-hidden
      className="activity-summary-image"
      decoding="async"
      loading="lazy"
      src={src}
      alt=""
    />
  );
}

type CommandCli = NonNullable<ReturnType<typeof commandActivityCli>>;

function CliActivityIcon({ cli, size }: { cli: CommandCli; size: number }) {
  return <img src={cli === "openpond" ? OPENPOND_ICON_URL : publicAssetUrl("agent-sources/codex.svg")}
    alt="" className="activity-summary-kind-icon activity-cli-icon" width={size} height={size} />;
}

function ActivitySummaryIcon({ kind, cli, size = 14 }: { kind: ActivityGroupSummaryKind; cli?: CommandCli | null; size?: number }) {
  if (cli) return <CliActivityIcon cli={cli} size={size} />;
  const Icon = activitySummaryIcon(kind);
  return (
    <Icon
      aria-hidden
      className={`activity-summary-kind-icon ${kind}`}
      size={size}
    />
  );
}

function activitySummaryIcon(kind: ActivityGroupSummaryKind): LucideIcon {
  if (kind === "approval" || kind === "control") return CircleAlert;
  if (kind === "edit") return SquarePen;
  if (kind === "image") return ImageIcon;
  if (kind === "list") return ListFilter;
  if (kind === "read") return FileText;
  if (kind === "reasoning") return Lightbulb;
  if (kind === "search") return Search;
  if (kind === "subagent") return Bot;
  if (kind === "web") return Globe2;
  return SquareTerminal;
}

function useActivityImageUrl(
  image: ActivityItem["imagePreview"] | null,
  connection: ClientConnection | null,
  activeWorkspaceAppId: string | null
): string | null {
  const localPath =
    image && isAbsoluteLocalImagePath(image.path) ? image.path : null;
  const appId = image?.appId ?? activeWorkspaceAppId;
  const localUrl = useLocalImageUrl(connection, localPath);
  const workspaceUrl = useWorkspaceImageUrl(
    connection,
    localPath ? null : appId,
    localPath ? null : image?.path
  );
  return localPath ? localUrl : workspaceUrl;
}

function isAbsoluteLocalImagePath(path: string): boolean {
  return (
    /^file:\/\//i.test(path) || path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path)
  );
}

function isMultilineActivity(value: string): boolean {
  return value.includes("\n") || value.length > 160;
}
