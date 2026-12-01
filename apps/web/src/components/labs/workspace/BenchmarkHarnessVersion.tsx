import type { ModelTasksetRunRequest } from "openpond-sdk/model-taskset-runs";
import { profileDisplayName } from "./local-learning-catalog";

type Policy = ModelTasksetRunRequest["policy"];
type Source = Extract<Policy, { kind: "hosted_harness" }>["source"]
  | NonNullable<Extract<Policy, { kind: "hosted_chat" }>["harness"]>;

export function BenchmarkHarnessVersion({ policy, source }: { policy?: Policy; source?: Source }) {
  const pinned = source ?? (policy?.kind === "hosted_harness" ? policy.source
    : policy?.kind === "hosted_chat" ? policy.harness : undefined);
  if (pinned) {
    const profile = "profileId" in pinned ? pinned : undefined;
    const { id, contentHash } = pinned.harnessRelease;
    return (
      <span className="evaluation-cell-text" title={[id, contentHash, profile?.sourceRevision].filter(Boolean).join("\n")}>
        OpenPond {contentHash.slice(0, 10)}
        {profile && <small>{profileDisplayName(profile.profileId)} ({/^[a-f0-9]{40,64}$/i.test(profile.sourceRevision) ? profile.sourceRevision.slice(0, 10) : profile.sourceRevision})</small>}
      </span>
    );
  }
  if (policy?.kind === "hosted_chat") {
    const runtime = policy.localRuntime;
    if (runtime?.providerId === "codex") return <>Codex</>;
    if (runtime?.providerId === "claude-code") return <>Claude Code {runtime.version}</>;
    return <>None</>;
  }
  return <span className="evaluation-muted">{policy?.kind === "fixture" ? "None" : "Unrecorded"}</span>;
}
