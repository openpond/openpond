import { useContext, useMemo, type ReactNode } from "react";
import type { RuntimeEvent, SessionFileArtifact } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import { connectionQueryScope } from "../../lib/query-scope";
import { api, type ClientConnection } from "../../api";
import { NewTabBrowserToolbar } from "../browser/NewTabBrowserToolbar";
import { WorkspaceFileThumbnail } from "../workspace-diff/WorkspaceFileThumbnail";
import type { ChatMessage } from "../../lib/app-models";
import { ActivityFileArtifact } from "../chat/ActivityFileArtifact";
import { workOutputsFromEvents } from "../../lib/work-output-projection";
import { OpenHtmlVisualContext } from "../visuals/html-visual-context";
import { Code2 } from "../icons";
import { apiFetch } from "../../api/api-client";
import {
  HtmlVisualReferenceSchema,
  type HtmlVisualReference,
} from "@openpond/contracts/html-visuals";

export function RightSidebarOverview({
  messages,
  events,
  actions,
  onOpenFile,
  connection,
  workspaceId,
  sandboxId,
  sessionId,
  conversationId,
  onOpenBrowser,
}: {
  conversationId: string;
  onOpenBrowser: () => void;
  sessionId: string | null;
  connection: ClientConnection | null;
  workspaceId: string | null;
  sandboxId?: string | null;
  messages: ChatMessage[];
  events: RuntimeEvent[];
  actions: ReactNode;
  onOpenFile: (path: string, options?: { sandboxId?: string | null; local?: boolean }) => void;
}) {
  const openVisual = useContext(OpenHtmlVisualContext);
  const connectionScope = connectionQueryScope(connection);
  const outputVersion = useMemo(() => {
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]!;
      if (event.name === "visual.published" || event.name === "workspace_action_result" ||
        event.name === "tool.completed" || event.name === "turn.completed") return event.id;
    }
    return "";
  }, [events]);
  const savedVisuals = useQuery({
    queryKey: ["thread-html-visuals", connectionScope, sessionId, outputVersion],
    enabled: Boolean(connection && sessionId),
    queryFn: async () =>
      HtmlVisualReferenceSchema.array().parse(
        (
          await apiFetch<{ visuals: HtmlVisualReference[] }>(
            connection!,
            `/v1/sessions/${encodeURIComponent(sessionId!)}/visuals`,
          )
        ).visuals,
      ),
    staleTime: 15_000,
    gcTime: 15_000,
    refetchInterval: 30_000,
  });
  const visuals = useMemo(() => {
    const latest = new Map<string, NonNullable<ChatMessage["visual"]>>();
    for (const visual of savedVisuals.data ?? []) latest.set(visual.visualId, visual);
    for (const message of messages)
      if (message.visual) {
        const previous = latest.get(message.visual.visualId);
        if (!previous || previous.output.revision < message.visual.output.revision)
          latest.set(message.visual.visualId, message.visual);
      }
    return [...latest.values()];
  }, [messages, savedVisuals.data]);
  const published = useMemo(() => workOutputsFromEvents(events), [events]);
  const saved = useQuery({
    queryKey: ["thread-output-files", connectionScope, sessionId, outputVersion],
    placeholderData: (previous, query) =>
      query?.queryKey[1] === connectionScope && query.queryKey[2] === sessionId
        ? previous
        : undefined,
    enabled: Boolean(connection && sessionId),
    queryFn: async () => (await api.sessionFiles(connection!, sessionId!)).files,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    gcTime: 15_000,
    refetchInterval: 30_000,
  });
  const files = useMemo(() => {
    // The persisted index owns source identity; old transcript artifacts must
    // never be relabeled with the conversation's newly selected sandbox.
    if (saved.data) return saved.data;
    const artifacts = new Map<string, SessionFileArtifact>(
      visibleChatFileArtifacts(messages).map((file) => [
        `${sandboxId ?? "local"}:${file.path}`,
        { ...file, contentType: "application/octet-stream", sandboxId: sandboxId ?? null },
      ]),
    );
    const seenOutputs = new Set<string>();
    for (const output of published) {
      if (seenOutputs.has(output.id)) continue;
      seenOutputs.add(output.id);
      if (output.kind !== "file" || output.location.kind !== "local") continue;
      artifacts.set(`local:${output.location.path}`, {
        path: output.location.path,
        title: output.title,
        sizeBytes: output.sizeBytes,
        contentType: output.contentType,
        sandboxId: null,
      });
    }
    return [...artifacts.values()];
  }, [messages, published, sandboxId, saved.data]);

  return (
    <div className="right-sidebar-new-tab">
      <NewTabBrowserToolbar conversationId={conversationId} onOpenBrowser={onOpenBrowser} />
      <div className="right-sidebar-overview">
        <section className="right-sidebar-overview-files" aria-label="Outputs">
          <h3>Outputs</h3>
          {files.length || visuals.length ? (
            <>
              {visuals.map((visual) => (
                <div key={visual.publicationId} className="activity-artifact">
                  <button
                    type="button"
                    className="activity-artifact-name"
                    onClick={() => openVisual?.(visual)}
                    aria-label={`Open ${visual.output.title} in browser panel`}
                  >
                    <Code2 size={14} aria-hidden />
                    <strong>{visual.output.title}</strong>
                  </button>
                  <span className="activity-artifact-actions">
                    HTML{visual.output.revision > 1 ? `, Revision ${visual.output.revision}` : ""}
                  </span>
                </div>
              ))}
              {files.map((file) => (
                <ActivityFileArtifact
                  key={`${file.sandboxId ?? "local"}:${file.path}`}
                  artifact={file}
                  onOpenFileInSidebar={(path) =>
                    onOpenFile(path, { sandboxId: file.sandboxId, local: !file.sandboxId })
                  }
                  preview={
                    <WorkspaceFileThumbnail
                      revision={file.revision}
                      path={file.path}
                      connection={connection}
                      workspaceId={workspaceId}
                      sandboxId={file.sandboxId}
                    />
                  }
                />
              ))}
            </>
          ) : (
            <p className="right-sidebar-output-empty">Outputs from this chat will appear here.</p>
          )}
        </section>
        <section className="right-sidebar-overview-tools" aria-label="Tools">
          <h3>Tools</h3>
          {actions}
        </section>
      </div>
    </div>
  );
}

function visibleChatFileArtifacts(messages: ChatMessage[]): Array<{
  path: string;
  title: string;
  sizeBytes: number;
}> {
  const artifacts = new Map<string, { path: string; title: string; sizeBytes: number }>();
  for (const message of messages) {
    for (const activity of message.activities ?? []) {
      for (const artifact of activity.artifacts ?? []) {
        if (!artifact.path || artifact.sizeBytes === null) continue;
        artifacts.delete(artifact.path);
        artifacts.set(artifact.path, {
          path: artifact.path,
          title: artifact.title,
          sizeBytes: artifact.sizeBytes,
        });
      }
    }
  }
  return [...artifacts.values()].reverse();
}
