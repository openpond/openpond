import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHarnessPolicySourcePackage, createHarnessSourcePackage } from "@openpond/harness";
import { compileLocalHarnessSource } from "../../../apps/server/src/harness/local-harness-workspace-service.js";

const [destination] = process.argv.slice(2);
if (!destination) throw new Error("Pass a filename for the policy source package.");

const { agentSnapshot, harnessRelease, sourceFiles } = await compileLocalHarnessSource({
  workspaceId: "retail-order-review-example",
  sourceDir: fileURLToPath(new URL("./source/", import.meta.url)),
});
const files = new Map(sourceFiles.map(file => [file.path, file.bytes]));
const source = createHarnessPolicySourcePackage(createHarnessSourcePackage({ agentSnapshot, harnessRelease, files }));
await writeFile(destination, JSON.stringify(source) + "\n", { flag: "wx" });
console.log(JSON.stringify({
  harnessRelease: { id: harnessRelease.id, contentHash: harnessRelease.contentHash },
  sourcePackageHash: source.contentHash,
  files: source.files.map(file => file.path),
}, null, 2));
