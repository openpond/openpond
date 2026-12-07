import { lstat, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createOpenPondSandboxClient, openPondOrganizationWorkspaceKind } from "@openpond/cloud";
import { resolveHostedProjectBinding, resolveOpenPondHome } from "@openpond/persistence";
import { OpenPondTrainingProjectClient } from "openpond-sdk/training-projects";

// An input file can live outside the invoking project (for example a generated
// request). Never silently choose between two different trusted destinations.
export async function hostedProjectDestination(input: {
  baseUrl: string;
  teamId: string;
  file?: string;
  directory?: string;
  explicit?: string | null;
}) {
  const directories = new Set([process.cwd()]);
  if (input.file) {
    const source = resolve(input.file);
    const canonical = await realpath(source);
    if ((await lstat(source)).isSymbolicLink() ||
      (canonical !== source && await realpath(dirname(source)) !== dirname(canonical)))
      throw new Error("Use the original input file path so its project destination can be verified.");
    directories.add(dirname(canonical));
  }
  if (input.directory) {
    const directory = resolve(input.directory);
    if ((await lstat(directory)).isSymbolicLink())
      throw new Error("Use the original source directory so its project destination can be verified.");
    directories.add(directory);
  }
  const ids = new Set<string>();
  if (input.explicit) ids.add(input.explicit);
  for (const directory of directories) {
    const binding = await resolveHostedProjectBinding(resolveOpenPondHome(), directory);
    if (!binding) continue;
    if (binding.apiOrigin !== new URL(input.baseUrl).origin || binding.teamId !== input.teamId)
      throw new Error("The folder belongs to a different API origin or workspace. Check your account and project settings.");
    ids.add(binding.projectId);
  }
  if (ids.size > 1) throw new Error("The requested project and local project settings disagree. Choose one destination before submitting.");
  return [...ids][0];
}

export async function defaultHostedBenchmarkProject(access: { baseUrl: string; teamId: string; apiKey: string; fetch: typeof fetch }) {
  const organizations = await createOpenPondSandboxClient(access).listOrganizations();
  const organization = organizations.find(item => item.teamId === access.teamId && item.status === "active");
  if (!organization) throw new Error("Choose an accessible workspace before saving the Benchmark.");
  const defaults = await new OpenPondTrainingProjectClient(access).default();
  return (openPondOrganizationWorkspaceKind(organization) === "shared" ? defaults.sharedProject : defaults.personalProject).id;
}
