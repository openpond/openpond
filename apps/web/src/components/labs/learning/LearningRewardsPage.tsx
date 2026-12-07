import { CreationDialog } from "../../dialogs/CreationDialog";
import { useState } from "react";
import type { AuthoringDraft } from "openpond-sdk/learning";
import { AuthoringDraftList } from "./AuthoringDraftList";
import { AuthoringDraftEditor } from "./AuthoringDraftEditor";
import type { OpenPondLearningClient, RewardRelease } from "openpond-sdk/learning";
import { ModelProjectPageHeader } from "../ModelProjectPageHeader";
import { LearningActions, LearningError, LearningPager, LearningValue } from "./LearningFields";
import { useLearningResource, useLearningResources } from "./useLearningResources";
import { RewardEditor } from "./RewardEditor";
import { RewardCheckHistory } from "./RewardCheckHistory";
import { useProjectLearningScope } from "../../../hooks/useProjectLearningScope";
import { useProjectResourceLink } from "../../../hooks/useProjectResourceLink";

export function LearningRewardsPage({ client, selectedId, after, onSelect, onPage }: { client: OpenPondLearningClient | null; selectedId: string | null; after: string | null; onSelect: (id: string | null) => void; onPage: (after: string | null) => void }) {
  const scope = useProjectLearningScope();
  const link = useProjectResourceLink();
  const allowsId = (id: string) => scope.allows("grader", "local", id);
  const resources = useLearningResources(client, "reward", { limit: 30, ...(after ? { afterId: after } : {}) });
  const [resuming, setResuming] = useState<AuthoringDraft | null>(null);
  const [editing, setEditing] = useState<RewardRelease | "new" | null>(null);
  const allowed = !selectedId || allowsId(selectedId);
  const selected = useLearningResource(client, "reward", allowed ? selectedId : null);
  const visible = resources.page?.items.filter(item => allowsId(item.id)) ?? [];
  const entry = selected.resource ?? visible.find(item => item.id === selectedId) ?? null;


  async function openReward(id: string) {
    setResuming(null); setEditing(null); selected.refresh(); resources.refresh();
    if (id === entry?.id || await link({ kind: "grader", location: "local", id })) onSelect(id);
  }

  if (!allowed) return <div className="labs-table-empty"><p role="status">This reward is unavailable in the selected project.</p>
    <button type="button" className="training-button secondary" onClick={() => onSelect(null)}>Back to rewards</button></div>;
  return <div className="labs-flat-body labs-resource-page learning-workspace">
    <ModelProjectPageHeader title={entry?.name ?? "Rewards"} description="Publish reusable graders. Task formats bind exact releases, weights, and training or evaluation roles." actions={<button type="button" className="training-button" onClick={() => setEditing("new")}>New Reward</button>} />
    <LearningError error={resources.error ?? selected.error} />
    {entry ? <>
      <LearningActions><button className="training-button secondary" type="button" onClick={() => onSelect(null)}>All Rewards</button><button className="training-button" type="button" onClick={() => setEditing(entry)}>Edit as next release</button></LearningActions>
      <p>{entry.description}</p><p>Release {entry.revision}, {entry.contentHash}</p><LearningValue label="Grader implementation" value={entry.implementation} /><LearningValue label="Raw score contract" value={entry.rawScore} />
      <p>Edit this Reward to add fixtures and check its source against example outputs.</p>
      <RewardCheckHistory key={entry.id} client={client} targetId={entry.id} draft={null} published={entry} unchanged={false} busy={false} />
    </> : selectedId ? <div role="status"><p>{selected.error ? "This Reward is unavailable." : "Loading Reward…"}</p><button type="button" className="training-button secondary" onClick={() => onSelect(null)}>All Rewards</button></div> : <>
      <AuthoringDraftList client={client} targetKind="reward" onResume={setResuming} allows={draft => allowsId(draft.targetId)} />
      <div className="training-table-wrap"><table className="training-data-table"><thead><tr><th>Reward</th><th>Implementation</th><th>Release</th><th>Raw score</th></tr></thead><tbody>{visible.map((reward) => <tr key={reward.id}><td><button type="button" className="labs-version-row-button" onClick={() => onSelect(reward.id)}><strong>{reward.name}</strong><small>{reward.description}</small></button></td><td>{reward.implementation.kind}</td><td>{reward.revision}</td><td>{reward.rawScore.minimum}–{reward.rawScore.maximum}</td></tr>)}</tbody></table></div>
      {resources.loading ? <p role="status">Loading Rewards…</p> : !visible.length ? <p>{scope.projectKey ? "No reusable rewards are linked to this project." : "No reusable Rewards have been published in this workspace."}</p> : null}
      <LearningPager after={after} next={resources.page?.nextCursor} onPage={onPage} />
    </>}
    {resuming ? <CreationDialog ariaLabel="Resume Reward" className="labs-rename-dialog labs-model-taskset-dialog learning-editor-dialog" dismissDisabled onClose={() => undefined}><AuthoringDraftEditor key={resuming.id} client={client} draft={resuming} onClose={() => setResuming(null)} onPublished={openReward} /></CreationDialog> : null}
    {editing ? <CreationDialog ariaLabel="Reward" className="labs-rename-dialog labs-model-taskset-dialog learning-editor-dialog" dismissDisabled onClose={() => undefined}><RewardEditor key={editing === "new" ? "new" : `${editing.id}:${editing.revision}`} client={client} reward={editing === "new" ? null : editing} onSaved={reward => openReward(reward.id)} onClose={() => setEditing(null)} /></CreationDialog> : null}
  </div>;
}
