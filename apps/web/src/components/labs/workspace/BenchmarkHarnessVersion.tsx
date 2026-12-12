import type { ModelTasksetRunRequest } from "openpond-sdk/model-taskset-runs";
import { profileDisplayName } from "./local-learning-catalog";
import type { ExperimentHarnessSource } from "./experiment-collection-record";

type Policy = ModelTasksetRunRequest["policy"];
export function BenchmarkHarnessVersion({ policy, source, policyKind = policy?.kind, runtime }: {
  policy?: Policy; source?: Pick<ExperimentHarnessSource, "harnessRelease" | "profileId" | "sourceRevision">; policyKind?: Policy["kind"]; runtime?: string;
}) {
  const pinned = source ?? (policy?.kind === "hosted_harness" ? policy.source
    : policy?.kind === "hosted_chat" ? policy.harness : undefined);
  if (pinned) {
    const profile = "profileId" in pinned ? pinned : undefined;
    const { id, contentHash } = pinned.harnessRelease;
    return (
      <span className="evaluation-cell-text" title={[id, contentHash, profile?.sourceRevision].filter(Boolean).join("\n")}>
        OpenPond {contentHash.slice(0, 10)}
        {profile?.sourceRevision && <small>{profileDisplayName(profile.profileId)} ({/^[a-f0-9]{40,64}$/i.test(profile.sourceRevision) ? profile.sourceRevision.slice(0, 10) : profile.sourceRevision})</small>}
      </span>
    );
  }
  if (policyKind === "hosted_chat") {
    const detail = policy?.kind === "hosted_chat" ? policy.localRuntime : undefined;
    const provider = detail?.providerId ?? runtime;
    if (provider === "codex") return <>Codex</>;
    if (provider === "claude-code") return <>Claude Code {detail?.providerId === "claude-code" ? detail.version : ""}</>;
    if (!provider || provider === "openpond") return <>OpenPond</>;
    return <>None</>;
  }
  return <span className="evaluation-muted">{policyKind === "fixture" ? "None" : "Unrecorded"}</span>;
}
