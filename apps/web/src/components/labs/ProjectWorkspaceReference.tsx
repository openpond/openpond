import { createContext, useContext } from "react";
import { Box, Database, FlaskConical, ListChecks, MessageCircle, Plus } from "lucide-react";
import { projectWorkspaceReferenceHref, type ProjectWorkspaceReference } from "@openpond/contracts";
import { addResourceRequestToChat } from "../chat/composer-resource-request";
import { useRunEvidenceTooltip } from "../training/useRunEvidenceTooltip";
import "./project-workspace-reference.css";

export const OPEN_PROJECT_WORKSPACE_REFERENCE = "openpond:open-project-workspace-reference";
export const ProjectWorkspaceSelection = createContext<{ owner: string; reference: ProjectWorkspaceReference } | null>(null);
export const DismissProjectWorkspaceSelection = createContext<(() => void) | null>(null);
export const ClearProjectChatScope = createContext<(() => void) | null>(null);
export const ProjectWorkspaceChatTarget = createContext<{
  sessionId: string | null;
  projectKey: string;
  reveal(): void;
} | null>(null);

export const workspaceReferenceIcons = { dataset: Database, model: Box, grader: ListChecks, benchmark: FlaskConical, run: FlaskConical };

export function openProjectWorkspaceReference(reference: ProjectWorkspaceReference) {
  window.dispatchEvent(new CustomEvent(OPEN_PROJECT_WORKSPACE_REFERENCE, { detail: reference }));
}

export function ProjectWorkspaceBadge({ reference, label }: { reference: ProjectWorkspaceReference; label: string }) {
  const Icon = workspaceReferenceIcons[reference.kind];
  const tooltip = useRunEvidenceTooltip(label);
  return <>
    <button type="button" className="chat-workspace-badge" {...tooltip.triggerProps}
      aria-label={`Open ${label} in workspace`} onClick={() => openProjectWorkspaceReference(reference)}>
      <Icon size={13} aria-hidden /><span>{label}</span>
    </button>
    {tooltip.tooltip}
  </>;
}

export function useProjectChatAttachment() {
  const target = useContext(ProjectWorkspaceChatTarget);
  const clear = useContext(ClearProjectChatScope);
  return Boolean(target || clear);
}

export function ProjectChatAttachmentHeading() {
  const clear = useContext(ClearProjectChatScope);
  return useProjectChatAttachment() ? <th scope="col" data-row-column="attach" className="catalog-chat-attachment"
    data-fixed-column aria-label="Add to chat">
    {clear ? <button type="button" className="catalog-chat-attachment-icon catalog-chat-scope-clear"
      aria-label="Clear this card's chat filter" onClick={clear}><MessageCircle size={13} aria-hidden /></button>
      : <span className="catalog-chat-attachment-icon"><MessageCircle size={13} aria-hidden /></span>}
  </th> : null;
}

export function ProjectChatAttachmentCell({ reference, label }: { reference?: Omit<ProjectWorkspaceReference, "projectKey">; label: string }) {
  return useProjectChatAttachment() ? <td data-row-column="attach" className="catalog-chat-attachment">
    {reference && <AddProjectWorkspaceReference reference={reference} label={label} />}
  </td> : null;
}

function AddProjectWorkspaceReference({ reference, label }: { reference: Omit<ProjectWorkspaceReference, "projectKey">; label: string }) {
  const target = useContext(ProjectWorkspaceChatTarget);
  const tooltip = useRunEvidenceTooltip("Add to chat draft");
  if (!target) return null;
  return <><button type="button" className="catalog-add-chat" aria-label={`Add ${label} to chat draft`} {...tooltip.triggerProps}
    onClick={event => {
      event.stopPropagation();
      const href = projectWorkspaceReferenceHref({ ...reference, projectKey: target.projectKey });
      const text = `[${label.replace(/[\\[\]\r\n]/g, " ")}](${href})`;
      target.reveal();
      requestAnimationFrame(() => addResourceRequestToChat({ sessionId: target.sessionId, text, inline: true, contexts: [] }));
    }}><Plus size={13} aria-hidden /></button>{tooltip.tooltip}</>;
}
