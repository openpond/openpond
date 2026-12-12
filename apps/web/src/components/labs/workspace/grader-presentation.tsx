import { Bot, Braces, Code2, File, FileDiff, FlaskConical, ListChecks, Package, Radio, Sparkles, Text, UserRound, type LucideIcon } from "lucide-react";
import { useRunEvidenceTooltip } from "../../training/useRunEvidenceTooltip";

const types: Record<string, { label: string; Icon: LucideIcon }> = {
  custom_verifier: { label: "Code verifier", Icon: Code2 },
  local_metric: { label: "Local metric", Icon: Code2 },
  file: { label: "File", Icon: File },
  diff: { label: "Diff", Icon: FileDiff },
  test: { label: "Test", Icon: FlaskConical },
  model_judge: { label: "LLM judge", Icon: Bot },
  state: { label: "Exact fields", Icon: ListChecks },
  content: { label: "Text answer", Icon: Text },
  schema: { label: "Output schema", Icon: Braces },
  artifact: { label: "Artifact reference", Icon: Package },
  runtime_event: { label: "Runtime events", Icon: Radio },
  human: { label: "Human review", Icon: UserRound },
  learned_model: { label: "Learned reward model", Icon: Sparkles },
};

export const graderTypeOptions = Object.entries(types).map(([value, { label, Icon }]) => ({
  value, label, leadingIcon: <Icon size={14} aria-hidden />,
}));

export function GraderTypeIcon({ kind }: { kind: string }) {
  const { label, Icon } = types[kind] ?? { label: kind.replaceAll("_", " "), Icon: ListChecks };
  const tooltip = useRunEvidenceTooltip(label);
  return <span className="grader-type-icon" role="img" aria-label={label} {...tooltip.triggerProps}>
    <Icon size={14} aria-hidden />
    {tooltip.tooltip}
  </span>;
}
