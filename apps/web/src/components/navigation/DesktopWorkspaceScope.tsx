import { Check, ChevronDown, FolderOpen, Home } from "lucide-react";
import type { DropdownOption, SidebarProjectItem } from "../../lib/app-models";
import { DropdownSelect } from "../DropdownSelect";
import { Cloud, Folder } from "../icons";

export function DesktopWorkspaceScope({ activeProject, projects, onOpen, onHome, onProject }: {
  activeProject?: SidebarProjectItem;
  projects: SidebarProjectItem[];
  onOpen: () => void;
  onHome: () => void;
  onProject: (id: string | null) => void;
}) {
  const value = activeProject ? `project:${activeProject.id}` : "home";
  const selectedCheck = (key: string) => key === value ? <Check size={14} aria-hidden /> : undefined;
  const repeatedNames = new Set<string>();
  const names = new Set<string>();
  for (const item of projects) {
    if (names.has(item.project.name)) repeatedNames.add(item.project.name);
    names.add(item.project.name);
  }
  const projectChoices = [...projects].sort((left, right) => Number(right.pinned) - Number(left.pinned) || left.order - right.order).map(item => ({
    value: `project:${item.id}`, label: item.project.name,
    description: repeatedNames.has(item.project.name)
      ? item.kind === "local" ? `On this device · ${item.project.workspacePath}` : `Cloud · ${item.project.id.slice(-8)}`
      : undefined,
    leadingIcon: item.kind === "local" ? <Folder size={15} aria-hidden /> : <Cloud size={15} aria-hidden />,
    trailingIcon: selectedCheck(`project:${item.id}`),
  }));
  const options: DropdownOption[] = [
    { value: "open", label: "Open…", action: true, leadingIcon: <FolderOpen size={15} aria-hidden /> },
    { value: "home", label: "Home", leadingIcon: <Home size={15} aria-hidden />, trailingIcon: selectedCheck("home") },
    ...(activeProject ? [{ value: "manage", label: "Manage project…", action: true, leadingIcon: <Folder size={15} aria-hidden /> }] : []),
    { value: "projects", label: "All projects", action: true, leadingIcon: <Folder size={15} aria-hidden /> },
    ...projectChoices.map((choice, index) => ({ ...choice, separatorBefore: index === 0 })),
  ];
  function choose(key: string) {
    if (key === "home") onHome();
    else if (key === "open") onOpen();
    else if (key === "projects") onProject(null);
    else if (key === "manage" && activeProject) onProject(activeProject.id);
    else if (key.startsWith("project:")) onProject(key.slice("project:".length));
  }
  const TriggerIcon = !activeProject ? Home : activeProject.kind === "cloud" ? Cloud : Folder;
  return <div className="desktop-workspace-scope">
    <DropdownSelect label="Project" className="workspace-project-picker" compact floating topLayer
      floatingMenuWidth={360} floatingMenuMaxHeight={500} value={value} options={options}
      triggerContent={<><TriggerIcon size={15} aria-hidden /><span>{activeProject?.project.name ?? "Home"}</span><ChevronDown size={14} aria-hidden /></>}
      onChange={choose} />
  </div>;
}
