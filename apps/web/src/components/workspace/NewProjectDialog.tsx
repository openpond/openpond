import type { NewProjectMode } from "../../app/app-state";
import { useErrorToast } from "../../app/AppToastContext";
import { useState } from "react";
import { CreationDialog } from "../dialogs/CreationDialog";
import { Cloud, Folder, FolderOpen, FolderPlus, Monitor, X } from "../icons";
import "../../styles/projects/project-dialogs.css";

type ProjectCollection = { name: string; sourceFolders: string[]; primaryFolder: string };

type NewProjectDialogProps = {
  open: boolean;
  mode?: NewProjectMode;
  name: string;
  path: string;
  directory: string;
  cloudDestination?: string | null;
  busy: boolean;
  onNameChange: (value: string) => void;
  onPathChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (collection?: ProjectCollection) => Promise<boolean | undefined>;
};

export function NewProjectDialog({
  open,
  mode = "local",
  name,
  path,
  directory,
  cloudDestination,
  busy,
  onNameChange,
  onPathChange,
  onClose,
  onSubmit,
}: NewProjectDialogProps) {
  const [folders, setFolders] = useState<string[]>([]);
  const [primaryFolder, setPrimaryFolder] = useState("");
  const [formError, setFormError] = useState<unknown>(null);
  const [manualPathOpen, setManualPathOpen] = useState(false);
  useErrorToast(formError);
  if (!open) return null;
  const isCloud = mode === "cloud";
  const isExistingLocal = mode === "existing-local";
  const Icon = isCloud ? Cloud : isExistingLocal ? FolderOpen : FolderPlus;
  const title = isCloud ? "New Cloud Project" : isExistingLocal ? "Create project" : "New Local Project";
  const description = isCloud
    ? cloudDestination ? `Create a hosted project in ${cloudDestination}.` : "Select a workspace where you can manage cloud projects."
    : "Create a new local Git project and add it to Projects.";
  const hasNativePicker = Boolean(window.openpond?.selectFolder);
  const sourceLabel = hasNativePicker ? "This computer" : "Connected computer";
  const addFolder = async () => {
    if (!hasNativePicker && !manualPathOpen) {
      setManualPathOpen(true);
      return;
    }
    try {
      setFormError(null);
      const selected = hasNativePicker ? await window.openpond!.selectFolder!() : { path: path.trim(), canceled: false };
      const folder = selected.path?.trim();
      if (!folder || selected.canceled) return;
      if (folders.includes(folder)) { setFormError("This folder is already selected."); return; }
      setFolders((current) => [...current, folder]);
      if (!primaryFolder) setPrimaryFolder(folder);
      if (!name.trim()) onNameChange(folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder);
      if (!hasNativePicker) { onPathChange(""); setManualPathOpen(false); }
    } catch (error) {
      setFormError(error);
    }
  };
  const primaryDisabled = busy || (isCloud && !cloudDestination) || (isExistingLocal ? !name.trim() || folders.length === 0 : !name.trim());
  const primaryLabel = busy ? "Creating" : isCloud ? "Create Cloud Project" : "Create project";
  return (
    <CreationDialog ariaLabel={title} className={`git-dialog new-project-dialog${isExistingLocal ? " new-project-collection" : ""}`} dismissDisabled={busy} onClose={onClose}>
      <form
        className="new-project-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (primaryDisabled) return;
          setFormError(null);
          try {
            await onSubmit(isExistingLocal ? { name: name.trim(), sourceFolders: folders, primaryFolder } : undefined);
          } catch (error) {
            setFormError(error);
          }
        }}
      >
        <button className="git-dialog-close" aria-label="Close new project" disabled={busy} type="button" onClick={onClose}>
          <X size={14} />
        </button>
        {!isExistingLocal ? <div className="git-dialog-icon"><Icon size={18} /></div> : null}
        <h2>{title}</h2>
        {!isExistingLocal ? <p>{description}</p> : null}
        {isExistingLocal ? (
          <>
            <label className="new-project-name-field">
              <Folder size={16} aria-hidden="true" />
              <input data-autofocus aria-label="Project name" disabled={busy} value={name} onChange={(event) => onNameChange(event.target.value)} placeholder="Project name" />
            </label>
            <div className="new-project-source-heading"><span>Source folders</span>{folders.length ? <span><Monitor size={15} aria-hidden="true" />{sourceLabel}</span> : null}</div>
            <div className={`new-project-source-box${folders.length ? " populated" : " empty"}`}>
              {folders.length === 0 ? (
                <div className="new-project-empty-source">
                  <span>Add a folder on {hasNativePicker ? "this" : "the connected"} computer</span>
                  <button type="button" disabled={busy} onClick={() => void addFolder()}><FolderPlus size={14} aria-hidden="true" />Add</button>
                </div>
              ) : (
                <ul className="new-project-folder-list">
                  {folders.map((folder) => (
                    <li key={folder} className="new-project-folder-row">
                      <Folder size={15} aria-hidden="true" />
                      <span title={folder} aria-label={folder}>{folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder}</span>
                      {primaryFolder === folder ? <span className="new-project-primary-pill">Working directory</span> : <button className="new-project-make-primary" type="button" disabled={busy} onClick={() => setPrimaryFolder(folder)}>Set working directory</button>}
                      <button className="new-project-remove" type="button" disabled={busy} aria-label={`Remove ${folder}`} onClick={() => {
                        setFolders((current) => {
                          const next = current.filter((item) => item !== folder);
                          if (primaryFolder === folder) setPrimaryFolder(next[0] ?? "");
                          return next;
                        });
                      }}><X size={14} aria-hidden="true" /></button>
                    </li>
                  ))}
                </ul>
              )}
              {folders.length ? <button className="new-project-add-row" type="button" disabled={busy} onClick={() => void addFolder()}><FolderPlus size={15} aria-hidden="true" />Add folder</button> : null}
              {manualPathOpen ? <label className="new-project-manual-path"><span>Folder path on connected computer</span><input value={path} onChange={(event) => onPathChange(event.target.value)} placeholder="/path/to/folder" onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void addFolder(); } }} /><button type="button" disabled={!path.trim()} onClick={() => void addFolder()}>Add folder</button></label> : null}
            </div>
            <p>Project agents can access the folders you add here.</p>
          </>
        ) : (
          <>
            <label className="git-dialog-field">
              <span>Project name</span>
              <input
                data-autofocus
                disabled={busy}
                placeholder="New project"
                value={name}
                onChange={(event) => onNameChange(event.target.value)}
              />
            </label>
            <div className="git-dialog-row">
              <span>Location</span>
              <strong className="git-dialog-path">{isCloud ? "OpenPond Cloud" : directory}</strong>
            </div>
          </>
        )}
        <div className="new-project-footer">
          <button className="new-project-cancel" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="git-dialog-primary" disabled={primaryDisabled} type="submit">{primaryLabel}</button>
        </div>
      </form>
    </CreationDialog>
  );
}
