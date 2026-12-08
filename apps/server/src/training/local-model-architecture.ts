import { z } from "zod";
import { contentHash } from "@openpond/harness";
import { ModelArchitectureSchema, type ModelArchitecture } from "openpond-sdk/training";
import type { SqliteStore } from "../store/store.js";
import { createLocalSftVersionReader } from "./local-sft-model-version.js";
import {
  localTrainingModelAssets,
  readTensorInventory,
  verifiedMetadata,
} from "./local-training-model-assets.js";

const id = z.string().min(1).max(240),
  hash = z.string().regex(/^[a-f0-9]{64}$/);
const request = z
  .object({
    profileId: id,
    projectId: id,
    versionId: id,
    artifactId: id,
    bundleHash: hash,
    section: z.string().regex(/^(overview|layer-[0-9]+)$/),
    descriptionHash: hash.optional(),
  })
  .strict();
const fail = (message: string): never => {
  throw new Error(message);
};

export async function localArchitecture(
  store: SqliteStore,
  home: string,
  raw: unknown,
  signal?: AbortSignal,
) {
  const q = request.parse(raw);
  const source = {
    location: "local" as const,
    projectId: q.projectId,
    versionId: q.versionId,
    artifactId: q.artifactId,
    bundleHash: q.bundleHash,
  };
  const reader = createLocalSftVersionReader(store, home, fail);
  const selected = await reader.resolve(source, q.profileId);
  const { weights, config } = await reader.adapterFiles(source, selected, signal);
  const base = selected.version.baseModel;
  const layout = z
    .object({
      model_type: z.enum(["qwen2", "qwen3", "llama"]),
      hidden_size: z.number().int().positive(),
      intermediate_size: z.number().int().positive(),
      num_attention_heads: z.number().int().positive(),
      num_key_value_heads: z.number().int().positive().nullish(),
      head_dim: z.number().int().positive().nullish(),
      tie_word_embeddings: z.boolean().optional(),
      num_hidden_layers: z.number().int().positive().max(500),
    })
    .parse(await localTrainingModelAssets(home).architectureConfig(base.modelAssetId!));
  const adapter = z
    .object({
      r: z.number().int().positive(),
      lora_alpha: z.number().positive(),
      use_rslora: z.boolean().optional(),
      use_dora: z.literal(false).optional(),
      rank_pattern: z.object({}).strict().optional(),
      alpha_pattern: z.object({}).strict().optional(),
    })
    .parse(await verifiedMetadata(config.path, config.sha256));
  const inventory = await readTensorInventory(weights.path);
  const hidden = layout.hidden_size;
  const dim = layout.head_dim ?? hidden / layout.num_attention_heads;
  const qWidth = dim * layout.num_attention_heads;
  const kvWidth = dim * (layout.num_key_value_heads ?? layout.num_attention_heads);
  const widths: Record<string, [number, number]> = {
    q_proj: [hidden, qWidth],
    k_proj: [hidden, kvWidth],
    v_proj: [hidden, kvWidth],
    o_proj: [qWidth, hidden],
    gate_proj: [hidden, layout.intermediate_size],
    up_proj: [hidden, layout.intermediate_size],
    down_proj: [layout.intermediate_size, hidden],
  };
  const pairs = new Map<string, typeof inventory>();
  for (const t of inventory) {
    const match =
      /^(?:base_model\.model\.)?model\.layers\.(\d+)\.(self_attn|mlp)\.(q_proj|k_proj|v_proj|o_proj|gate_proj|up_proj|down_proj)\.lora_([AB])\.weight$/.exec(
        t.name,
      );
    if (!match || Number(match[1]) >= layout.num_hidden_layers) fail("Unsupported local tensor.");
    const key = match![1] + "." + match![3],
      pair = pairs.get(key) ?? [];
    const side = match![4] === "A" ? 0 : 1;
    const site = match![3]!;
    const attention = ["q_proj", "k_proj", "v_proj", "o_proj"].includes(site);
    if (
      pair[side] ||
      match![2] !== (attention ? "self_attn" : "mlp") ||
      t.shape[side === 0 ? 1 : 0] !== widths[site]![side]
    )
      fail("Local adapter does not match its base projection.");
    pair[side] = t;
    pairs.set(key, pair);
  }
  if (!pairs.size) fail("No local LoRA projections were retained.");
  for (const [a, b] of pairs.values())
    if (
      !a ||
      !b ||
      a.shape.length !== 2 ||
      b.shape.length !== 2 ||
      a.shape[0] !== adapter.r ||
      b.shape[1] !== adapter.r
    )
      fail("Invalid LoRA pair.");
  const descriptionHash = contentHash({
    generator: 2,
    layout,
    adapter,
    version: selected.version.contentHash,
    inventory,
  });
  if ((q.section !== "overview" || q.descriptionHash) && q.descriptionHash !== descriptionHash)
    fail("Reopen this version.");
  const sections = [
    { id: "overview", label: "Overview" },
    ...Array.from({ length: layout.num_hidden_layers }, (_, i) => ({
      id: "layer-" + i,
      label: "Layer " + i,
    })),
  ];
  const nodes: ModelArchitecture["nodes"] = [];
  function add(
    id: string,
    op: string,
    inputs: string[] = [],
    tensors: typeof inventory = [],
    section?: string,
    facts: string[] = [],
  ) {
    nodes.push({
      id,
      op,
      inputs,
      tensors,
      facts,
      ...(section ? { section } : {}),
    });
    return id;
  }
  if (q.section === "overview") {
    let last = add("embedding", "Token embedding", [add("tokens", "Token IDs")]);
    for (let i = 0; i < layout.num_hidden_layers; i++) {
      const count = [...pairs.keys()].filter((k) => k.startsWith(i + ".")).length;
      last = add(
        "layer-" + i,
        "Layer " + i + (count ? " / " + count + " LoRA targets" : ""),
        [last],
        [],
        "layer-" + i,
      );
    }
    add(
      "head",
      "Language model head",
      [add("norm", "Final normalization", [last])],
      [],
      undefined,
      layout.tie_word_embeddings ? ["Shares weights with token embedding"] : [],
    );
  } else {
    const layer = Number(q.section.slice(6));
    function projection(site: string, input: string) {
      const original = add(site, site, [input]),
        pair = pairs.get(layer + "." + site);
      if (!pair) return original;
      const a = add(site + "-A", "LoRA A", [input], [pair[0]!], undefined, [
        "Rank " + adapter.r,
        "Alpha " + adapter.lora_alpha,
        adapter.use_rslora ? "Rank-stabilized scaling" : "Standard LoRA scaling",
      ]);
      const b = add(site + "-B", "LoRA B", [a], [pair[1]!]);
      const scale = adapter.lora_alpha / (adapter.use_rslora ? Math.sqrt(adapter.r) : adapter.r);
      return add(site + "-sum", "Add update", [
        original,
        add(site + "-scale", "Scale × " + scale, [b]),
      ]);
    }
    const input = add("input", "Layer " + layer + " input"),
      norm = add("norm", "Input normalization", [input]);
    const attn = add(
      "attention",
      "Self attention",
      ["q_proj", "k_proj", "v_proj"].map((site) => projection(site, norm)),
    );
    const residual = add("residual", "Residual add", [input, projection("o_proj", attn)]);
    const post = add("post", "Post-attention normalization", [residual]);
    const gated = add("gated", "Gated activation", [
      projection("gate_proj", post),
      projection("up_proj", post),
    ]);
    add("output", "Residual add", [residual, projection("down_proj", gated)]);
  }
  return ModelArchitectureSchema.parse({
    schemaVersion: "openpond.modelArchitecture.v1",
    teamId: q.profileId,
    modelProjectId: q.projectId,
    subject: { kind: "saved", versionHash: source.bundleHash },
    descriptionHash,
    section: q.section,
    sections,
    nodes,
    base: base.modelId,
    revision: base.revision,
    method: "Local LoRA",
    coverage: "partial",
    notes: [
      "Decoder modules derived from the local " +
        layout.model_type +
        " configuration. Adapter shapes match the saved checkpoint and base projections. Internal attention operations and training lineage are omitted.",
    ],
  });
}
