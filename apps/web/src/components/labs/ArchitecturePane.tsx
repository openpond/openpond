import { modelsPath, type ArchitectureLocation } from "./models-route";
import type { TrainingStateResponse } from "@openpond/contracts";
import type { ClientConnection } from "../../api/api-client";
import {
  modelCatalogWorkspaceKey,
  useHostedModelCatalog,
} from "../../hooks/useHostedModelCatalog";
import { useProjectLearningScope } from "../../hooks/useProjectLearningScope";
import { DropdownSelect } from "../DropdownSelect";
import {
  navigateDesktopRoute,
  navigateModelsRoute,
  type ModelsRoute,
} from "./lab-primary-tab-state";
import ArchitectureOutputs from "./ArchitectureOutputs";
import ArchitectureExplorer from "./ArchitectureExplorer";

export default function ArchitecturePane({
  connection,
  route,
  state,
  teamId,
  origin,
  profileId,
  account,
}: {
  connection: ClientConnection;
  route: ModelsRoute;
  profileId: string;
  account: {
    state: string;
    profile?: { id: string | null } | null;
    activeProfile?: { handle: string } | null;
  } | null;
  state?: TrainingStateResponse | null;
  teamId?: string | null;
  origin?: string | null;
}) {
  const scope = useProjectLearningScope();
  const workspaceKey = modelCatalogWorkspaceKey(
    connection.serverUrl,
    profileId,
    teamId ?? null,
    origin ?? null,
    account?.activeProfile?.handle ?? null,
  );
  const catalogScope =
    account?.state === "signed_in"
      ? JSON.stringify([workspaceKey, account.profile?.id ?? null])
      : null;
  const { hostedCatalog, loadingHosted, failed, retryHosted } =
    useHostedModelCatalog(connection, profileId, catalogScope, teamId ?? null);
  function pinDefault(output: string) {
    // A background dock must never take focus when its inventory resolves.
    const current = () =>
      window.location.pathname + window.location.search === modelsPath(route);
    void navigateDesktopRoute(
      {
        kind: "models",
        route: { ...route, architecture: { output, section: "overview" } },
      },
      "replace",
      current,
    );
  }
  function navigate(architecture?: ArchitectureLocation) {
    void navigateModelsRoute({ ...route, architecture });
  }
  const localModels = new Set(
    state?.modelVersions.filter((v) => v.localSft).map((v) => v.modelId),
  );
  const deviceChoices = (state?.modelProjects ?? []).flatMap((model) => {
    const local = scope.directlyAllows("model", "local", model.id);
    const hosted =
      model.hosted &&
      model.hosted.teamId === teamId &&
      model.hosted.apiOrigin === origin &&
      (local || scope.directlyAllows("model", "hosted", model.hosted.projectId))
        ? model.hosted
        : null;
    if (!hosted && !(local && localModels.has(model.id))) return [];
    return [
      {
        value: model.id,
        label: scope.deviceModelName(hosted?.projectId) ?? model.name,
        hosted,
        local,
        profileId: model.profileId,
      },
    ];
  });
  const linked = new Set(deviceChoices.map((item) => item.hosted?.projectId));
  const hostedChoices = (hostedCatalog?.projects ?? []).flatMap(
    ({ project }) => {
      if (!origin || !teamId || !scope.allows("model", "hosted", project.id))
        return [];
      const value = "hosted:" + project.id;
      // Preserve an existing hosted link if this device subsequently imports it.
      if (linked.has(project.id) && route.modelId !== value) return [];
      return [
        {
          value,
          label: scope.deviceModelName(project.id) ?? project.name,
          hosted: { teamId, projectId: project.id, apiOrigin: origin },
          local: false,
          profileId,
        },
      ];
    },
  );
  const choices = [...deviceChoices, ...hostedChoices];
  const selected = choices.find((item) => item.value === route.modelId);
  const versions = selected?.local
    ? (state?.modelVersions ?? []).flatMap((version) => {
        if (version.modelId !== selected.value || !version.localSft) return [];
        const lineage = state?.models.find(
          (item) =>
            item.id === version.artifactLineageId &&
            item.modelId === selected.value,
        );
        if (!lineage) return [];
        return [
          {
            value: lineage.id,
            label: "Local version " + version.version,
            source: {
              profileId: selected.profileId,
              projectId: selected.value,
              versionId: lineage.id,
              artifactId: lineage.artifactId,
              bundleHash: lineage.bundleHash,
            },
          },
        ];
      })
    : [];
  const outputs = [
    ...(selected?.hosted ? [{ value: "hosted", label: "Hosted outputs" }] : []),
    ...versions,
  ];
  const pin = route.architecture?.output;
  const localIdentity = (source: (typeof versions)[number]["source"]) =>
    "local:" + JSON.stringify(source);
  const output = pin?.startsWith("local:")
    ? versions.find((v) => localIdentity(v.source) === pin)?.value
    : pin
      ? "hosted"
      : outputs[0]?.value;
  const local = versions.find((item) => item.value === output)?.source;
  return (
    <section className="architecture-pane" aria-label="Model architecture">
      {failed && (
        <button
          type="button"
          className="training-button secondary"
          onClick={() => void retryHosted()}
        >
          Retry hosted models
        </button>
      )}
      {choices.length > 0 && (
        <DropdownSelect
          label="Model"
          floating
          topLayer
          searchable
          value={selected?.value ?? ""}
          options={choices}
          triggerContent={selected ? undefined : "Choose a model"}
          onChange={(modelId) =>
            void navigateModelsRoute({
              ...route,
              architecture: undefined,
              modelId,
              detailTab: "architecture",
            })
          }
        />
      )}
      {selected &&
        (outputs.length > 1 || !outputs.some((o) => o.value === output)) && (
          <DropdownSelect
            label="Source"
            floating
            topLayer
            value={output ?? ""}
            options={outputs}
            triggerContent={
              outputs.some((o) => o.value === output)
                ? undefined
                : "Choose a source"
            }
            onChange={(value) => {
              const source = versions.find((v) => v.value === value)?.source;
              navigate(
                source
                  ? { output: localIdentity(source), section: "overview" }
                  : undefined,
              );
            }}
          />
        )}
      {selected?.hosted && output === "hosted" ? (
        <ArchitectureOutputs
          base={
            hostedCatalog?.projects.find(
              ({ project }) => project.id === selected.hosted?.projectId,
            )?.project.defaultBaseModel
          }
          navigation={{
            pinDefault,
            location: route.architecture,
            navigate,
            identity: (subject) =>
              "hosted:" +
              JSON.stringify([
                origin,
                teamId,
                selected.hosted?.projectId,
                subject,
              ]),
          }}
          connection={connection}
          teamId={selected.hosted.teamId}
          modelProjectId={selected.hosted.projectId}
          key={JSON.stringify([origin, teamId, selected.hosted.projectId])}
        />
      ) : local ? (
        <ArchitectureExplorer
          navigation={{
            pinDefault,
            location: route.architecture,
            navigate,
            identity: () => localIdentity(local),
          }}
          key={JSON.stringify(local)}
          connection={connection}
          teamId={local.profileId}
          modelProjectId={local.projectId}
          subject={{ kind: "saved", versionHash: local.bundleHash }}
          local={local}
        />
      ) : (
        <p role="status">
          {!state || loadingHosted
            ? "Loading models…"
            : route.modelId
              ? "This output is unavailable in the current workspace."
              : choices.length
                ? "Choose a model to inspect."
                : "Open a model with retained outputs from Models to inspect its architecture."}
        </p>
      )}
    </section>
  );
}
