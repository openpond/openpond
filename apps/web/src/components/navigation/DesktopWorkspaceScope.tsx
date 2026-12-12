import { Check, ChevronDown, FolderOpen, Home, Users } from "lucide-react";
import type { DesktopTrainingProject, DesktopTrainingProjectFolder } from "@openpond/contracts";
import type { DropdownOption, SidebarProjectItem } from "../../lib/app-models";
import { DropdownSelect } from "../DropdownSelect";
import { Cloud, Folder } from "../icons";
import { projectRepositoryUrl } from "../projects/project-links";
import { attachedChatProjects, setDefaultChatProject, useDefaultChatProject } from "../../hooks/useDesktopWorkspaceSelection";

function HostedProjectIcon({ local }: { local: boolean }) {
  return local ? <span className="project-cloud-folder" role="img" aria-label="Hosted project with local folders">
    <Folder size={15} aria-hidden /><Cloud size={10} aria-hidden />
  </span> : <Cloud size={15} aria-hidden />;
}

function SharedProjectIcon() {
  return <span className="project-shared-icon" role="img" aria-label="Shared with workspace"><Users size={13} aria-hidden /></span>;
}

export function DesktopWorkspaceScope({ activeProject, activeHostedProject, pendingProject, restoring, projects, hostedProjects, hostedFolders, accountBaseUrl, onOpen, onHome, onProject, onManage, onProjectDetails, onCreate }: {
  activeProject?: SidebarProjectItem;
  activeHostedProject?: DesktopTrainingProject;
  pendingProject?: { key: string; name?: string };
  restoring?: boolean;
  projects: SidebarProjectItem[];
  hostedProjects: readonly DesktopTrainingProject[];
  hostedFolders: readonly DesktopTrainingProjectFolder[];
  accountBaseUrl: string | null;
  onOpen: () => void;
  onHome: () => void;
  onProject: (id: string) => void;
  onManage: () => void;
  onProjectDetails: (id: string) => void;
  onCreate?: () => void;
}) {
  const defaultChatProject = useDefaultChatProject();
  const selected = activeHostedProject ? `training:${activeHostedProject.id}` : activeProject?.id ?? pendingProject?.key;
  const defaultChoices = activeProject ? [activeProject]
    : activeHostedProject ? attachedChatProjects(selected ?? null, projects, hostedFolders) : [];
  const selectedName = activeHostedProject?.name ?? activeProject?.project.name ??
    (pendingProject ? pendingProject.name ?? "Selected project" : null);
  const value = selected ? `project:${selected}` : restoring ? "restoring" : "home";
  const selectedCheck = (key: string) => key === value ? <Check size={14} aria-hidden /> : undefined;
  const local = new Map(projects.flatMap(item => item.kind === "local" ? [[item.id, item.project] as const] : []));
  const attached = new Map<string, Set<string>>();
  for (const folder of hostedFolders) {
    const project = local.get(folder.localProjectKey);
    if (!project) continue;
    const paths = attached.get(folder.projectKey) ?? new Set<string>();
    for (const path of project.sourceFolders ?? [project.workspacePath]) paths.add(path);
    attached.set(folder.projectKey, paths);
  }
  const attachedKeys = new Set(hostedFolders.map(folder => folder.localProjectKey));
  const sourceChoices = projects.filter(item => item.id === selected || !attachedKeys.has(item.id))
    .sort((left, right) => Number(right.pinned) - Number(left.pinned) || left.order - right.order).map(item => ({
    value: `project:${item.id}`, label: item.project.name,
    description: [item.id === defaultChatProject ? "Default for new chats" : null, item.kind === "local"
      ? (item.project.sourceFolders ?? [item.project.workspacePath]).join("\n")
      : projectRepositoryUrl(item, accountBaseUrl)].filter(Boolean).join("\n"),
    leadingIcon: item.kind === "local" ? <Folder size={15} aria-hidden /> : <Cloud size={15} aria-hidden />,
    trailingIcon: selectedCheck(`project:${item.id}`),
  }));
  const projectChoices = hostedProjects.filter(project => !project.archived).map(project => {
    const key = `training:${project.id}`;
    const paths = attached.get(key);
    return { value: `project:${key}`, label: project.name,
      description: paths ? [...paths].join("\n") : undefined,
      leadingIcon: <HostedProjectIcon local={Boolean(paths?.size)} />,
      trailingIcon: <>{project.ownerScope === "workspace" && <SharedProjectIcon />}{selectedCheck(`project:${key}`)}</>,
    };
  });
  const options: DropdownOption[] = [
    { value: "open", label: "Open…", action: true, leadingIcon: <FolderOpen size={15} aria-hidden /> },
    { value: "home", label: "Home / All projects", leadingIcon: <Home size={15} aria-hidden />, trailingIcon: selectedCheck("home") },
    ...(onCreate ? [{ value: "create", label: "New project…", action: true, leadingIcon: <Cloud size={15} aria-hidden /> }] : []),
    { value: "projects", label: "Manage projects…", action: true, leadingIcon: <Folder size={15} aria-hidden /> },
    ...defaultChoices.filter(project => project.id !== defaultChatProject).map(project => ({
      value: `set-default:${project.id}`, action: true, label: defaultChoices.length === 1
        ? "Set current project as default for new chats" : `Set ${project.project.name} as default for new chats`,
    })),
    ...(defaultChatProject ? [{ value: "clear-default", label: "Clear default chat project", action: true }] : []),
    ...projectChoices.map((choice, index) => ({ ...choice, separatorBefore: index === 0 })),
    ...sourceChoices.map((choice, index) => ({ ...choice, separatorBefore: index === 0 })),
  ];
  function choose(key: string) {
    if (key === "home") onHome();
    else if (key === "open") onOpen();
    else if (key === "projects") onManage();
    else if (key === "create") onCreate?.();
    else if (key.startsWith("set-default:")) setDefaultChatProject(key.slice("set-default:".length));
    else if (key === "clear-default") setDefaultChatProject(null);
    else if (key.startsWith("project:")) onProject(key.slice("project:".length));
  }
  const TriggerIcon = activeProject?.kind === "cloud" ? Cloud : activeProject || pendingProject ? Folder : Home;
  const selectedPaths = selected ? attached.get(selected) : undefined;
  const linkedHosted = activeProject && hostedProjects.find(project =>
    hostedFolders.some(folder => folder.localProjectKey === activeProject.id && folder.projectKey === `training:${project.id}`));
  const hostedDetail = activeHostedProject ?? linkedHosted;
  const hostedDetailId = hostedDetail ? `training:${hostedDetail.id}` : activeProject?.kind === "cloud" ? activeProject.id : null;
  const hostedDetailName = hostedDetail?.name ?? activeProject?.project.name;
  const selectedLocation = selectedPaths ? [...selectedPaths].join("\n")
    : activeProject?.kind === "local" ? (activeProject.project.sourceFolders ?? [activeProject.project.workspacePath]).join("\n")
      : activeProject ? projectRepositoryUrl(activeProject, accountBaseUrl) : null;
  const selectedDescription = [selectedName, activeHostedProject?.ownerScope === "workspace" ? "Shared with workspace" : null,
    selectedLocation].filter(Boolean).join("\n");
  return <div className="desktop-workspace-scope">
    <DropdownSelect label="Projects" description={selectedDescription || undefined} optionTooltips={false}
      className="workspace-project-picker" compact compactText floating topLayer
      floatingMenuWidth={360} floatingMenuMaxHeight={500} value={value} options={options}
      triggerContent={<>{!hostedDetailId && <TriggerIcon size={15} aria-hidden />}
        <span className="catalog-text">{selectedName ?? (restoring ? "Project scope pending" : "Home")}</span>
        {activeHostedProject?.ownerScope === "workspace" && <SharedProjectIcon />}<ChevronDown size={14} aria-hidden /></>}
      onChange={choose} />
    {hostedDetailId && <button type="button" className="desktop-rail-button workspace-hosted-project-details"
      aria-haspopup="dialog" aria-label={`Manage ${hostedDetailName}`}
      onClick={() => onProjectDetails(hostedDetailId)}>
      <HostedProjectIcon local={Boolean(hostedDetail && attached.get(hostedDetailId)?.size)} />
    </button>}
  </div>;
}
