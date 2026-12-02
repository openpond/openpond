import { readFile } from "node:fs/promises";
import { createHostedModelSetupClient, HostedModelSetupInputSchema, ReviewedHostedModelSetupSchema } from "openpond-sdk";
import { hostedTrainingConnection } from "./hosted-training-account";
import { hostedCliFetch } from "./common/hosted-cli-fetch";
import { optionString } from "./common/options";

export async function runTrainingModelSetup(options: Record<string, string | boolean>, rest: string[]) {
  const [action, path] = rest;
  if (!path || rest.length !== 2) throw new Error(`Use training ${action} with one JSON file.`);
  const bytes = await readFile(path);
  if (bytes.byteLength > 2 * 1024 * 1024) throw new Error("Model setup input exceeds 2 MiB.");
  const input: unknown = JSON.parse(bytes.toString("utf8"));
  const { context, baseUrl } = await hostedTrainingConnection(options);
  const client = createHostedModelSetupClient({
    baseUrl, apiKey: context.token, teamId: optionString(options, "teamId") || undefined,
    fetch: (url, init) => hostedCliFetch(url, { ...init, signal: AbortSignal.timeout(60_000) }),
  });
  if (action === "preview-model") {
    const result = await client.previewModel(HostedModelSetupInputSchema.parse(input));
    console.log(JSON.stringify(result, null, 2));
    if (!result.preview.check.canSave) process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(await client.applyModel(ReviewedHostedModelSetupSchema.parse(input)), null, 2));
}
