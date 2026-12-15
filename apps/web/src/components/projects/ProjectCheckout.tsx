import { useState } from "react";
import type { ProjectCheckoutAssociation } from "@openpond/contracts";
import { useErrorToast } from "../../app/AppToastContext";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import type { SidebarProjectItem } from "../../lib/app-models";
import { DropdownSelect } from "../DropdownSelect";
import { AppDialog } from "../dialogs/AppDialog";
import { FolderGit2 } from "../icons";
import { ProjectFolders, type BrowseProjectFolder, type ChangeProjectFolder } from "./ProjectFolders";
import "../../styles/projects/project-dialogs.css";

export type CheckoutChangeGuard = (association: ProjectCheckoutAssociation) => boolean;
type CheckoutDialog = { action: "associate" } | { action: "detach"; association: ProjectCheckoutAssociation };

export function ProjectCheckout({
  project, projects, onOpenProject, onAddLocalProject, onChangeFolder, onBrowseFolder, canChangeCheckout,
}: {
  project: SidebarProjectItem;
  projects: readonly SidebarProjectItem[];
  onOpenProject: (key: string) => void;
  onAddLocalProject: () => void;
  onChangeFolder?: ChangeProjectFolder;
  onBrowseFolder?: BrowseProjectFolder;
  canChangeCheckout?: CheckoutChangeGuard;
}) {
  const { checkouts, uploadedCheckouts, available, cloudError, error: membershipError, loading, changeCheckout } = useProjectMemberships();
  const [dialog, setDialog] = useState<CheckoutDialog | null>(null);
  const [selectedKey, setSelectedKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useErrorToast(cloudError, { prefix: "Project checkout" });
  useErrorToast(error, { prefix: "Project checkout", fallback: "The checkout could not be updated." });

  const isCloud = project.kind === "cloud";
  const association = checkouts.find(item => item.localProjectKey === project.id || item.cloudProjectKey === project.id);
  const counterpart = association && projects.find(item => item.id === (isCloud ? association.localProjectKey : association.cloudProjectKey));
  const local = project.kind === "local" ? project : counterpart?.kind === "local" ? counterpart : null;
  const mappedKeys = new Set(checkouts.map(item => isCloud ? item.localProjectKey : item.cloudProjectKey));
  const existing = projects.filter(item => item.kind !== project.kind);
  const choices = existing.filter(item => !mappedKeys.has(item.id));
  const suggestion = uploadedCheckouts.find(item => isCloud ? item.cloudProjectKey === project.id : item.localProjectKey === project.id);
  const suggestedKey = isCloud ? suggestion?.localProjectKey : suggestion?.cloudProjectKey;
  const selected = choices.find(item => item.id === selectedKey);
  const canChange = available && !cloudError && !membershipError;
  const canDetach = dialog?.action === "detach" && association?.cloudProjectKey === dialog.association.cloudProjectKey &&
    association.localProjectKey === dialog.association.localProjectKey;
  const dialogTitle = dialog?.action === "associate" ? "Associate checkout" : "Detach checkout";

  async function submit() {
    if (!dialog || !canChange) return;
    const next = dialog.action === "detach" ? canDetach && dialog.association : selected && {
      cloudProjectKey: isCloud ? project.id : selected.id,
      localProjectKey: isCloud ? selected.id : project.id,
    };
    if (!next) return;
    if (canChangeCheckout?.(next) === false) return;
    setBusy(true);
    setError(null);
    try {
      await changeCheckout(dialog.action === "detach" ? "detach_checkout" : "associate_checkout", next);
      setDialog(null);
    } catch (error) { setError(error); }
    finally { setBusy(false); }
  }

  return <>
    {isCloud || existing.length || association ? <section aria-labelledby="project-checkout-heading">
      <header className="project-resources-heading">
        <h2 id="project-checkout-heading">Checkout on this device</h2>
        {association && counterpart ? <button className="projects-cloud-button" type="button" disabled={!canChange || busy}
          onClick={() => { setError(null); setDialog({ action: "detach", association }); }}>Detach checkout</button> : choices.length ?
          <button className="projects-cloud-button" type="button" disabled={!canChange || busy} onClick={() => {
            setError(null);
            setSelectedKey(choices.find(item => item.id === suggestedKey)?.id ?? "");
            setDialog({ action: "associate" });
          }}><FolderGit2 size={15} aria-hidden /> Associate checkout</button> : isCloud && !existing.length ?
            <button className="projects-cloud-button" type="button" onClick={onAddLocalProject}>Add local project</button> : null}
      </header>
      {counterpart ? <div className="project-checkout-description">
        <button className="projects-name-button" type="button" onClick={() => onOpenProject(counterpart.id)}>
          <strong>{counterpart.project.name}</strong>
        </button>
        <p>Open either project on this device to browse the checkout’s folders in the Editor sidebar.</p>
      </div> : <p className="project-detail-empty" role="status">{loading ? "Loading checkout…" : isCloud ?
        existing.length && !choices.length ? "Your local projects are associated with other cloud projects."
          : "Associate an existing local project to browse its folders here." : "Associate a cloud project to browse these folders in its Editor sidebar."}</p>}
    </section> : null}
    {local ? <ProjectFolders key={local.id} project={local} onChange={onChangeFolder} onBrowse={onBrowseFolder} /> : null}
    {dialog ? <AppDialog ariaLabel={dialogTitle}
      className="training-dialog project-resource-dialog project-folder-dialog" dismissDisabled={busy} onClose={() => setDialog(null)}>
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <h2>{dialogTitle}</h2>
        {dialog.action === "associate" ? <>
          <p>Browse the local project’s folders in the Editor sidebar while the cloud project is selected.</p>
          <DropdownSelect topLayer searchable={choices.length > 6} dialogAutoFocus disabled={busy}
            label={isCloud ? "Local project" : "Cloud project"} value={selectedKey} onChange={setSelectedKey}
            options={[{ value: "", label: isCloud ? "Select a local project" : "Select a cloud project" },
              ...choices.map(item => ({ value: item.id, label: item.project.name,
                description: item.kind === "local" ? item.project.workspacePath : item.project.organizationName ?? undefined }))]} />
        </> : <p>Remove this checkout from the cloud project on this device.</p>}
        <footer className="project-resource-picker-footer">
          <button className="projects-cloud-button" type="button" disabled={busy} onClick={() => setDialog(null)}>Cancel</button>
          <button className="training-button" type="submit" disabled={busy || !canChange || (dialog.action === "associate" ? !selected : !canDetach)}>
            {dialogTitle}
          </button>
        </footer>
      </form>
    </AppDialog> : null}
  </>;
}
