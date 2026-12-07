import { FileOutputRefSchema, WorkOutputsResponseSchema, type FileOutputRef, type RuntimeEvent } from "@openpond/contracts";

export function workOutputCatalog(eventGroups: RuntimeEvent[][]) {
  return WorkOutputsResponseSchema.parse({
    outputs: eventGroups.flatMap(activeFileOutputRefs)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
  });
}

export function activeFileOutputRefs(events: RuntimeEvent[]): FileOutputRef[] {
  const accumulator = createOutputReferenceAccumulator();
  for (const event of events) accumulator.accept(event);
  return accumulator.values();
}

export function createOutputReferenceAccumulator(maxRefs = Number.POSITIVE_INFINITY) {
  const outputs = new Map<string, FileOutputRef>();
  const deleted = new Set<string>();
  function accept(event: RuntimeEvent) {
    const refs = fileOutputRefs(event.data);
    if (outputs.size + deleted.size + refs.length > maxRefs) throw new Error("remote_output_reference_limit");
    if (event.action === "work_output_delete" && event.status === "completed") {
      for (const output of refs) {
        const key = fileOutputRevisionKey(output);
        deleted.add(key);
        outputs.delete(key);
      }
      return;
    }
    if (event.action === "work_output_read") return;
    for (const output of refs) {
      const key = fileOutputRevisionKey(output);
      if (!deleted.has(key)) outputs.set(key, output);
    }
  }
  return { accept, values: () => [...outputs.values()] };
}

function fileOutputRevisionKey(output: FileOutputRef): string {
  return `${output.sourceTaskId}:${output.id}:${output.revision}`;
}

export function fileOutputRefs(value: unknown, depth = 0): FileOutputRef[] {
  if (depth > 8 || !value || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => fileOutputRefs(item, depth + 1));
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "file") {
    const parsed = FileOutputRefSchema.safeParse(record);
    if (parsed.success) return [parsed.data];
  }
  return Object.values(record).flatMap((child) =>
    fileOutputRefs(child, depth + 1)
  );
}
