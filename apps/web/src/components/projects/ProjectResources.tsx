import { useDeferredValue, useMemo, useState } from "react";
import type { ProjectMembership, ProjectMembershipResource, Session } from "@openpond/contracts";
import type { ClientConnection } from "../../api";
import { useErrorToast } from "../../app/AppToastContext";
import { useProjectMemberships } from "../../hooks/useProjectMemberships";
import type { hostedModelScope } from "../../lib/hosted-model-scope";
import { DropdownSelect } from "../DropdownSelect";
import { CreationDialog } from "../dialogs/CreationDialog";
import { Plus, RefreshCw } from "../icons";
import { CatalogRefreshButton } from "../labs/workspace/CatalogRefreshButton";
import { CatalogText } from "../labs/CatalogIndicators";
import {
  localProjectBenchmarkResources,
  projectResourceKey,
  projectResourceKinds,
  useProjectResourceCatalog,
  type ProjectResourceCatalogScope,
  type ProjectResourceKind,
} from "./project-resource-catalog";
import "../../styles/projects/project-dialogs.css";

export type ProjectResourcesProps = {
  project: { id: string; name: string; archived?: boolean };
  connection: ClientConnection | null;
  scope: ProjectResourceCatalogScope;
  sessions: readonly Session[];
  workspace: ReturnType<typeof hostedModelScope>;
};

const kindLabels: Record<ProjectResourceKind, string> = {
  model: "Model",
  benchmark: "Benchmark",
  dataset: "Dataset",
  grader: "Grader",
};

function displayLocation(resource: ProjectMembershipResource) {
  return resource.location === "local" ? "Desktop" : "Hosted";
}

function resourceName(resource: ProjectMembershipResource) {
  return resource.label ?? resource.id;
}

function resourceNameCounts(resources: readonly ProjectMembershipResource[]) {
  const counts = new Map<string, number>();
  for (const resource of resources) {
    const name = resourceName(resource);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

function ResourceName({ resource, disambiguate }: { resource: ProjectMembershipResource; disambiguate: boolean }) {
  const name = resourceName(resource);
  const id = resource.id;
  return <span className="project-resource-name">
    <strong><CatalogText compact label={name} /></strong>
    {disambiguate && name !== id ? <small>{id.length > 30 ? `${id.slice(0, 16)}…${id.slice(-8)}` : id}</small> : null}
  </span>;
}

export function ProjectResources({ project, connection, scope, sessions, workspace }: ProjectResourcesProps) {
  const memberships = useProjectMemberships();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  useErrorToast(memberships.error, { prefix: "Project resources" });
  useErrorToast(actionError, { prefix: "Project resources", fallback: "The resource link could not be updated." });

  const modelNames = useMemo(() => new Map(scope.models.map(model => [model.id, model.name])), [scope.models]);
  const benchmarkNames = useMemo(() => new Map(localProjectBenchmarkResources(sessions, workspace)
    .map(benchmark => [benchmark.id, benchmark.label])), [sessions, workspace]);
  const trainingProject = project.id.startsWith("training:");
  const linked = memberships.membershipsFor(project.id).map(membership => {
    const { resource } = membership;
    const name = resource.location !== "local" ? undefined : resource.kind === "model" ? modelNames.get(resource.id)
      : resource.kind === "benchmark" ? benchmarkNames.get(resource.id) : undefined;
    return name ? { ...membership, resource: { ...resource, label: name } } : membership;
  });
  const nameCounts = resourceNameCounts(linked.map(item => item.resource));

  async function unlink(membership: ProjectMembership) {
    setActionError(null);
    setBusy(true);
    try { await memberships.unlink(membership); }
    catch (error) { setActionError(error); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="project-linked-resources">
      <header className="project-resources-heading">
        <h2 id="project-linked-resources">Linked resources</h2>
        <div className="project-folder-actions">
          <button className="projects-cloud-button" type="button" disabled={!connection || memberships.refreshing || busy}
            onClick={memberships.refresh} aria-label="Refresh linked resources" title="Refresh linked resources">
            <RefreshCw size={14} aria-hidden /> {memberships.error ? "Retry" : "Refresh"}
          </button>
          <button className="projects-cloud-button" type="button" disabled={!memberships.available || busy || project.archived}
            onClick={() => setPickerOpen(true)}><Plus size={15} aria-hidden /> Link resources</button>
        </div>
      </header>
      <p className="project-scope-description">{trainingProject
        ? "Hosted resources follow this project. Local resources stay on this device."
        : "Resource links are stored on this device."}</p>
      {linked.length ? <div className="project-detail-table-frame">
        <table className="project-detail-table project-resource-table">
          <thead><tr><th scope="col">Resource</th><th scope="col">Type</th><th scope="col">Location</th>
            <th scope="col" aria-label="Resource actions" /></tr></thead>
          <tbody>{linked.map(membership => {
            const { projectKey, resource } = membership;
            const name = resourceName(resource);
            const disambiguate = (nameCounts.get(name) ?? 0) > 1;
            const rowLabel = `${name}${disambiguate ? ` (${resource.id})` : ""}`;
            return <tr key={JSON.stringify([projectKey, projectResourceKey(resource)])}>
              <td><ResourceName resource={resource} disambiguate={disambiguate} /></td>
              <td>{kindLabels[resource.kind]}</td>
              <td>{membership.source === "hosted" ? "Hosted project" : membership.source === "device" ? "On this device" : trainingProject ? "Private link" : displayLocation(resource)}</td>
              <td>{membership.source === "device" ? null : membership.canUnlink === false ? "Private draft" : <button type="button" className="projects-cloud-button" disabled={busy || !memberships.available || project.archived}
                aria-label={`Unlink ${rowLabel}`} title="Remove the link from this project"
                onClick={() => void unlink(membership)}>Unlink</button>}</td>
            </tr>;
          })}</tbody>
        </table>
      </div> : <p className="project-detail-empty" role="status">{memberships.loading ? "Loading linked resources…" :
        memberships.error ? "No linked resources available." : "No linked resources."}</p>}

      {pickerOpen && connection ? <ProjectResourcePicker project={project} connection={connection} scope={scope}
        sessions={sessions} workspace={workspace} linked={linked.map(item => item.resource)}
        available={memberships.available && !project.archived} onLink={resource => memberships.link(project.id, resource)}
        onClose={() => setPickerOpen(false)} /> : null}
  </section>;
}

function ProjectResourcePicker({
  project, connection, scope, sessions, workspace, linked, available, onLink, onClose,
}: Omit<ProjectResourcesProps, "connection"> & {
  connection: ClientConnection;
  linked: readonly ProjectMembershipResource[];
  available: boolean;
  onLink: (resource: ProjectMembershipResource) => Promise<void>;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<ProjectResourceKind>("model");
  const [search, setSearch] = useState("");
  const [linking, setLinking] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const trainingProject = project.id.startsWith("training:");
  const catalog = useProjectResourceCatalog({ connection, scope, kind, search: useDeferredValue(search.trim()), sessions, workspace,
    trainingProjectKey: trainingProject ? project.id : undefined });
  useErrorToast(catalog.error, { prefix: "Resource catalog" });
  useErrorToast(error, { fallback: "The resource could not be linked." });
  const linkedKeys = new Set(linked.map(projectResourceKey));
  const nameCounts = resourceNameCounts(catalog.resources);

  async function linkResource(resource: ProjectMembershipResource, key: string) {
    setLinking(key);
    setError(null);
    try { await onLink(resource); }
    catch (error) { setError(error); }
    finally { setLinking(null); }
  }

  return <CreationDialog ariaLabel="Link project resources" className="training-dialog project-resource-dialog"
    dismissDisabled={linking !== null} onClose={onClose}>
    <h2>Link resources to {project.name}</h2>
    <div className="project-resource-picker-controls">
      <DropdownSelect compact floating topLayer label="Resource type" value={kind} options={[...projectResourceKinds]}
        onChange={value => {
          const type = projectResourceKinds.find(item => item.value === value);
          if (type) {
            setKind(type.value);
            setSearch("");
          }
        }} />
      <input type="search" aria-label="Search resources" data-autofocus placeholder="Search resources"
        maxLength={100} value={search} onChange={event => setSearch(event.target.value)} />
    </div>
    <div className="project-detail-table-frame project-resource-picker-table">
      <table className="project-detail-table project-resource-table">
        <thead><tr><th scope="col">{kindLabels[kind]}</th><th scope="col">Location</th><th scope="col" aria-label="Link status" /></tr></thead>
        <tbody>{catalog.resources.map(resource => {
          const key = projectResourceKey(resource);
          const added = linkedKeys.has(key);
          const duplicate = (nameCounts.get(resourceName(resource)) ?? 0) > 1;
          const linkLabel = trainingProject && resource.location === "hosted" ? "Link to project" : "Link on this device";
          return <tr key={key}>
            <td><ResourceName resource={resource} disambiguate={duplicate} /></td>
            <td>{displayLocation(resource)}</td>
            <td>{added ? "Linked" : <button className="projects-cloud-button" type="button"
              disabled={linking !== null || !available}
              aria-label={`Link ${resourceName(resource)}${duplicate ? ` (${resource.id})` : ""}`}
              onClick={() => void linkResource(resource, key)}>{linking === key ? "Linking…" : linkLabel}</button>}</td>
          </tr>;
        })}{catalog.resources.length === 0 ? <tr><td colSpan={3} role="status">
          {catalog.loading ? "Loading resources…" : "No matching resources."}
        </td></tr> : null}</tbody>
      </table>
    </div>
    <footer className="project-resource-picker-footer">
      <CatalogRefreshButton label="resource catalog" snapshots={catalog.snapshots} error={Boolean(catalog.error)}
        fetching={catalog.fetching} onRefresh={() => void catalog.refresh()} />
      {catalog.more ? <button className="projects-cloud-button" type="button" disabled={catalog.loadingMore}
        onClick={() => void catalog.loadMore()}>{catalog.loadingMore ? "Loading…" : "Load more"}</button> : null}
      <button className="training-button" type="button" disabled={linking !== null} onClick={onClose}>Done</button>
    </footer>
  </CreationDialog>;
}
