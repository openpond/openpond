import { HostedFiles, useTaskFileIndex } from "../team-chat/TaskFiles";
import { useTeamTasks } from "../team-chat/TeamTasks";
import { SharePdfButton } from "../team-chat/TeamPdf";
import { WorkspaceFrame, WorkspaceHeader } from "../workspace/ui/WorkspaceFrame";
import { WorkspaceViewer } from "../workspace/ui/WorkspaceViewer";
import { DropdownSelect } from "../DropdownSelect";
import { ErrorToast } from "../common/ErrorToast";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FileOutputRef, Session } from "@openpond/contracts";
import { api, type ClientConnection } from "../../api";
import { revealLocalFile, saveLocalFileAs } from "../../lib/desktop-files";
import {
  Code2,
  Download,
  File as FileIcon,
  FileAudio,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FolderOpen,
  ImageIcon,
  Loader2,
  Presentation,
  type LucideIcon,
} from "../icons";
import {
  outputFilePresentation,
  type OutputFileType,
} from "./output-file-model";
import { useCachedWorkOutputs } from "./useCachedWorkOutputs";

const ALL_FILE_TYPES = "all";
const ALL_PROJECTS = "all";
const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

type OutputPreview = {
  file: File;
  objectUrl: string | null;
  output: FileOutputRef;
  text: string | null;
};

export function OutputsPage({
  active,
  connection,
  scope,
  onViewChat,
  project,
  sessions,
  sessionProjectIds,
}: {
  active: boolean;
  connection: ClientConnection | null;
  scope: string;
  onViewChat: (sessionId: string) => void;
  project?: { id: string; name: string };
  sessions: readonly Pick<Session, "id" | "title">[];
  sessionProjectIds: Readonly<Record<string, string | null | undefined>>;
}) {
  const { error: outputsError, loading, outputs: accessibleOutputs } = useCachedWorkOutputs(connection, scope, active);
  const tasks = useTeamTasks();
  const linkedTasks = useTaskFileIndex(active ? tasks?.board : undefined);
  const [showShared,show]=useState(false);
  const shared=!!tasks&&showShared;
  const [includeAll, setIncludeAll] = useState(false);
  const [sourceFilter, setSourceFilter] = useState("");
  const [filter, setFilter] = useState(ALL_FILE_TYPES);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyOutputKey, setBusyOutputKey] = useState<string | null>(null);
  const [requestedPreview, setPreview] = useState<OutputPreview | null>(null);
  const mounted = useRef(false);
  const projectId = includeAll ? undefined : project?.id;
  const outputs = useMemo(() => projectId
    ? accessibleOutputs.filter(output => sessionProjectIds[output.sourceTaskId] === projectId)
    : accessibleOutputs, [accessibleOutputs, projectId, sessionProjectIds]);
  const sourceLabels = useMemo(() => {
    const titles = new Map(sessions.map(session => [session.id, session.title.trim()]));
    const sourceIds = new Set(outputs.map(output => output.sourceTaskId));
    const counts = new Map<string, number>();
    for (const id of sourceIds) {
      const title = titles.get(id);
      if (title) counts.set(title, (counts.get(title) ?? 0) + 1);
    }
    return new Map([...sourceIds].map(id => {
      const title = titles.get(id);
      const suffix = id.slice(-8);
      return [id, !title ? `Chat ${suffix}` : (counts.get(title) ?? 0) > 1 ? `${title} (${suffix})` : title];
    }));
  }, [outputs, sessions]);
  const selectedSource = sourceLabels.has(sourceFilter) ? sourceFilter : "";
  const preview = requestedPreview && (!selectedSource || requestedPreview.output.sourceTaskId === selectedSource) &&
    outputs.some(output => outputKey(output) === outputKey(requestedPreview.output))
    ? requestedPreview : null;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(
    () => () => {
      if (requestedPreview?.objectUrl) URL.revokeObjectURL(requestedPreview.objectUrl);
    },
    [requestedPreview?.objectUrl]
  );
  useEffect(() => {
    if (requestedPreview && !preview) setPreview(null);
  }, [preview, requestedPreview]);

  const fileTypes = useMemo(
    () =>
      Array.from(
        new Set(outputs.map((output) => outputFilePresentation(output).label))
      ).sort((left, right) => left.localeCompare(right)),
    [outputs]
  );
  const effectiveFilter = fileTypes.includes(filter) ? filter : ALL_FILE_TYPES;
  const visibleOutputs = useMemo(
    () => outputs.filter(output => (!selectedSource || output.sourceTaskId === selectedSource) &&
      (effectiveFilter === ALL_FILE_TYPES || outputFilePresentation(output).label === effectiveFilter)),
    [effectiveFilter, outputs, selectedSource]
  );

  async function previewOutput(output: FileOutputRef) {
    if (!connection) return;
    const key = outputKey(output);
    setBusyOutputKey(key);
    setActionError(null);
    try {
      const result = await api.workspaceTool(connection, output.sourceTaskId, {
        action: "work_output_read",
        source: "ui_button",
        args: { outputId: output.id, revision: output.revision },
      });
      if (!result.ok) throw new Error(result.output);
      const data = asRecord(result.data);
      const contentsBase64 =
        typeof data.contentsBase64 === "string" ? data.contentsBase64 : "";
      if (!contentsBase64) throw new Error("The output did not include file data.");
      const file = new File([decodeBase64(contentsBase64)], output.title, {
        type: output.contentType,
      });
      const presentation = outputFilePresentation(output);
      const textPreview = presentation.type === "text" || presentation.type === "html";
      const text = textPreview ? await file.text() : null;
      if (!mounted.current) return;
      setPreview({
        file,
        objectUrl: textPreview ? null : URL.createObjectURL(file),
        output,
        text,
      });
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyOutputKey(null);
    }
  }

  async function saveOutput(output: FileOutputRef) {
    if (output.location.kind !== "local") return;
    const result = await saveLocalFileAs(output.location.path, output.title);
    if (!result.ok && !result.canceled) {
      setActionError("Could not save a copy of the Work output.");
    }
  }

  return (
    <section
      aria-label="Files"
      className={`outputs-view${preview ? " detail-open" : ""}`}
    >
      <div className="outputs-scroll">
        <div className="outputs-content">
          {tasks&&<div className="tt-segment">{["My files","Shared with me"].map((name,j)=>
            <button key={name} aria-pressed={shared===!!j} onClick={()=>{show(!!j);setPreview(null);}}>{name}</button>)}</div>}
          {tasks&&(!projectId||shared)&&<HostedFiles shared={shared} active={active}/>}
          {!shared&&<>
          {project || outputs.length > 0 ? (
            <div className="outputs-toolbar" role="group" aria-label="Generated file filters">
              {project && <DropdownSelect label="File scope" compact floating topLayer
                value={projectId ?? ALL_PROJECTS} onChange={value => { setIncludeAll(value === ALL_PROJECTS); setSourceFilter(""); }}
                options={[{ value: project.id, label: project.name }, { value: ALL_PROJECTS, label: "All accessible" }]} />}
              {sourceLabels.size > 1 && <DropdownSelect label="Source chat" compact floating topLayer
                value={selectedSource} onChange={setSourceFilter}
                options={[{ value: "", label: "All chats" }, ...[...sourceLabels].map(([value, label]) => ({ value, label }))]} />}
              {outputs.length > 0 && <DropdownSelect label="File type" compact floating topLayer
                value={effectiveFilter} onChange={setFilter}
                options={[{ value: ALL_FILE_TYPES, label: "All file types" }, ...fileTypes.map(value => ({ value, label: value }))]} />}
            </div>
          ) : null}

          {outputsError || actionError ? (
            <ErrorToast error={actionError ?? outputsError} />
          ) : null}
          {!connection ? (
            <OutputMessage>Connect to the local OpenPond server to view outputs.</OutputMessage>
          ) : loading && outputs.length === 0 ? (
            <div className="outputs-loading" role="status">
              <Loader2 className="outputs-spin" size={16} />
              <span>Loading files</span>
            </div>
          ) : outputs.length === 0 ? (
            <OutputMessage>{projectId ? "No generated files from this project’s chats." : "No files on this Desktop."}</OutputMessage>
          ) : visibleOutputs.length === 0 ? (
            <OutputMessage>No files match these filters.</OutputMessage>
          ) : (
            <div className="outputs-grid" data-testid="desktop-output-cards">
              {visibleOutputs.map((output) => {
                const presentation = outputFilePresentation(output);
                const key = outputKey(output);
                const sourceLabel = sourceLabels.get(output.sourceTaskId);
                return (
                  <article className="output-card" key={key}>
                    <button
                      aria-label={`Preview ${output.title}`}
                      className="output-card-main"
                      disabled={busyOutputKey === key}
                      onClick={() => void previewOutput(output)}
                      type="button"
                    >
                      <span className="output-card-icon">
                        <OutputTypeIcon type={presentation.type} />
                      </span>
                      <span className="output-card-copy">
                        <strong>{output.title}</strong>
                        {sourceLabel && <small title={sourceLabel}>{sourceLabel}</small>}
                        <small>
                          {presentation.label}, {formatBytes(output.sizeBytes)}
                        </small>
                        <small>
                          Revision {output.revision},{" "}
                          <time dateTime={output.createdAt}>
                            {formatDateTime(output.createdAt)}
                          </time>
                        </small>
                      </span>
                      {busyOutputKey === key ? (
                        <Loader2 className="outputs-spin" size={15} />
                      ) : null}
                    </button>
                    <div className="output-card-actions">
                      {tasks && linkedTasks(output)?.map(task => <button key={task.id} type="button"
                        onClick={() => tasks.open({kind:"tasks",id:task.id})}>{task.title}</button>)}
                      {tasks&&output.location.kind!=="external"&&<button type="button" onClick={()=>tasks.open({kind:"attach",file:output})}>Attach to task</button>}
                      {output.location.kind === "local" && connection && <SharePdfButton name={output.title} read={async () => {
                        const result = await api.workspaceTool(connection, output.sourceTaskId, {action:"work_output_read",
                          source:"ui_button",args:{outputId:output.id,revision:output.revision}});
                        if (!result.ok) throw new Error(result.output);
                        const content = asRecord(result.data).contentsBase64;
                        if(typeof content !== "string") throw new Error("PDF unavailable.");
                        return content;
                      }} />}
                      {output.location.kind === "local" ? (
                        <button
                          aria-label={`Download ${output.title}`}
                          className="output-download-button"
                          onClick={() => void saveOutput(output)}
                          title="Download"
                          type="button"
                        >
                          <Download aria-hidden="true" size={14} />
                        </button>
                      ) : null}
                      <button
                        onClick={() => onViewChat(output.sourceTaskId)}
                        type="button"
                      >
                        View chat
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          </>}
        </div>
      </div>

      {preview ? (
        <OutputPreviewPanel
          onClose={() => setPreview(null)}
          onSave={() => void saveOutput(preview.output)}
          onViewChat={() => onViewChat(preview.output.sourceTaskId)}
          preview={preview}
        />
      ) : null}
    </section>
  );
}

function OutputPreviewPanel({
  onClose,
  onSave,
  onViewChat,
  preview,
}: {
  onClose: () => void;
  onSave: () => void;
  onViewChat: () => void;
  preview: OutputPreview;
}) {
  const presentation = outputFilePresentation(preview.output);
  return (
    <WorkspaceFrame as="aside" panel="generated-preview" aria-label={`${preview.output.title} preview`} className="output-detail">
      <WorkspaceHeader title={preview.output.title} scope={`${presentation.label}, Revision ${preview.output.revision}`} onHide={onClose} />
      <WorkspaceViewer className="output-preview-surface">
        {preview.text !== null ? (
          presentation.type === "html" ? (
            <iframe sandbox="" srcDoc={preview.text} title={preview.output.title} />
          ) : (
            <pre>{preview.text}</pre>
          )
        ) : presentation.type === "image" && preview.objectUrl ? (
          <img alt={preview.output.title} src={preview.objectUrl} />
        ) : presentation.type === "pdf" && preview.objectUrl ? (
          <iframe src={preview.objectUrl} title={preview.output.title} />
        ) : presentation.type === "audio" && preview.objectUrl ? (
          <audio controls src={preview.objectUrl} />
        ) : presentation.type === "video" && preview.objectUrl ? (
          <video controls src={preview.objectUrl} />
        ) : (
          <div className="output-native-preview">
            <OutputTypeIcon type={presentation.type} />
            <p>This file type uses its native application for detailed review.</p>
          </div>
        )}
      </WorkspaceViewer>
      <div className="output-detail-actions">
        {preview.output.location.kind === "local" ? (
          <>
            <SharePdfButton name={preview.output.title} read={async () => {
              const bytes = new Uint8Array(await preview.file.arrayBuffer());
              let value = "";
              for(let i=0;i<bytes.length;i+=32768) value += String.fromCharCode(...bytes.subarray(i,i+32768));
              return btoa(value);
            }} />
            <button
              onClick={() => void revealLocalFile(preview.output.location.kind === "local" ? preview.output.location.path : "")}
              type="button"
            >
              <FolderOpen size={14} />
              Reveal
            </button>
            <button
              aria-label={`Download ${preview.output.title}`}
              className="output-download-button"
              onClick={onSave}
              title="Download"
              type="button"
            >
              <Download aria-hidden="true" size={14} />
            </button>
          </>
        ) : null}
        <button onClick={onViewChat} type="button">View chat</button>
      </div>
    </WorkspaceFrame>
  );
}

function OutputTypeIcon({ type }: { type: OutputFileType }) {
  const Icon = outputTypeIcon(type);
  return <Icon aria-hidden="true" size={18} />;
}

function outputTypeIcon(type: OutputFileType): LucideIcon {
  if (type === "audio") return FileAudio;
  if (type === "html" || type === "text") return Code2;
  if (type === "image") return ImageIcon;
  if (type === "presentation") return Presentation;
  if (type === "table") return FileSpreadsheet;
  if (type === "video") return FileVideo;
  if (type === "file") return FileIcon;
  return FileText;
}

function OutputMessage({ children }: { children: string }) {
  return <p className="outputs-empty">{children}</p>;
}

function outputKey(output: FileOutputRef): string {
  return `${output.sourceTaskId}:${output.id}:${output.revision}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function formatDateTime(createdAt: string): string {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? "Unknown date" : dateTimeFormatter.format(date);
}

function decodeBase64(value: string): ArrayBuffer {
  const binary = window.atob(value);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return buffer;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Could not load Work outputs.";
}
