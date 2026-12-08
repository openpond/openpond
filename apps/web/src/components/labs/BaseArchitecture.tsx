import { useErrorToast } from "../../app/AppToastContext";
import { Viewer, useNetronFrame } from "./ArchitectureExplorer";
import { netronNetwork } from "./architecture-message";
import config from "./qwen4-base.json";

// Only use the published configuration for its exact repository and revision.
const source = `https://huggingface.co/${config.modelId}/blob/${config.revision}/config.json`;
function baseGraph() {
  const nodes: Parameters<typeof netronNetwork>[0] = [];
  function add(id: string, op: string, inputs: string[], ...facts: string[]) {
    nodes.push({ id, op, inputs, facts, tensors: [] });
    return id;
  }
  const tokens = add("Tokens", "Input", []);
  let previous = add(
    "Token embeddings",
    "Embedding",
    [tokens],
    `Vocabulary ${config.vocab_size}`,
    `Width ${config.hidden_size}`,
  );
  const ngram = add(
    "Native n-grams",
    "NGram",
    [tokens],
    `Maximum order ${config.ngram_size}`,
  );
  config.layer_types.forEach((type, i) => {
    const inputs = [previous];
    if (config.ple_layer_ids.includes(i)) inputs.push(ngram);
    const full = type === "full_attention";
    previous = add(
      "Layer " + i,
      full ? "Full attention + MoE" : "Linear attention + MoE",
      inputs,
      `Hidden width ${config.hidden_size}`,
      `${config.num_experts_per_tok} of ${config.num_experts} routed experts per token`,
      ...(full
        ? [
            `${config.num_attention_heads} attention heads, ${config.num_key_value_heads} key/value heads`,
          ]
        : []),
      ...(inputs.length > 1 ? ["Per-layer embedding with native n-grams"] : []),
    );
  });
  add("Token scores", "Language model head", [previous]);
  return JSON.stringify({
    signature: "netron:openpond",
    format: "Base model configuration",
    producer: "OpenPond Desktop",
    name: config.modelId,
    description: source,
    metadata: [
      { name: "Base model", value: config.modelId },
      { name: "Revision", value: config.revision },
      { name: "Coverage", value: "Text layers and native n-grams from the base configuration" },
    ],
    graphs: [netronNetwork(nodes)],
  });
}
function ConfigViewer() {
  const frame = useNetronFrame();
  useErrorToast(frame.error, { prefix: "Architecture" });
  return (
    <section className="architecture-explorer">
      {frame.isError ? (
        <button
          type="button"
          className="training-button secondary"
          onClick={() => void frame.refetch()}
        >
          Retry viewer
        </button>
      ) : frame.data ? (
        <Viewer template={frame.data} data={baseGraph()} onNode={() => {}} />
      ) : (
        <p role="status">Loading architecture…</p>
      )}
    </section>
  );
}
export default function BaseArchitecture({
  base,
}: {
  base: { modelId: string; revision?: string | null };
}) {
  if (base.modelId !== config.modelId || base.revision !== config.revision)
    return (
      <p>
        No saved version or checkpoint is visible. A base diagram is unavailable
        for {base.modelId} at this revision.
      </p>
    );
  return <ConfigViewer />;
}
