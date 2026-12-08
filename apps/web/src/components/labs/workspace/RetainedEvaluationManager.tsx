import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { RetainedEvaluationReviewSchema, type RetainedProjectEvaluation } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../../api/api-client";
import { useAppToast, useErrorToast } from "../../../app/AppToastContext";
import { useProjectMemberships } from "../../../hooks/useProjectMemberships";
import { CreationDialog } from "../../dialogs/CreationDialog";
import { DropdownSelect } from "../../DropdownSelect";
import { CatalogText } from "../CatalogIndicators";
import { useLocalResourceDisplayName } from "./local-resource-display-name";
import "../../../styles/labs/retained-evaluation-manager.css";

type Review = ReturnType<typeof RetainedEvaluationReviewSchema.parse>;
type Step = "select" | "review" | "forget";

export function RetainedEvaluationManager({ connection, onClose }: {
  connection: ClientConnection;
  onClose(): void;
}) {
  const { scope, projectKey, sourceFolders, retainedEvaluations, refresh } = useProjectMemberships();
  const displayLocalName = useLocalResourceDisplayName();
  const folders = sourceFolders.filter(folder => !folder.unavailable);
  const [folderPath, setFolderPath] = useState(folders[0]?.path ?? "");
  const [pathsText, setPathsText] = useState("");
  const [name, setName] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [forget, setForget] = useState<RetainedProjectEvaluation | null>(null);
  const [step, setStep] = useState<Step>("select");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);
  const toast = useAppToast();
  const sourcePaths = pathsText.split(/\r?\n/).map(path => path.trim()).filter(Boolean);
  const canReview = folders.some(folder => folder.path === folderPath) && sourcePaths.length > 0;
  useEffect(() => () => pending.current?.abort(), []);
  useErrorToast(error, { prefix: "Retained evaluations" });

  async function loadPages() {
    const pick = window.openpond?.selectRetainedEvaluationPages;
    if (!pick) return;
    setError(null);
    try {
      const selected = await pick(folderPath);
      if (!selected.length) return;
      const prefix = folderPath.replaceAll("\\", "/").replace(/\/$/, "") + "/";
      const relative = selected.map(path => path.replaceAll("\\", "/")).map(path => {
        if (!path.startsWith(prefix)) throw new Error("Choose pages inside the selected source folder.");
        return path.slice(prefix.length);
      });
      setPathsText(relative.join("\n"));
    } catch (caught) {
      setError(caught);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectKey || !scope?.teamId || pending.current) return;
    const selected = { projectKey, scope, folderPath, sourcePaths, name: name.trim() || undefined };
    const body = step === "select" && canReview ? { ...selected, action: "review_retained_evaluations" } :
      step === "review" && review ? { ...selected, action: "attach_retained_evaluations", reviewHash: review.reviewHash } :
      step === "forget" && forget ? { projectKey, scope, action: "forget_retained_evaluation", runId: forget.id } : null;
    if (!body) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch(connection, "/v1/project-memberships", {
        method: "POST", body: JSON.stringify(body), signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (step === "select") {
        setReview(RetainedEvaluationReviewSchema.parse(result));
        setStep("review");
      } else {
        refresh();
        toast?.(step === "forget" ? "Evaluation entry removed." : "Evaluation pages attached.", "success");
        onClose();
      }
    } catch (caught) {
      if (!request.signal.aborted) setError(caught);
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <CreationDialog ariaLabel="Retained evaluations" className="labs-rename-dialog retained-evaluation-manager"
    dismissDisabled={busy} initialFocusKey={step} onClose={onClose}>
    <header>
      <div><h2>Retained evaluations</h2><p>Attach verified evaluation pages from a project folder.</p></div>
      <button type="button" aria-label="Close retained evaluations" disabled={busy} onClick={onClose}><X size={16} /></button>
    </header>
    <form onSubmit={event => void submit(event)}>
      {step === "select" && <>
        {folders.length > 0 ? <>
          <DropdownSelect label="Source folder" value={folderPath} options={folders.map(folder => ({ value: folder.path, label: folder.path }))}
            onChange={path => { setFolderPath(path); setPathsText(""); }} />
          <label>Page paths
            <textarea data-autofocus value={pathsText} disabled={busy} onChange={event => setPathsText(event.target.value)}
              placeholder="evals/run/page-0.json" rows={4} aria-describedby="retained-page-path-help" />
          </label>
          <div id="retained-page-path-help" className="retained-evaluation-help">
            <span>Enter up to 50 paths relative to the source folder, one per line.</span>
            {window.openpond?.selectRetainedEvaluationPages && <button type="button" className="training-text-button"
              disabled={busy || !folderPath} onClick={() => void loadPages()}>Choose files</button>}
          </div>
          <label>Run label <input disabled={busy} value={name} maxLength={500} onChange={event => setName(event.target.value)}
            placeholder="Optional" /></label>
        </> : <p>No attached project folders are available.</p>}
        {!!retainedEvaluations?.length && <section aria-label="Attached evaluation entries">
          <h3>Attached evaluations</h3>
          <ul className="retained-evaluation-manager-list">
            {retainedEvaluations.map(run => <li key={run.id}>
              <CatalogText label={displayLocalName(run.name)} />
              <button type="button" className="training-text-button" disabled={busy} aria-label={`Remove ${displayLocalName(run.name)}`}
                onClick={() => { setForget(run); setStep("forget"); }}>Remove</button>
            </li>)}
          </ul>
        </section>}
      </>}
      {step === "review" && review && <>
        <p>{review.pageCount} verified {review.pageCount === 1 ? "page" : "pages"}. The source files stay in the selected folder.</p>
        <ul className="retained-evaluation-manager-list">
          {review.runs.map(run => <li key={run.id}><CatalogText label={displayLocalName(run.name)} /><span>{run.scored}/{run.total} tasks</span></li>)}
        </ul>
      </>}
      {step === "forget" && forget && <p>Remove <strong>{displayLocalName(forget.name)}</strong> from this project’s Results? The source files stay in place.</p>}
      <footer>
        <button type="button" disabled={busy} onClick={step === "select" ? onClose : () => setStep("select")}>
          {step === "select" ? "Cancel" : "Back"}
        </button>
        <button type="submit" disabled={busy || (step === "select" && (!canReview || sourcePaths.length > 50))}>
          {busy ? "Working…" : step === "select" ? "Review pages" : step === "review" ? "Attach pages" : "Remove entry"}
        </button>
      </footer>
    </form>
  </CreationDialog>;
}
