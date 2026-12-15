import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";
import { executableSearchPath } from "@openpond/runtime/executable-search-path";
import { readClaudeLatestVersion } from "./claude-installation-status.js";

const run = promisify(execFile);
const versionPattern = /\d+\.\d+\.\d+/;
const CODEX_PACKAGE_URL = "https://registry.npmjs.org/@openai/codex/latest";

export type UpdatableAgent = "claude-code" | "codex";
export type NativeUpdateCheck = {
  installed: string | null;
  latest: string | null;
  updateAvailable: boolean;
  /** How OpenPond can update this installation, or null when the user has to do it themselves. */
  method: "self" | "npm" | "brew" | null;
};
export type NativeUpdateResult = NativeUpdateCheck & { updated: boolean; before: string | null };

const updating = new Map<UpdatableAgent, Promise<NativeUpdateResult>>();

function numeric(version: string): number[] { return (versionPattern.exec(version)?.[0] ?? "0.0.0").split(".").map(Number); }
export function isNewerVersion(latest: string, installed: string): boolean {
  const [a, b] = [numeric(latest), numeric(installed)];
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return (a[index] ?? 0) > (b[index] ?? 0);
  return false;
}

async function installedVersion(binary: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string | null> {
  const { stdout } = await run(binary, ["--version"], { env, signal, timeout: 10_000, maxBuffer: 8 * 1024 });
  return versionPattern.exec(stdout)?.[0] ?? null;
}

async function latestCodexVersion(signal?: AbortSignal): Promise<string | null> {
  const response = await fetch(CODEX_PACKAGE_URL, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6_000)]) : AbortSignal.timeout(6_000), redirect: "error", credentials: "omit" });
  if (!response.ok) throw new Error("Could not check Codex releases.");
  const body = await response.json() as { version?: unknown };
  return typeof body.version === "string" && versionPattern.test(body.version) ? body.version : null;
}

async function codexMethod(binary: string): Promise<NativeUpdateCheck["method"]> {
  const resolved = await realpath(binary).catch(() => binary);
  if (/[\\/]node_modules[\\/]@openai[\\/]codex[\\/]/.test(resolved)) return "npm";
  if (/[\\/](?:Cellar|linuxbrew|homebrew)[\\/]/i.test(resolved)) return "brew";
  return null;
}

function updateEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv { return { ...base, PATH: executableSearchPath(base) }; }

export async function checkNativeUpdate(provider: UpdatableAgent, input: { binary: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal }): Promise<NativeUpdateCheck> {
  const env = updateEnv(input.env ?? process.env);
  const installed = await installedVersion(input.binary, env, input.signal).catch(() => null);
  if (provider === "claude-code") {
    const latest = await readClaudeLatestVersion().catch(() => null);
    return { installed, latest, updateAvailable: Boolean(installed && latest && isNewerVersion(latest, installed)), method: "self" };
  }
  const [latest, method] = await Promise.all([latestCodexVersion(input.signal).catch(() => null), codexMethod(input.binary)]);
  return { installed, latest, updateAvailable: Boolean(installed && latest && isNewerVersion(latest, installed)), method };
}

/** Installs the newest release with the tool that installed the agent. Never runs when no update is available. */
export function updateNativeAgent(provider: UpdatableAgent, input: { binary: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal; onlyIfAvailable?: boolean }): Promise<NativeUpdateResult> {
  const active = updating.get(provider);
  if (active) return active;
  const operation = (async () => {
    const env = updateEnv(input.env ?? process.env);
    const check = await checkNativeUpdate(provider, { ...input, env });
    const before = check.installed;
    if (input.onlyIfAvailable && !check.updateAvailable) return { ...check, updated: false, before };
    if (!check.method) throw new Error("OpenPond can update Codex when it was installed with npm or Homebrew. Update it the way you installed it.");
    const options = { env, signal: input.signal, timeout: 300_000, maxBuffer: 512 * 1024 };
    if (check.method === "self") await run(input.binary, ["update"], options);
    else if (check.method === "npm") await run("npm", ["install", "-g", "@openai/codex@latest"], options);
    else await run("brew", ["upgrade", "codex"], options);
    const after = await installedVersion(input.binary, env, input.signal).catch(() => null);
    return { ...check, installed: after, updateAvailable: Boolean(after && check.latest && isNewerVersion(check.latest, after)), updated: after !== before, before };
  })().finally(() => updating.delete(provider));
  updating.set(provider, operation);
  return operation;
}
