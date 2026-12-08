import type { ModelArchitecture } from "openpond-sdk/training";

// Netron's experimental message reader indexes graph values by position.
// Keep this conversion separate from the versioned SDK wire format.
export function netronMessage(graph: ModelArchitecture) {
  const network = netronNetwork(graph.nodes);
  return JSON.stringify({
    signature: "netron:openpond",
    format: "OpenPond",
    producer: "OpenPond Desktop",
    description: [
      graph.base,
      graph.method,
      graph.section,
      graph.coverage,
      ...graph.notes,
    ].join("\n"),
    metadata: [
      { name: "Model", value: graph.base },
      { name: "Section", value: graph.section },
      { name: "Coverage", value: graph.coverage },
      { name: "Output type", value: graph.subject.kind },
      {
        name: "Output hash",
        value:
          graph.subject.kind === "saved"
            ? graph.subject.versionHash
            : graph.subject.artifactHash,
      },
      { name: "Revision", value: graph.revision ?? "Unknown" },
      { name: "Description hash", value: graph.descriptionHash },
    ],
    graphs: [network],
  });
}

export function netronNetwork(
  graphNodes: Pick<
    ModelArchitecture["nodes"][number],
    "id" | "op" | "facts" | "inputs" | "tensors"
  >[],
) {
  const values: object[] = [];
  const outputs = new Map<string, number>();
  const consumed = new Set<string>();
  const port = (name: string, index: number) => ({ name, value: [index] });
  const nodes = graphNodes.map((node) => {
    const inputs = node.inputs.map((id) => {
      const index = outputs.get(id);
      if (index === undefined)
        throw new Error("Missing architecture connection.");
      consumed.add(id);
      return port(id, index);
    });
    for (const t of node.tensors) {
      const type = { dataType: t.dtype, shape: { dimensions: t.shape } };
      inputs.push(
        port(
          t.name,
          values.push({ name: node.id + "/" + t.name, initializer: { type } }) -
            1,
        ),
      );
    }
    const index = values.push({ name: node.id }) - 1;
    outputs.set(node.id, index);
    return {
      name: node.id,
      type: { name: node.op },
      inputs,
      outputs: [port("output", index)],
      attributes: node.facts.map((value, i) => ({
        name: "Detail " + (i + 1),
        type: "string",
        value,
      })),
    };
  });
  const leaves = [...outputs]
    .filter(([id]) => !consumed.has(id))
    .map(([id, index]) => port(id, index));
  return { values, nodes, inputs: [], outputs: leaves };
}
