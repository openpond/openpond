import { WorkspaceFrame } from "../workspace/ui/WorkspaceFrame";
import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { DropdownSelect } from "../DropdownSelect";
import { FileText, Maximize2, Minimize2, X } from "../icons";
import { Code2 } from "lucide-react";
import { contentHash } from "@openpond/harness/common";
import { WorkspaceActionButton } from "../workspace/ui/WorkspaceFrame";
import { useOpenWorkspaceSource } from "../workspace-diff/workspace-source-context";
import type { SkillSourceDocument } from "./skill-source-document";
import "../../styles/app-shell/native-skill-sidebar.css";

export function NativeSkillSidebar({
  expanded,
  skill,
  onClose,
  onResizeStart,
  onToggleExpanded,
}: {
  expanded: boolean;
  skill: SkillSourceDocument;
  onClose: () => void;
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleExpanded: () => void;
}) {
  const [selected, setSelected] = useState({ skill, path: "SKILL.md" });
  const openSource = useOpenWorkspaceSource();
  const file =
    skill.files?.find((file) => selected.skill === skill && file.path === selected.path) ??
    skill.files?.[0];
  const filePath = file?.path ?? skill.path;
  const body = file?.body ?? skill.body;
  const fileName = filePath.split("/").at(-1) ?? filePath;

  return (
    <WorkspaceFrame as="aside" panel="skill-source"
      className={`workspace-diff-panel native-skill-sidebar ${expanded ? "expanded" : ""}`}
      aria-label={`Skill source: ${skill.name}`}
    >
      {!expanded ? (
        <div
          className="workspace-diff-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize native skill source"
          onPointerDown={onResizeStart}
        />
      ) : null}
      <div className="workspace-diff-topbar native-skill-sidebar-topbar">
        {skill.files?.length ? (
          <DropdownSelect
            compact
            floating
            label="Skill file"
            value={filePath}
            options={skill.files.map((file) => ({ value: file.path, label: file.path }))}
            onChange={(path) => setSelected({ skill, path })}
          />
        ) : (
          <div className="workspace-diff-tabs" role="tablist" aria-label="Native skill files">
            <button className="workspace-diff-tab active" type="button" role="tab" aria-selected>
              <FileText size={14} />
              <span>{fileName}</span>
            </button>
          </div>
        )}
        <div className="workspace-diff-toolbar-actions">
          {openSource ? <WorkspaceActionButton label="Open skill file in Editor" icon={<Code2 />} action={() => openSource({
            kind: "native-skill", owner: skill.path, revision: contentHash(body), path: filePath, content: body,
          })} /> : null}
          <button
            className="diff-icon-button"
            type="button"
            title={expanded ? "Dock sidebar" : "Expand sidebar"}
            aria-label={expanded ? "Dock sidebar" : "Expand sidebar"}
            onClick={onToggleExpanded}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            className="diff-icon-button"
            type="button"
            title="Close skill source"
            aria-label="Close skill source"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      <div className="native-skill-sidebar-body">
        <header className="native-skill-source-header">
          <h2>{skill.name}</h2>
          <p>{skill.description}</p>
          <code>{filePath}</code>
        </header>
        <pre className="native-skill-markdown-source" aria-label={`${skill.name} Markdown source`}>
          <code>{body}</code>
        </pre>
      </div>
    </WorkspaceFrame>
  );
}
