import { useEvaluationSetup, type DatasetRelease } from "./EvaluationSetupState";
import type { ModelsRoute } from "../models-route";

export function DatasetExperimentButton({ release, route }: { release: DatasetRelease; route: ModelsRoute }) {
  const state = useEvaluationSetup();
  return <button type="button" className="training-button secondary" onClick={() => void state.requestSelection(release, route)}>New experiment</button>;
}
export function DatasetTaskSelection({ release, count, route }: { release: DatasetRelease; count: number; route: ModelsRoute }) {
  const state = useEvaluationSetup();
  const selected = state.count(release, count);
  return <input type="checkbox" className="training-chat-checkbox" aria-label="Select all tasks in this Dataset version" disabled={!count} checked={Boolean(count && selected === count)} ref={node => { if(node) node.indeterminate = selected > 0 && selected < count; }} onChange={event => { void state.requestSelection(release, route, { all: event.target.checked }); }} />;
}
export function DatasetTaskCheckbox({ release, id, route }: { release: DatasetRelease; id: string; route: ModelsRoute }) {
  const state = useEvaluationSetup();
  return <td onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}><input type="checkbox" className="training-chat-checkbox" aria-label={`Select task ${id}`} checked={state.selected(release, id)} onChange={event => { void state.requestSelection(release, route, { id, checked: event.target.checked }); }} /></td>;
}
