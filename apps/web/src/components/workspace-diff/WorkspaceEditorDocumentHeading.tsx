import { ArrowLeft, Columns2, X } from "lucide-react";
import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import type { WorkspaceDiffFile } from "@openpond/contracts";
import { isWorkspaceImagePath } from "../../lib/workspace-images";
import { isDocumentPath } from "./workspace-diff-panel-model";

export function canSplitEditorFile(file: WorkspaceDiffFile | null, path: string) {
  return file?.content != null && file.contentEncoding !== "base64" && !isDocumentPath(path) && !isWorkspaceImagePath(path);
}

export function WorkspaceEditorDocumentHeading({ path, revision, readOnly, beside, onBack, onSplit }: {
  path?: string;
  revision?: string;
  readOnly: boolean;
  beside: boolean;
  onBack?: () => void;
  onSplit?: () => void;
}) {
  const revisionNumber = revision?.match(/^\d+(?=:)/)?.[0];
  return <header className="workspace-editor-document-heading" data-inline={!path || undefined}>
    {path && <span title={path}>{path}</span>}
    {revision ? <small title={revision}>{revisionNumber ? `Revision ${revisionNumber}` : revision.slice(0, 8)}</small> : null}
    {readOnly ? <small>Read-only</small> : null}
    {onBack ? <WorkspaceActionButton label="Back to source" icon={<ArrowLeft />} action={onBack} /> : null}
    {onSplit ? <WorkspaceActionButton label={beside ? "Close beside" : "Open beside"} icon={beside ? <X /> : <Columns2 />} action={onSplit} /> : null}
  </header>;
}
