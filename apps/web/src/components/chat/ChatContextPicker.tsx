import { useEffect, useState } from "react";
import type { ChatContextSelection, ChatContextTarget } from "@openpond/contracts";
import type { useChatContextSelection } from "../../hooks/useChatContextSelection";
import { ErrorToast } from "../common/ErrorToast";
import { Boxes, Check, Plus, Target, X } from "../icons";

export type ResourceContextType = "model" | "experiment";
const labels = { model: "Model", experiment: "Benchmark" } as const;

export function selectedResourceContextType(selection: Pick<ChatContextSelection, "target" | "draft"> | null | undefined): ResourceContextType | null {
  if (!selection || selection.target.kind === "dataset") return null;
  const operation = selection.draft?.operationType ?? selection.target.draft?.operationType;
  return selection.target.kind === "experiment" && (!operation || operation === "evaluate") ? "experiment" : "model";
}

export function ChatContextPicker({ context, type, query, disabled, onClose }: {
  context: ReturnType<typeof useChatContextSelection>;
  type: ResourceContextType;
  query: string;
  disabled: boolean;
  onClose(): void;
}) {
  const [error, setError] = useState<string | null>(null);
  const { setCatalogSource } = context;
  useEffect(() => {
    setCatalogSource(type);
    return () => setCatalogSource(null);
  }, [setCatalogSource, type]);
  const selected = context.selection;
  const choices = (context.catalog.data?.options ?? []).filter(option =>
    selectedResourceContextType(option) === type);
  const trainingModelId = selected?.training?.location === "cloud"
    ? selected.training.job.modelProjectId : selected?.training?.modelId;
  const current = selected?.training && type === "model"
    ? choices.find(choice => choice.target.id === trainingModelId && choice.target.location === selected.training?.location) ?? selected
    : selectedResourceContextType(selected) === type ? selected : null;
  const value = current ? JSON.stringify(current.target) : "";
  if (current && !choices.some(choice => JSON.stringify(choice.target) === value)) choices.unshift(current);
  const needle = query.trim().toLowerCase();
  const visibleChoices = choices.filter(choice =>
    `${choice.label} ${choice.detail} ${choice.target.location === "cloud" ? "OpenPond Managed" : "Local"}`.toLowerCase().includes(needle));
  const labelCounts = new Map<string, number>();
  for (const { label, target } of choices) {
    const key = `${target.location}:${label}`;
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }
  const selecting = disabled || context.selecting;
  const Icon = type === "model" ? Boxes : Target;
  const issue = error ?? context.selectionError?.message ?? context.catalog.error?.message ?? context.catalog.data?.warning;

  async function select(target: ChatContextTarget | null, newExperiment = false) {
    setError(null);
    try {
      if (await context.select(target, newExperiment ? { newExperiment: true } : undefined)) onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not select the resource context.");
    }
  }

  const hasMore = type === "experiment" && context.catalog.hasNextPage;
  return <>
    <div className="composer-menu-items">
      {visibleChoices.map(choice => {
        const key = JSON.stringify(choice.target);
        const selected = key === value;
        const location = choice.target.location === "cloud" ? "OpenPond Managed" : "Local";
        const duplicate = (labelCounts.get(`${choice.target.location}:${choice.label}`) ?? 0) > 1;
        const detail = [location, choice.detail, duplicate ? choice.target.id.slice(-8) : null].filter(Boolean).join(", ");
        return <button key={key} type="button" role="menuitemradio" aria-checked={selected}
          className={`composer-project-option ${selected ? "selected" : ""}`} disabled={selecting}
          onClick={() => selected ? onClose() : void select(choice.target)}>
          <Icon size={14} />
          <span><strong>{choice.label}</strong><small>{detail}</small></span>
          {selected ? <Check size={14} /> : null}
        </button>;
      })}
      {!visibleChoices.length ? <div className="composer-menu-empty" role="status">
        {context.catalog.isPending ? "Loading…" : `No ${labels[type].toLowerCase()}s found`}
      </div> : null}
    </div>
    {current || hasMore ? <div className="composer-project-actions">
      {type === "model" && current?.target.kind === "model" && current.target.location === "cloud"
        ? <button type="button" role="menuitem" className="composer-project-option action" disabled={selecting}
          onClick={() => void select(current.target, true)}>
          <Plus size={14} /><span><strong>New benchmark from saved Model</strong></span>
        </button> : null}
      {current ? <button type="button" role="menuitem" className="composer-project-option action"
        disabled={selecting} onClick={() => void select(null)}>
        <X size={14} /><span><strong>Clear {labels[type].toLowerCase()} context</strong></span>
      </button> : null}
      {hasMore ? <button type="button" role="menuitem" className="composer-project-option action"
        disabled={context.catalog.isFetchingNextPage} onClick={() => void context.catalog.fetchNextPage()}>
        <Plus size={14} /><span><strong>More Benchmarks</strong></span>
      </button> : null}
    </div> : null}
    {issue ? <ErrorToast error={issue}>
      {context.catalog.error || context.catalog.data?.warning ? <button type="button" onClick={() => void context.catalog.refetch()}>Retry</button> : null}
    </ErrorToast> : null}
  </>;
}
