import { TechnicalTableHead } from "../common/TechnicalTableHead";
import { ErrorToast } from "../common/ErrorToast";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatResourceSummary as Resource, ChatExperimentView } from "@openpond/contracts";
import type { ClientConnection } from "../../api/api-client";
import { chatResourceRequest, type DatasetResponse } from "../../api/chat-resource-api";
import { connectionQueryScope } from "../../lib/query-scope";
import { ChatResourceToolbar, type ResourceAction } from "./ChatResourceToolbar";
import { ChatGraderSummary } from "./ChatGraderSummary";
import { DropdownSelect } from "../DropdownSelect";
import "../../styles/training/training.css";
import "./chat-resources.css";

type ModelChoice = {id:string;name:string;providerId:string};
export function ChatResourceSummary(props:{initial:Resource;connection:ClientConnection|null;context?:{sessionId:string;turnId:string}}) {
  return props.initial.kind === "grader" ? <ChatGraderSummary {...props}/> : <ChatDatasetOrExperimentSummary {...props}/>;
}
function ChatDatasetOrExperimentSummary({initial,connection,context}:{initial:Resource;connection:ClientConnection|null;context?:{sessionId:string;turnId:string}}) {
  const queries = useQueryClient();
  const [current,setCurrent] = useState(initial);
  const [expanded,setExpanded] = useState(false);
  const [rowPage,setRowPage] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<string|null>(null);
  const [details,setDetails] = useState<DatasetResponse|ChatExperimentView|null>(null);
  const [setup,setSetup] = useState(false);
  const [models,setModels] = useState<ModelChoice[]>([]);
  const [model,setModel] = useState("");
  const [selectedModels,setSelectedModels]=useState<string[]>([]);
  const [budget,setBudget] = useState("");
  const [taskLimit,setTaskLimit] = useState("10");
  const [launched,setLaunched] = useState<Resource[]>([]);
  const [location,setLocation]=useState<"local"|"cloud">(initial.location ?? "local");
  const [operationId,setOperationId] = useState<string|null>(null);
  const [meteredGrading,setMeteredGrading]=useState(true);
  const selectedKeys=[...new Set([...selectedModels,...model ? [model] : []])];
  const subscriptionOnly=location === "local" && !meteredGrading && selectedKeys.length>0 && selectedKeys.every(key=>key.startsWith("codex/"));
  const [chartOperationId] = useState(()=>crypto.randomUUID());
  useEffect(()=>setCurrent(initial),[initial]);
  const unsaved=["Creating","Importing","Failed","Cancelled"].includes(current.state) && current.kind === "dataset";
  // Only active executions need background refresh. Saved Dataset cards already
  // contain a row preview; load their pinned contents when the user opens them.
  useEffect(()=> {
    if (!connection || current.kind !== "experiment" || !["queued","running","cancelling"].includes(current.state)) return;
    const abort = new AbortController(); let timer:ReturnType<typeof setTimeout>;
    const poll = async()=> {
      try {
        const reply = await chatResourceRequest<{summary:Resource;view:ChatExperimentView}>(connection,"experiment",{action:"status",payload:{id:current.id}},abort.signal);
        if (!abort.signal.aborted) { setCurrent(previous=>({...reply.summary,datasetId:previous.datasetId,datasetRevision:previous.datasetRevision}));setDetails(reply.view);setError(null); }
      } catch (cause) { if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "Status unavailable."); }
      if (!abort.signal.aborted) timer = setTimeout(()=>void poll(),2000);
    };
    void poll(); return ()=>{abort.abort();clearTimeout(timer);};
  },[connection,current.id,current.kind,current.state,current.revision]);
  function datasetKey(id:string,revision:number) {
    return ["chat-resource-dataset",connectionQueryScope(connection),id,revision];
  }
  function readDataset(id:string,revision:number) {
    return queries.fetchQuery({
      queryKey:datasetKey(id,revision),
      staleTime:Infinity,
      queryFn:({signal})=>chatResourceRequest<DatasetResponse>(connection!,"dataset",{action:"read",id,expectedRevision:revision},signal),
    });
  }
  async function perform(action:()=>Promise<void>) {
    if (busy || !connection) return;
    setBusy(true);setError(null);
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Resource action failed."); }
    finally { setBusy(false); }
  }
  async function datasetAction(action:string,payload:Record<string,unknown>={}) {
    const response = await chatResourceRequest<DatasetResponse>(connection!,"dataset",{action,id:current.id,expectedRevision:current.revision,payload,context});
    queries.setQueryData(datasetKey(response.summary.id,response.summary.revision),response);
    setCurrent(response.summary);setDetails(response);
  }
  async function view() {
    if (expanded) {setExpanded(false);return;}
    if (current.kind === "dataset") {
      const response = await readDataset(current.id,current.revision);setDetails(response);
    } else {
      const response = await chatResourceRequest<{view:ChatExperimentView}>(connection!,"experiment",{action:"result",payload:{id:current.id}});setDetails(response.view);
    }
    setRowPage(0);setExpanded(true);
  }
  async function prepareRun() {
    const datasetId=current.kind === "dataset" ? current.id : current.datasetId;
    const revision=current.kind === "dataset" ? current.revision : current.datasetRevision;
    if(!datasetId || !revision)throw new Error("The saved Dataset pin is unavailable.");
    const [response,dataset]=await Promise.all([chatResourceRequest<{models:ModelChoice[]}>(connection!,"experiment",{action:"models"}),readDataset(datasetId,revision)]);
    setMeteredGrading(dataset.record.workspace.draft.graders.some(grader=>grader.kind === "model_judge"));
    setModels(response.models);setSelectedModels([]);setModel(""); setSetup(true);
    if (response.models.length === 1) setModel(`${response.models[0].providerId}/${response.models[0].id}`);
  }
  async function run() {
    const keys=[...new Set([...selectedModels,...model ? [model] : []])];
    const selected = keys.map(key=>models.find(m=>`${m.providerId}/${m.id}` === key));
    const maximumCostUsd = Number(budget),limit=Number(taskLimit);
    if (location === "cloud" && selected.some(model=>model?.providerId!=="openpond"))throw new Error("Cloud execution requires available OpenPond models.");
    if (!selected.length || selected.length>8 || selected.some(model=>!model) || !subscriptionOnly && (!Number.isFinite(maximumCostUsd) || maximumCostUsd <= 0) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Select a model, a task count from 1 to 100, and a positive total budget for metered calls.");
    const operation = operationId ?? crypto.randomUUID(); setOperationId(operation);
    const datasetId = current.kind === "dataset" ? current.id : current.datasetId;
    const revision = current.kind === "dataset" ? current.revision : current.datasetRevision;
    if (!datasetId || !revision) throw new Error("This Benchmark has no saved local Dataset revision.");
    const response = await chatResourceRequest<{summaries:Resource[]}>(connection!,"experiment",{action:location === "cloud" ? "run_cloud" : "run",context,payload:{datasetId,revision,operationId:operation,...subscriptionOnly ? {} : {maximumCostUsd},taskLimit:limit,models:selected.map(model=>({providerId:model!.providerId,modelId:model!.id}))}});
    if (!context) setLaunched(response.summaries);setSetup(false);setOperationId(null);
  }
  const rows = expanded && details ? "record" in details ? details.record.workspace.draft.tasks.map(t=>({id:t.id,label:typeof t.input.prompt === "string" ? t.input.prompt : typeof t.input.request === "string" ? t.input.request : JSON.stringify(t.input),detail:details.record.workspace.draft.graders.map(g=>g.label).join(", "),score:undefined})) : details.cases.map(c=>({id:c.id,label:c.taskId,detail:c.error ?? c.output ?? c.status,score:c.score})) : current.rows;
  const primary:ResourceAction = {label:expanded ? "Collapse" : current.kind === "dataset" ? "View rows" : "View results",disabled:busy || !connection || unsaved,run:()=>void perform(view)};
  const actions:ResourceAction[]=[];
  const action=(label:string,run:()=>Promise<void>,disabled=false)=>actions.push({label,run:()=>void perform(run),disabled:busy || !connection || disabled});
  if(current.kind === "dataset") {
    action("Run benchmark",prepareRun,unsaved);
    action("Check graders",()=>datasetAction("check_graders"),unsaved);
    if(!unsaved && current.syncState !== "Synced" && current.syncState !== "Paused") action(current.syncState === "Local" ? "Upload to cloud" : "Retry sync",()=>datasetAction(current.syncState === "Local" ? "upload" : "sync"));
    if(expanded && !unsaved && current.syncState !== "Local") {
      action(current.syncState === "Paused" ? "Resume sync" : "Pause sync",()=>datasetAction("pause_sync",{paused:current.syncState !== "Paused"}));
      action("Disconnect cloud",()=>datasetAction("disconnect_sync"));
    }
  } else if(["queued","running","cancelling"].includes(current.state)) {
    action("Cancel benchmark",async()=>{const response=await chatResourceRequest<{summary:Resource}>(connection!,"experiment",{action:"cancel",payload:{id:current.id}});setCurrent(previous=>({...response.summary,datasetId:previous.datasetId,datasetRevision:previous.datasetRevision}));});
  } else {
    if(!current.owner && !current.profileRef) action("Run again",prepareRun,!current.datasetId);
    action("HTML charts",async()=>{await chatResourceRequest(connection!,"experiment",{action:"charts",context,payload:{ids:[current.id],operationId:chartOperationId}});},!context);
  }
  const metric=current.score == null ? "" : `${Number((current.score*100).toFixed(1))}%`;
  const summary=current.kind === "dataset" ? `${current.taskCount ?? 0} example${current.taskCount === 1 ? "" : "s"}, ${current.graderCount ?? 0} grader${current.graderCount === 1 ? "" : "s"}`
    : `${current.evaluatedCount ?? 0}/${current.taskCount ?? 0} graded${metric ? `, ${metric}` : ""}`;
  return <section className={`chat-resource-summary ${expanded ? "" : "compact"}`} aria-label={`${current.kind === "experiment" ? "Benchmark" : "Dataset"}: ${current.name}`}>
    <ChatResourceToolbar name={current.name} version={current.revision} summary={summary} primary={primary} actions={actions}>
      <dl>
        <dt>Status</dt><dd>{current.state}</dd>
        {current.kind === "dataset" ? <><dt>Storage</dt><dd>{current.syncState ?? "Local"}</dd><dt>Grader checks</dt><dd>{current.checkState ?? "Not checked"}</dd></> : <>
          <dt>Model</dt><dd>{current.model ?? "Unavailable"}</dd><dt>Location</dt><dd>{current.location ?? "local"}</dd>
          {current.benchmark && <><dt>Benchmark revision</dt><dd>{current.benchmark.revision}</dd></>}
          <dt>{current.scoreLabel ?? "Mean task score"}</dt><dd>{metric || "Unavailable"}</dd>
          <dt>Cost</dt><dd>{current.costUsd == null ? "Unavailable" : `$${current.costUsd.toFixed(4)}`}</dd>
          <dt>Quality failures</dt><dd>{current.qualityFailureCount ?? "Unavailable"}</dd>
          <dt>Execution failures</dt><dd>{current.executionFailureCount ?? "Unavailable"}</dd>
          <dt>Ungraded</dt><dd>{current.ungradedCount ?? "Unavailable"}</dd>
        </>}
      </dl>
    </ChatResourceToolbar>
    {expanded && <div className={`training-table-wrap chat-resource-table ${expanded ? "expanded" : ""}`} tabIndex={0} aria-label="Resource rows">
      <table className="training-data-table evaluation-workspace-table"><TechnicalTableHead><tr><th>{current.kind === "dataset" ? "Task" : "Case"}</th><th>{current.kind === "dataset" ? "Graders" : "Outcome"}</th>{current.kind === "experiment" && <th>Score</th>}</tr></TechnicalTableHead>
        <tbody>{rows.length ? rows.slice(rowPage * 5, rowPage * 5 + 5).map(row=><tr key={row.id}><td title={row.label}>{row.label}</td><td title={row.detail}>{row.detail}</td>{current.kind === "experiment" && <td>{row.score == null ? "Unavailable" : `${(row.score*100).toFixed(1)}%`}</td>}</tr>) : <tr><td colSpan={current.kind === "experiment" ? 3 : 2}>{["Creating","Importing"].includes(current.state) ? "Waiting for saved tasks…" : "No saved rows to show."}</td></tr>}</tbody>
      </table>
    </div>}
    {expanded && rows.length > 5 && <div className="chat-resource-pagination"><button type="button" disabled={rowPage === 0} onClick={()=>setRowPage(value=>value-1)}>Previous</button><span>{rowPage+1}/{Math.ceil(rows.length/5)}</span><button type="button" disabled={(rowPage+1)*5 >= rows.length} onClick={()=>setRowPage(value=>value+1)}>Show more</button></div>}
    {setup && <div className="chat-resource-run-setup"><p>Run the saved Dataset, version {current.kind === "dataset" ? current.revision : current.datasetRevision}. The total budget includes model calls and grading.{location === "cloud" ? " Cloud execution publishes this exact revision and enables Dataset sync." : ""}</p>
      <DropdownSelect label="Execution location" value={location} options={[{value:"local",label:"Local"},{value:"cloud",label:"Cloud",description:"Publish this saved version and run in the linked workspace"}]} onChange={value=>{setLocation(value as "local"|"cloud");setSelectedModels([]);setModel("");setOperationId(null);}} disabled={busy}/>
      <DropdownSelect label="Evaluated model" value={model} options={[{value:"",label:"Select model"},...models.filter(model=>location === "local" || model.providerId === "openpond").map(m=>({value:`${m.providerId}/${m.id}`,label:m.name,description:m.providerId}))]} onChange={value=>{setModel(value);setOperationId(null);}} disabled={busy} />
      <button type="button" className="training-button secondary" disabled={busy || !model || selectedModels.includes(model) || selectedModels.length>=8} onClick={()=>{setSelectedModels([...selectedModels,model]);setModel("");setOperationId(null);}}>Add model</button>
      {selectedModels.length>0 && <table className="training-data-table"><TechnicalTableHead><tr><th>Selected model</th><th>Actions</th></tr></TechnicalTableHead><tbody>{selectedModels.map(key=><tr key={key}><td>{models.find(model=>`${model.providerId}/${model.id}`===key)?.name ?? key}</td><td><button type="button" className="training-text-button" disabled={busy} onClick={()=>{setSelectedModels(selectedModels.filter(value=>value!==key));setOperationId(null);}}>Remove</button></td></tr>)}</tbody></table>}
      {!models.length && <p>Sign in to Codex or configure a supported local inference endpoint, a priced OpenPond model, or Claude API provider in Settings before running.</p>}
      {subscriptionOnly ? <p>Uses your signed-in Codex account with Lite reasoning. No dollar budget is required. Token usage is retained; dollar cost is unavailable.</p> : <label>Total budget (USD)<input type="number" min="0.000001" step="any" value={budget} onChange={event=>{setBudget(event.target.value);setOperationId(null);}} disabled={busy} /></label>}
      <label>Maximum tasks<input type="number" min="1" max="100" value={taskLimit} onChange={event=>{setTaskLimit(event.target.value);setOperationId(null);}} disabled={busy} /></label>
      <button type="button" className="training-button" disabled={busy || !selectedModels.length && !model || !subscriptionOnly && !budget} onClick={()=>void perform(run)}>{location === "cloud" ? "Run in cloud" : "Run benchmark"}</button><button type="button" className="training-button secondary" disabled={busy} onClick={()=>setSetup(false)}>Close</button>
    </div>}

    {error && <ErrorToast error={error} />}
    {launched.map(resource=><ChatResourceSummary key={resource.id} initial={resource} connection={connection} />)}
  </section>;
}
