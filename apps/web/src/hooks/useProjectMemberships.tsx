import { recordQuery } from "../lib/runtime-performance";
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ProjectMembershipListSchema,
  ProjectMembershipProjectKeySchema,
  DesktopProjectAvailableResourcesSchema,
  projectResourceIdentity,
  projectFolderWorkspaceId,
  type AccountState,
  type DesktopTrainingProjectFolder,
  type LocalProject,
  type OpenPondProfileState,
  type ProjectCheckoutAssociation,
  type ProjectMembership,
  type ProjectMembershipResource,
  type ProjectMembershipScope,
  type TrainingNavigationResponse,
} from "@openpond/contracts";
import { ApiRequestError, apiFetch, type ClientConnection } from "../api/api-client";
import { ConnectionRequestError } from "../api/connection-status";
import { connectionQueryScope } from "../lib/query-scope";
import type { FileDraft } from "../components/workspace-diff/workspace-diff-panel-model";

export type ProjectInventoryBlock = "pending" | "unavailable" | null;

type ProjectMemberships = {
  scope: ProjectMembershipScope | null;
  workspaceName: string | null;
  hostedActivity?: ReturnType<typeof ProjectMembershipListSchema.parse>["hostedActivity"];
  retainedEvaluations?: ReturnType<typeof ProjectMembershipListSchema.parse>["retainedEvaluations"];
  checkoutDrafts?: Map<string, Record<string, FileDraft>>;
  projectKey: string | null;
  inventoryBlock: ProjectInventoryBlock;
  owner: string;
  scopedModelProjects: TrainingNavigationResponse["projects"];
  sourceFolders: readonly { path: string; projectName: string; workspaceId: string; unavailable: boolean }[];
  unavailableFolders: ReadonlySet<string>;
  recheckFolders(): void;
  checkouts: readonly ProjectCheckoutAssociation[];
  uploadedCheckouts: readonly ProjectCheckoutAssociation[];
  loading: boolean;
  refreshing: boolean;
  available: boolean;
  authorityLost: boolean;
  error: unknown;
  cloudError: string | null;
  membershipsFor(projectKey: string | null): readonly ProjectMembership[];
  has(projectKey: string, resource: ProjectMembershipResource): boolean;
  link(projectKey: string, resource: ProjectMembershipResource): Promise<void>;
  unlink(membership: ProjectMembership): Promise<void>;
  changeCheckout(action: "associate_checkout" | "detach_checkout", association: ProjectCheckoutAssociation): Promise<void>;
  linkDraftResource(sessionId: string, resource: ProjectMembershipResource): Promise<void>;
  availableHostedResources(projectKey: string, kind: ProjectMembershipResource["kind"],
    search?: string, cursor?: string, signal?: AbortSignal): Promise<ReturnType<typeof DesktopProjectAvailableResourcesSchema.parse>>;
  refresh(): void;
};

const noMemberships: readonly ProjectMembership[] = [];
const noCheckouts: readonly ProjectCheckoutAssociation[] = [];
type MembershipSnapshot = ReturnType<typeof ProjectMembershipListSchema.parse> & { revision?: string };
const membershipStaleTime = 15_000;
const unavailable = async () => { throw new Error("Wait for OpenPond to reconnect to the project."); };
const MembershipContext = createContext<ProjectMemberships>({
  scope: null,
  workspaceName: null,
  projectKey: null,
  inventoryBlock: null,
  owner: "disconnected",
  scopedModelProjects: [],
  sourceFolders: [],
  unavailableFolders: new Set(),
  recheckFolders: () => {},
  checkouts: noCheckouts,
  uploadedCheckouts: noCheckouts,
  loading: false,
  refreshing: false,
  available: false,
  authorityLost: false,
  error: null,
  cloudError: null,
  membershipsFor: () => noMemberships,
  has: () => false,
  link: unavailable,
  unlink: unavailable,
  changeCheckout: unavailable,
  linkDraftResource: unavailable,
  availableHostedResources: unavailable,
  refresh: () => {},
});

export function projectMembershipScope(
  account: AccountState | undefined,
  profile: OpenPondProfileState | undefined,
  workspaceId: string | null,
): ProjectMembershipScope | null {
  if (!account || account.state === "auth_error" || account.state === "signed_in" && !account.profile?.id) return null;
  const signedIn = account.state === "signed_in";
  return {
    profileId: profile?.activeProfile ?? "default",
    profileRepoPath: profile?.repoPath ?? null,
    actorId: signedIn ? account.profile?.id?.trim() ?? null : null,
    accountHandle: signedIn ? account.activeProfile?.handle?.trim() ?? null : null,
    accountBaseUrl: signedIn ? account.activeProfile?.baseUrl?.trim() ?? null : null,
    apiBaseUrl: signedIn ? account.apiBaseUrl?.trim() ?? null : null,
    teamId: signedIn ? workspaceId : null,
  };
}

export function isTemporaryProjectReadError(error: unknown) {
  return error instanceof ConnectionRequestError || error instanceof ApiRequestError &&
    [429, 502, 503, 504].includes(error.status);
}

// Catalog and membership reads can briefly fail together during reconnect or
// a burst of hosted requests. Permission failures still fail immediately.
export const projectReadRetry = {
  retry: (attempt: number, error: unknown) => attempt < 3 && isTemporaryProjectReadError(error),
  retryDelay: (attempt: number, error: unknown) =>
    (error instanceof ApiRequestError && error.status === 429 ? 5_000 : 1_000) * 2 ** attempt,
};

export const projectMembershipQueryKey = (connection: ClientConnection | null) =>
  ["project-memberships", connectionQueryScope(connection)] as const;

type ProjectMembershipSource = {
  connection: ClientConnection | null;
  scope: ProjectMembershipScope | null;
  workspaceName: string | null;
  scopedModelProjects: TrainingNavigationResponse["projects"];
  trainingFolders: readonly DesktopTrainingProjectFolder[];
  localProjects: readonly LocalProject[];
  unavailableFolders: ReadonlySet<string>;
  recheckFolders(): void;
};

const ProjectMembershipSourceContext = createContext<ProjectMembershipSource | null>(null);

export function ProjectMembershipProvider({ children, projectKey, collectionVisible, selectionBlock, pendingHostedProjectKey, ...source }: ProjectMembershipSource & {
  children: ReactNode;
  projectKey: string | null;
  collectionVisible: boolean;
  selectionBlock?: ProjectInventoryBlock;
  pendingHostedProjectKey?: string | null;
}) {
  const { connection, scope, scopedModelProjects, trainingFolders, localProjects, unavailableFolders, recheckFolders } = source;
  const queryClient = useQueryClient();
  const connectionScope = connectionQueryScope(connection);
  const scopeIdentity = JSON.stringify(scope);
  const owner = JSON.stringify([connectionScope, scopeIdentity]);
  const parent = useContext(MembershipContext);
  // Switching project layouts remounts MainPane. Keep dirty local files above
  // that boundary, and forget them when the authenticated scope changes.
  const ownedDrafts = useMemo(() => new Map<string, Record<string, FileDraft>>(), [owner]);
  const checkoutDrafts = parent.owner === owner ? parent.checkoutDrafts ?? ownedDrafts : ownedDrafts;
  const scopeQueryKey = useMemo(() => ["project-memberships", connectionScope, scopeIdentity] as const,
    [connectionScope, scopeIdentity]);
  // The exact membership read can run while the catalog verifies the retained selection.
  const pendingLookup = scope?.actorId && scope.teamId && pendingHostedProjectKey?.startsWith("training:") &&
    ProjectMembershipProjectKeySchema.safeParse(pendingHostedProjectKey).success ? pendingHostedProjectKey : null;
  const lookupKey = projectKey ?? pendingLookup;
  const queryKey = [...scopeQueryKey, lookupKey] as const;
  const retainedOperations = useRef(new Map<string, string>());
  const membershipsQuery = useQuery({
    queryKey,
    enabled: Boolean(connection && scope && (lookupKey || collectionVisible)),
    staleTime: membershipStaleTime,
    gcTime: 60_000,
    refetchOnWindowFocus: true,
    // A management dialog nested under the same project shares its observer.
    refetchInterval: projectKey && !projectKey.startsWith("local:") && scope?.teamId &&
      !(parent.owner === owner && parent.projectKey === projectKey) ? 30_000 : false,
    refetchIntervalInBackground: false,
    ...projectReadRetry,
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<MembershipSnapshot>(queryKey);
      const revision = encodeURIComponent(previous?.revision ?? "");
      const started = performance.now();
      const response = await apiFetch<unknown>(connection!, `/v1/project-memberships?revision=${revision}`, {
        method: "POST",
        body: JSON.stringify({ action: "list", scope, projectKey: lookupKey }),
        signal,
      });
      const snapshot = response && typeof response === "object" && "revision" in response &&
        typeof response.revision === "string" ? response : null;
      const unchanged = !!snapshot && "unchanged" in snapshot && snapshot.unchanged === true;
      recordQuery("memberships", started, unchanged);
      if (unchanged && previous?.revision && previous.revision === snapshot?.revision) return previous;
      const result = ProjectMembershipListSchema.safeParse(snapshot && "list" in snapshot ? snapshot.list : response);
      if (!result.success) throw new Error("The project resource list could not be read.");
      return { ...result.data, revision: typeof snapshot?.revision === "string" ? snapshot.revision : undefined };
    },
  });
  const selectedLookup = lookupKey === projectKey;
  const membershipError = selectedLookup ? membershipsQuery.error : null;
  const membershipAuthorityLost = membershipError instanceof ApiRequestError &&
    [401, 403, 404, 409].includes(membershipError.status);
  useEffect(() => {
    if (membershipAuthorityLost) queryClient.removeQueries({ queryKey: scopeQueryKey, type: "inactive" });
  }, [membershipAuthorityLost, queryClient, scopeQueryKey]);
  const data = selectedLookup && !membershipAuthorityLost ? membershipsQuery.data : undefined;
  // Device Project identity comes from bootstrap. Hosted selections also need a
  // successful membership read before any Learning card can open their catalog.
  const hostedSelection = projectKey && !projectKey.startsWith("local:");
  const inventoryBlock = selectionBlock ?? (hostedSelection && (!data || membershipError)
    ? connection && scope && (membershipsQuery.isPending || !data && membershipsQuery.isFetching) ? "pending" : "unavailable"
    : null);
  const memberships = useMemo(() => membershipError
    ? data?.memberships.filter(item => item.projectKey.startsWith("local:")) ?? noMemberships
    : data?.memberships ?? noMemberships, [data, membershipError]);
  const checkouts = membershipError ? noCheckouts : data?.checkouts ?? noCheckouts;
  const index = useMemo(() => {
    const entries = new Map<string, ProjectMembership[]>();
    function add(key: string, membership: ProjectMembership) {
      const existing = entries.get(key);
      if (existing) existing.push(membership);
      else entries.set(key, [membership]);
    }
    const cloudByLocal = new Map(checkouts.map(item => [item.localProjectKey, item.cloudProjectKey]));
    const localByCloud = new Map(checkouts.map(item => [item.cloudProjectKey, item.localProjectKey]));
    const trainingByLocal = new Map(trainingFolders.map(item => [item.localProjectKey, item.projectKey]));
    for (const membership of memberships) {
      const key = membership.projectKey;
      add(key, membership);
      const checkoutPeer = cloudByLocal.get(key) ?? localByCloud.get(key);
      if (checkoutPeer) add(checkoutPeer, membership);
      const trainingProject = trainingByLocal.get(key);
      if (trainingProject) add(trainingProject, membership);
    }
    return entries;
  }, [checkouts, memberships, trainingFolders]);
  const membershipsFor = useMemo(() => (key: string | null) => key ? index.get(key) ?? noMemberships : noMemberships, [index]);
  const sourceFolders = useMemo(() => {
    const sources = new Set(trainingFolders.filter(item => item.projectKey === projectKey).map(item => item.localProjectKey));
    for (const checkout of checkouts) if (checkout.cloudProjectKey === projectKey) sources.add(checkout.localProjectKey);
    return [...new Map(localProjects.flatMap(project => {
      const key = `local:${project.id}`;
      if (projectKey && projectKey !== key && !sources.has(key)) return [];
      return (project.sourceFolders ?? [project.workspacePath]).map(path =>
        [path, { path, projectName: project.name, workspaceId: projectFolderWorkspaceId(project.id, path), unavailable: unavailableFolders.has(path) }] as const);
    })).values()];
  }, [checkouts, trainingFolders, projectKey, localProjects, unavailableFolders]);

  async function update(command:
    | ({ action: "link" | "unlink"; operationId?: string } & Pick<ProjectMembership, "projectKey" | "resource">)
    | ({ action: "associate_checkout" | "detach_checkout" } & ProjectCheckoutAssociation),
  ) {
    if (!connection || !scope) return unavailable();
    const hostedLink = "resource" in command && command.projectKey.startsWith("training:") && command.resource.location === "hosted";
    const commandKey = hostedLink ? JSON.stringify([scopeIdentity, command]) : null;
    const operationId = commandKey ? retainedOperations.current.get(commandKey) ?? crypto.randomUUID() : undefined;
    if (commandKey && operationId) retainedOperations.current.set(commandKey, operationId);
    await apiFetch(connection, "/v1/project-memberships", {
      method: "POST",
      body: JSON.stringify({ ...command, ...(operationId ? { operationId } : {}), scope }),
    });
    if (commandKey) retainedOperations.current.delete(commandKey);
    await queryClient.cancelQueries({ queryKey: scopeQueryKey });
    await queryClient.invalidateQueries({ queryKey: scopeQueryKey });
    if (hostedLink) void queryClient.invalidateQueries({ queryKey: ["project-resource-catalog", connectionScope] });
  }

  return <ProjectMembershipSourceContext.Provider value={source}><MembershipContext.Provider value={{
    scope,
    workspaceName: source.workspaceName,
    hostedActivity: !membershipError && data?.hostedActivity?.projectKey === projectKey ? data?.hostedActivity : undefined,
    retainedEvaluations: !membershipError && data?.hostedActivity?.projectKey === projectKey ? data?.retainedEvaluations : undefined,
    checkoutDrafts,
    projectKey,
    inventoryBlock,
    owner,
    scopedModelProjects,
    sourceFolders,
    unavailableFolders,
    recheckFolders,
    checkouts,
    uploadedCheckouts: membershipError ? noCheckouts : data?.uploadedCheckouts ?? noCheckouts,
    loading: selectedLookup && membershipsQuery.isLoading,
    refreshing: selectedLookup && membershipsQuery.isFetching,
    available: Boolean(connection && scope && data && !membershipError),
    authorityLost: membershipAuthorityLost,
    error: membershipError,
    cloudError: data?.cloudError ?? null,
    membershipsFor,
    has: (key, resource) => {
      const identity = projectResourceIdentity(resource);
      return membershipsFor(key).some(item => projectResourceIdentity(item.resource) === identity);
    },
    link: (projectKey, resource) => update({ action: "link", projectKey, resource }),
    unlink: ({ projectKey, resource }) => update({ action: "unlink", projectKey, resource }),
    changeCheckout: (action, association) => update({ action, ...association }),
    refresh() { if (connection && scope) void membershipsQuery.refetch(); },
    async linkDraftResource(sessionId, resource) {
      if (!connection) return unavailable();
      await apiFetch(connection, "/v1/project-memberships", {
        method: "POST",
        body: JSON.stringify({ action: "link_draft", sessionId, resource }),
      });
      void queryClient.invalidateQueries({ queryKey: scopeQueryKey });
    },
    async availableHostedResources(projectKey, kind, search, cursor, signal) {
      if (!connection || !scope) return unavailable();
      return DesktopProjectAvailableResourcesSchema.parse(await apiFetch(connection, "/v1/project-memberships", {
        method: "POST", signal, body: JSON.stringify({ action: "available_training_resources", scope, projectKey, kind, search, cursor }),
      }));
    },
  }}>{children}</MembershipContext.Provider></ProjectMembershipSourceContext.Provider>;
}

export function ProjectManagementMemberships({ children, projectKey }: { children: ReactNode; projectKey: string | null }) {
  const source = useContext(ProjectMembershipSourceContext);
  return source ? <ProjectMembershipProvider {...source} projectKey={projectKey} collectionVisible>{children}</ProjectMembershipProvider> : children;
}

export function useProjectMemberships() {
  return useContext(MembershipContext);
}
