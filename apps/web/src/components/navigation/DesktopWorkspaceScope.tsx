import { Check, ChevronDown, FolderOpen, Home } from "lucide-react";
import type { DesktopTrainingProject } from "@openpond/contracts";
import type { DropdownOption, SidebarProjectItem } from "../../lib/app-models";
import { DropdownSelect } from "../DropdownSelect";
import { Cloud, Folder } from "../icons";

export function DesktopWorkspaceScope({ activeProject, activeHostedProject, pendingProject, projects, hostedProjects, onOpen, onHome, onProject, onCreate }: {
  activeProject?: SidebarProjectItem;
  activeHostedProject?: DesktopTrainingProject;
  pendingProject?: { key: string; name?: string };
  projects: SidebarProjectItem[];
  hostedProjects: readonly DesktopTrainingProject[];
  onOpen: () => void;
  onHome: () => void;
  onProject: (id: string | null) => void;
  onCreate?: () => void;
}) {
  const selected = activeHostedProject ? `training:${activeHostedProject.id}` : activeProject?.id ?? pendingProject?.key;
  const selectedName = activeHostedProject?.name ?? activeProject?.project.name ??
    (pendingProject ? pendingProject.name ?? "Selected project" : null);
  const value = selected ? `project:${selected}` : "home";
  const selectedCheck = (key: string) => key === value ? <Check size={14} aria-hidden /> : undefined;
  const repeatedNames = new Set<string>();
  const names = new Set<string>();
  for (const item of projects) {
    if (names.has(item.project.name)) repeatedNames.add(item.project.name);
    names.add(item.project.name);
  }
  const sourceChoices = [...projects].sort((left, right) => Number(right.pinned) - Number(left.pinned) || left.order - right.order).map(item => ({
    value: `project:${item.id}`, label: item.project.name,
    description: item.kind === "local" ? (repeatedNames.has(item.project.name) ? item.project.workspacePath : "Local folder") : "Repository",
    leadingIcon: item.kind === "local" ? <Folder size={15} aria-hidden /> : <Cloud size={15} aria-hidden />,
    trailingIcon: selectedCheck(`project:${item.id}`),
  }));
  const projectChoices = hostedProjects.filter(project => !project.archived).map(project => ({
    value: `project:training:${project.id}`, label: project.name,
    description: project.ownerScope === "personal" ? "Personal project" : "Shared project",
    leadingIcon: <Cloud size={15} aria-hidden />,
    trailingIcon: selectedCheck(`project:training:${project.id}`),
  }));
  const options: DropdownOption[] = [
    { value: "open", label: "Open…", action: true, leadingIcon: <FolderOpen size={15} aria-hidden /> },
    { value: "home", label: "Home / All projects", leadingIcon: <Home size={15} aria-hidden />, trailingIcon: selectedCheck("home") },
    ...(onCreate ? [{ value: "create", label: "New project…", action: true, leadingIcon: <Cloud size={15} aria-hidden /> }] : []),
    { value: "projects", label: "Manage projects…", action: true, leadingIcon: <Folder size={15} aria-hidden /> },
    ...projectChoices.map((choice, index) => ({ ...choice, separatorBefore: index === 0 })),
    ...sourceChoices.map((choice, index) => ({ ...choice, separatorBefore: index === 0 })),
  ];
  function choose(key: string) {
    if (key === "home") onHome();
    else if (key === "open") onOpen();
    else if (key === "projects") onProject(null);
    else if (key === "create") onCreate?.();
    else if (key.startsWith("project:")) onProject(key.slice("project:".length));
  }
  const TriggerIcon = activeHostedProject || activeProject?.kind === "cloud" ? Cloud : activeProject || pendingProject ? Folder : Home;
  return <div className="desktop-workspace-scope">
    <DropdownSelect label="Projects" className="workspace-project-picker" compact floating topLayer
      floatingMenuWidth={360} floatingMenuMaxHeight={500} value={value} options={options}
      triggerContent={<><TriggerIcon size={15} aria-hidden /><span>{selectedName ?? "Home"}</span><ChevronDown size={14} aria-hidden /></>}
      onChange={choose} />
  </div>;
}
