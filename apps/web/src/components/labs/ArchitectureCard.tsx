import { lazy, Suspense, useState } from "react";
import type { ModelArchitectureRequest, SavedModelVersion } from "openpond-sdk/training";
import type { ClientConnection } from "../../api/api-client";
import { connectionQueryScope } from "../../lib/query-scope";

import type { ArchitectureLocation } from "./models-route";

const Explorer = lazy(() => import("./ArchitectureExplorer"));

export type ArchitectureNavigation = {
  location?: ArchitectureLocation;
  pinDefault: (output: string) => void;
  navigate: (next: ArchitectureLocation) => void;
  identity: (subject: ArchitectureTarget["subject"]) => string;
};
export type ArchitectureTarget = {
  navigation?: ArchitectureNavigation;
  local?: {
    profileId: string;
    projectId: string;
    versionId: string;
    artifactId: string;
    bundleHash: string;
  };
  connection: ClientConnection;
  teamId: string;
  modelProjectId: string;
  subject: ModelArchitectureRequest["subject"];
};

export type ArchitectureInventoryTarget = Pick<
  ArchitectureTarget,
  "teamId" | "connection" | "modelProjectId"
> & { jobId?: string; navigation?: ArchitectureNavigation };
type Target = (ArchitectureTarget | ArchitectureInventoryTarget) & { summary?: string };

export function savedArchitectureSummary(version: SavedModelVersion) {
  switch (version.schemaVersion) {
    case "openpond.trainingModelVersion.v1":
      return [
        version.request.baseModel.modelId,
        typeof version.request.recipe.method === "string"
          ? version.request.recipe.method
          : undefined,
      ]
        .filter(Boolean)
        .join(" / ");
    case "openpond.registeredAdapterVersion.v1":
      return version.baseModel.repository + " / LoRA";
    case "openpond.steeringModelVersion.v1":
      return version.publication.baseModel.modelId + " / Neuron steering";
    case "openpond.engramModelVersion.v1":
      return version.baseModel.modelId + " / Engram";
    case "openpond.decisionModelVersion.v1":
      return version.baseModel.modelId + " / Decision";
    case "openpond.alphaEditModelVersion.v1":
      return version.baseModel.modelId + " / AlphaEdit";
    case "openpond.neuronTrainingModelVersion.v1":
      return version.baseModel.modelId + " / Neuron training";
    case "openpond.weightSpaceModelVersion.v1":
      return version.baseModel.modelId + " / Weight-space programming";
  }
}
const Outputs = lazy(() => import("./ArchitectureOutputs"));
export function ArchitectureCard(props: Target) {
  const key = JSON.stringify([
    connectionQueryScope(props.connection),
    props.teamId,
    props.modelProjectId,
    "subject" in props ? [props.subject, props.local] : props.jobId,
  ]);
  return <Card key={key} {...props} />;
}

function Card(props: Target) {
  const [open, setOpen] = useState(false);
  // Retain only the selection when closed. Remounting reauthorizes each read.
  const [location, setLocation] = useState<ArchitectureLocation>();
  const navigation: ArchitectureNavigation = {
    location,
    identity: (subject) => JSON.stringify(subject),
    navigate: setLocation,
    pinDefault: (output) => setLocation((current) => current ?? { output, section: "overview" }),
  };
  const digest =
    "subject" in props
      ? (props.subject.kind === "saved"
          ? props.subject.versionHash
          : props.subject.artifactHash
        ).slice(0, 12)
      : null;
  const summary = [
    props.summary,
    digest,
    location?.section !== "overview" ? location?.section : null,
  ]
    .filter(Boolean)
    .join(" / ");
  return (
    <section className="training-result-details model-architecture-card" aria-label="Architecture">
      <div className="training-result-heading">
        <h3>Architecture</h3>
        <button
          type="button"
          className="training-button secondary"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Close graph" : "View graph"}
        </button>
      </div>
      {open ? (
        <Suspense fallback={<p role="status">Opening viewer…</p>}>
          {"subject" in props ? (
            <Explorer {...props} navigation={navigation} />
          ) : (
            <Outputs {...props} navigation={navigation} />
          )}
        </Suspense>
      ) : (
        <p>{summary || "Inspect layers, tensor shapes and model changes in Netron."}</p>
      )}
    </section>
  );
}
