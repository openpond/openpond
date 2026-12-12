const workspaceFileType = "application/x-openpond-workspace-file";

// Only this renderer can resolve the opaque drag ID to a project file link.
let currentDrag: { id: string; owner: string; link: string } | null = null;

export function beginWorkspaceFileDrag(transfer: DataTransfer, owner: string, link: string) {
  const id = crypto.randomUUID();
  currentDrag = { id, owner, link };
  transfer.effectAllowed = "copy";
  transfer.setData(workspaceFileType, id);
}

export function endWorkspaceFileDrag() {
  currentDrag = null;
}

export function isWorkspaceFileDrag(transfer: DataTransfer | null, owner: string) {
  return currentDrag?.owner === owner && Boolean(transfer?.types.includes(workspaceFileType));
}

export function takeWorkspaceFileDrag(transfer: DataTransfer | null, owner: string) {
  const drag = currentDrag;
  if (!drag || drag.owner !== owner || transfer?.getData(workspaceFileType) !== drag.id) return null;
  endWorkspaceFileDrag();
  return drag.link;
}
