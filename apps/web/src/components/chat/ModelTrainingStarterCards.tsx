import { useRef } from "react";
import { Bot, Braces, GraduationCap, Network, Route, Workflow } from "../icons";
import { useResourceSetupDraft, type ComposerDraftStore } from "../../lib/composer-draft-store";
import { newResourceSetup, selectModelSetupMethod, type ResourceSetupDraft, type ResourceSetupMethod } from "../../lib/resource-setup-prompt";
import "./model-training-starter-cards.css";

const trainingStarters = [
  {
    id: "sft",
    title: "Train a model with SFT",
    description: "Learn math reasoning with GSM8K.",
    icon: GraduationCap,
    method: "SFT",
  },
  {
    id: "grpo",
    title: "Train a model with RL",
    description: "Learn from rewards with GRPO.",
    icon: Network,
    method: "GRPO",
  },
] as const;

const chatStarters = [
  {
    id: "workflow",
    title: "Create a workflow",
    description: "Schedule a recurring task with /workflow.",
    icon: Workflow,
    prefix: "/workflow ",
  },
  {
    id: "agent",
    title: "Create an agent",
    description: "Describe what your agent should do.",
    icon: Bot,
    prefix: "Help me create an agent to ",
  },
] as const;

const modelStarters = [
  {
    id: "decision",
    title: "Train a Decision Model",
    description: "Learn to choose between options.",
    icon: Route,
    method: "Decision",
  },
  {
    id: "weight-space",
    title: "Weight-space programming",
    description: "Edit model weights with a program.",
    icon: Braces,
    method: "Weight-space programming",
  },
] as const;

/** Synchronous draft insertion uses the current scoped store; it never submits a turn. */
export function ModelTrainingStarterCards({
  draftStore,
  scopeKey,
  submissionScopeKey,
  getCurrentSubmissionScopeKey,
  disabled,
  resourceKind,
  development,
  onOpenModel,
  onFocus,
}: {
  draftStore: ComposerDraftStore;
  scopeKey: string;
  submissionScopeKey: string;
  getCurrentSubmissionScopeKey(): string;
  disabled?: boolean;
  development: boolean;
  resourceKind?: ResourceSetupDraft["kind"];
  onOpenModel(method: NonNullable<ResourceSetupMethod>): void;
  onFocus(): void;
}) {
  const inserted = useRef<{ scope: string; prefix: string } | null>(null);
  function applyStarter(prefix: string) {
    const previous = inserted.current;
    const prompt = draftStore.getSnapshot();
    const body = previous?.scope === scopeKey && prompt.startsWith(previous.prefix)
      ? prompt.slice(previous.prefix.length) : prompt;
    const next = prefix && !body.startsWith(prefix) ? prefix + body : body;
    if (next !== prompt) draftStore.setForScope(scopeKey, next);
    inserted.current = prefix ? { scope: scopeKey, prefix } : null;
  }
  const setup = useResourceSetupDraft(draftStore, scopeKey);
  const inChat = !development && (!resourceKind || resourceKind === "chat") && !setup;
  const starters = [...trainingStarters, ...(inChat ? chatStarters : modelStarters)];
  return (
    <section
      className="model-training-starters"
      aria-label={inChat ? "Start a chat" : "Start model training"}
    >
      {starters.map(starter => {
        const { id, title, description, icon: Icon } = starter;
        return (
          <button
            key={id}
            type="button"
            className="model-training-starter"
            disabled={disabled}
            onClick={() => {
              if (
                disabled ||
                draftStore.getScopeKey() !== scopeKey ||
                getCurrentSubmissionScopeKey() !== submissionScopeKey
              )
                return;
              if ("prefix" in starter) {
                applyStarter(starter.prefix);
                onFocus();
                return;
              }
              const { method } = starter;
              const kind = resourceKind ?? draftStore.getResourceSetup(scopeKey)?.kind;
              if (kind && kind !== "model" && kind !== "chat") {
                onOpenModel(method);
                return;
              }
              if (inChat) applyStarter("");
              draftStore.setResourceSetup(scopeKey, current =>
                selectModelSetupMethod(current?.kind === "model" ? current : newResourceSetup("model"), method));
              onFocus();
            }}
          >
            <Icon size={18} aria-hidden />
            <span className="model-training-starter-title">{title}</span>
            <span className="model-training-starter-description">
              {description}
            </span>
          </button>
        );
      })}
    </section>
  );
}
