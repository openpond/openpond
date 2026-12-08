import { z } from "zod";
import { OpenPondProtocolError } from "./protocol.js";

const id = z.string().min(1).max(240);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const section = z
  .string()
  .regex(/^(overview|layer-[0-9]{1,5}|changes-[0-9]{1,5})$/);
const subject = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("saved"), versionHash: digest }).strict(),
  z
    .object({
      kind: z.literal("registry"),
      artifactId: id,
      artifactHash: digest,
    })
    .strict(),
  z
    .object({
      kind: z.literal("checkpoint"),
      jobId: id,
      checkpointId: id,
      artifactHash: digest,
    })
    .strict(),
]);
export const ModelArchitectureRequestSchema = z
  .object({
    teamId: id,
    modelProjectId: id,
    subject,
    section,
    descriptionHash: digest.optional(),
  })
  .strict()
  .refine(
    (v) => v.section === "overview" || !!v.descriptionHash,
    "Open the overview before selecting a section.",
  );
export type ModelArchitectureRequest = z.infer<
  typeof ModelArchitectureRequestSchema
>;

const tensor = z
  .object({
    name: id,
    dtype: id,
    shape: z.array(z.union([z.number().int().positive(), id])).max(12),
  })
  .strict();
const node = z
  .object({
    id,
    op: id,
    inputs: z.array(id).max(64),
    tensors: z.array(tensor).max(64),
    facts: z.array(z.string().max(512)).max(64),
    section: section.optional(),
  })
  .strict();
export const ModelArchitectureSchema = z
  .object({
    schemaVersion: z.literal("openpond.modelArchitecture.v1"),
    teamId: id,
    modelProjectId: id,
    subject,
    section,
    descriptionHash: digest,
    base: id,
    revision: id.nullable(),
    method: id,
    coverage: z.enum(["complete", "partial", "unavailable"]),
    notes: z.array(z.string().max(512)).max(64),
    sections: z.array(z.object({ id: section, label: id }).strict()).max(512),
    nodes: z.array(node).max(512),
  })
  .strict()
  .superRefine((v, ctx) => {
    const ids = new Set<string>();
    const sections = new Set(v.sections.map((s) => s.id));
    if (sections.size !== v.sections.length || !sections.has(v.section))
      ctx.addIssue({
        code: "custom",
        message: "Invalid architecture section.",
      });
    for (const n of v.nodes) {
      if (
        ids.has(n.id) ||
        n.inputs.some((i) => !ids.has(i)) ||
        (n.section && !sections.has(n.section))
      )
        ctx.addIssue({
          code: "custom",
          message: "Invalid architecture connection.",
        });
      ids.add(n.id);
    }
  });
export type ModelArchitecture = z.infer<typeof ModelArchitectureSchema>;

export function architectureQuery(raw: ModelArchitectureRequest) {
  const { teamId, subject, section, descriptionHash } =
    ModelArchitectureRequestSchema.parse(raw);
  return new URLSearchParams({
    teamId,
    ...subject,
    section,
    ...(descriptionHash ? { descriptionHash } : {}),
  });
}

export const ArchitectureInventoryQuerySchema = z
  .object({
    jobId: id.optional(),
    cursor: z.string().min(1).max(512).optional(),
  })
  .strict();
export const ArchitectureInventoryRequestSchema =
  ArchitectureInventoryQuerySchema.extend({ teamId: id, modelProjectId: id });
export const ArchitectureInventorySchema = z
  .object({
    schemaVersion: z.literal("openpond.architectureInventory.v1"),
    teamId: id,
    modelProjectId: id,
    jobId: id.nullable(),
    items: z.array(z.object({ label: id, subject }).strict()).max(50),
    nextCursor: z.string().max(512).nullable(),
  })
  .strict();
export type ArchitectureInventoryRequest = z.infer<
  typeof ArchitectureInventoryRequestSchema
>;

export function createModelArchitectureClient(
  request: (path: string, init?: RequestInit) => Promise<unknown>,
) {
  return {
    async listArchitectureOutputs(
      raw: ArchitectureInventoryRequest,
      signal?: AbortSignal,
    ) {
      const { modelProjectId, teamId, jobId, cursor } =
        ArchitectureInventoryRequestSchema.parse(raw);
      const params = new URLSearchParams({
        kind: "inventory",
        teamId,
        ...(jobId ? { jobId } : {}),
        ...(cursor ? { cursor } : {}),
      });
      const page = ArchitectureInventorySchema.parse(
        await request(
          "/v1/training/models/" +
            encodeURIComponent(modelProjectId) +
            "/architecture?" +
            params,
          { signal },
        ),
      );
      if (
        page.teamId !== teamId ||
        page.modelProjectId !== modelProjectId ||
        page.jobId !== (jobId ?? null) ||
        page.items.some((i) =>
          jobId
            ? i.subject.kind !== "checkpoint" || i.subject.jobId !== jobId
            : false,
        )
      )
        throw new OpenPondProtocolError(
          "architecture_inventory_mismatch",
          "Reopen the selected model.",
        );
      return page;
    },
    async getArchitecture(
      raw: ModelArchitectureRequest,
      signal?: AbortSignal,
    ): Promise<ModelArchitecture> {
      const input = ModelArchitectureRequestSchema.parse(raw);
      const path =
        "/v1/training/models/" +
        encodeURIComponent(input.modelProjectId) +
        "/architecture?" +
        architectureQuery(input);
      const graph = ModelArchitectureSchema.parse(
        await request(path, { signal }),
      );
      if (
        graph.teamId !== input.teamId ||
        graph.modelProjectId !== input.modelProjectId ||
        graph.section !== input.section ||
        JSON.stringify(graph.subject) !== JSON.stringify(input.subject) ||
        (input.descriptionHash &&
          graph.descriptionHash !== input.descriptionHash) ||
        new TextEncoder().encode(JSON.stringify(graph)).byteLength > 131072
      )
        throw new OpenPondProtocolError(
          "model_architecture_mismatch",
          "Reopen the exact model architecture.",
        );
      return graph;
    },
  };
}

// Python supplies workspace and project through its existing resource transport.
export const ModelArchitectureQuerySchema = z
  .object({
    subject,
    section,
    descriptionHash: digest.optional(),
  })
  .strict();
