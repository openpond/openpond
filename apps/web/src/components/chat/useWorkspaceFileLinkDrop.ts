import { useEffect, type RefObject } from "react";
import { isWorkspaceFileDrag, takeWorkspaceFileDrag } from "../../lib/workspace-file-drag";

export function useWorkspaceFileLinkDrop(
  composer: RefObject<HTMLFormElement | null> | null,
  owner: string,
  insertLink: (link: string) => void,
) {
  useEffect(() => {
    const form = composer?.current;
    if (!form) return;
    const target = form.closest<HTMLElement>("[data-workspace-panel='chat']") ?? form;
    const clear = () => { delete form.dataset.workspaceFileDrop; };

    const hover = (event: DragEvent) => {
      if (!isWorkspaceFileDrag(event.dataTransfer, owner) || !event.dataTransfer) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      form.dataset.workspaceFileDrop = "";
    };

    function leave(event: DragEvent) {
      if (!(event.relatedTarget instanceof Node) || !target.contains(event.relatedTarget)) clear();
    }

    function drop(event: DragEvent) {
      clear();
      const link = takeWorkspaceFileDrag(event.dataTransfer, owner);
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      insertLink(link);
    }

    target.addEventListener("dragover", hover);
    target.addEventListener("dragleave", leave);
    target.addEventListener("drop", drop, true);
    window.addEventListener("dragend", clear);
    return () => {
      clear();
      target.removeEventListener("dragover", hover);
      target.removeEventListener("dragleave", leave);
      target.removeEventListener("drop", drop, true);
      window.removeEventListener("dragend", clear);
    };
  }, [composer, insertLink, owner]);
}
