import { createHash } from "node:crypto";
import { access, mkdir, open, readdir, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { AcpInitializeResult } from "@openpond/agent-runtime/acp/types";
import type { ProviderConfig } from "@openpond/contracts";
import { withFileLock } from "@openpond/persistence";
import { z } from "zod";

export const ANTIGRAVITY_INTEGRATION = "google-antigravity-cli";
export const isAntigravityConfig = (config?: Partial<ProviderConfig>) =>
  config?.acp?.registryId === ANTIGRAVITY_INTEGRATION;

export function antigravityVersionSupported(version: string | undefined, minimumPatch = 12): boolean {
  const parts = /^(?:v|agy_acp_server_)?(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!parts) return false;
  const [major = 0, minor = 0, patch = 0] = parts.slice(1).map(Number);
  return major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= minimumPatch)));
}

function validateAgentInfo(info: AcpInitializeResult["agentInfo"]) {
  if (!antigravityVersionSupported(info?.version))
    throw new Error("Antigravity 1.5.12 or newer is required. Update Antigravity in Providers.");
}

// A subscription connection must never inherit another provider's API billing or keyring context.
const removedKeys = new Set([
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_CLOUD_QUOTA_PROJECT",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GCLOUD_PROJECT",
  "CLOUDSDK_CORE_PROJECT",
  "AGY_ADC_AUTH",
  "AGY_LLM_GATEWAY_URL",
  "AGY_LLM_GATEWAY_API_KEY",
  "AGY_ACP_CCPA_PROJECT",
  "AGY_ACP_ENABLE_OAUTH",
  "GEMINI_HOME",
  "AGY_ACP_FORCE_FILE_STORAGE",
  "AGY_CLI_FORCE_FILE_TOKEN_STORAGE",
  "AGY_CLI_DISABLE_AUTO_UPDATE",
  "BROWSER",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "ELECTRON_RUN_AS_NODE",
  "CHROME_CRASHPAD_PIPE_NAME",
  "SSH_CONNECTION",
]);

export const antigravityDataDirectory = (profile: string) => join(profile, "antigravity-acp");
const loginFiles = ["antigravity-oauth-token", "acp_token.json"];
export const withAntigravityLoginLock = <T>(profile: string, operation: () => Promise<T>) =>
  withFileLock(join(profile, "login"), operation, 15_000);

export async function hasAntigravityLogin(profile: string): Promise<boolean> {
  const directory = antigravityDataDirectory(profile);
  return (await Promise.all(loginFiles.map((file) =>
    access(join(directory, file)).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    }),
  ))).some(Boolean);
}

const accountEmailSchema = z.email().max(254);

export async function readAntigravityAccountEmail(profile: string): Promise<string | undefined> {
  // The native runtime logs the verified identity when it applies the Google login.
  // Only display the email from that event, without reading the OAuth token store.
  const logDirectory = join(antigravityDataDirectory(profile), "log");
  const entries = await readdir(logDirectory, { withFileTypes: true }).catch(() => []);
  const logs = entries.flatMap(entry => {
    const name = /^acp-(?:login|server)-(\d{8}_\d{6})-\d+\.log$/.exec(entry.name);
    return name && entry.isFile() ? [{ path: join(logDirectory, entry.name), time: name[1]! }] : [];
  }).sort((left, right) => right.time.localeCompare(left.time));
  const buffer = Buffer.alloc(64 * 1024);
  for (const { path } of logs.slice(0, 8)) {
    const file = await open(path, "r").catch(() => null);
    if (!file) continue;
    try {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      const email = /\bapplyAuthResult: email=([^,\s]+),/.exec(buffer.toString("utf8", 0, bytesRead))?.[1];
      const parsed = accountEmailSchema.safeParse(email);
      if (parsed.success) return parsed.data;
    } finally {
      await file.close();
    }
  }
}

export async function removeAntigravityLogin(profile: string): Promise<void> {
  await withAntigravityLoginLock(profile, async () => {
    await Promise.all(loginFiles.map((file) =>
      rm(join(antigravityDataDirectory(profile), file), { force: true }),
    ));
  });
}

export async function prepareAntigravityProfile(profile: string): Promise<void> {
  if (!isAbsolute(profile)) throw new Error("Antigravity requires an absolute profile directory.");
  await mkdir(antigravityDataDirectory(profile), { recursive: true, mode: 0o700 });
  await mkdir(join(profile, "tmp"), { recursive: true, mode: 0o700 });
  await writeFile(
    join(antigravityDataDirectory(profile), "settings.json"),
    `${JSON.stringify({ auth: { type: "oauth-personal" } })}\n`,
    { mode: 0o600 },
  );
}

export function antigravityLaunch(provider: string, config: Partial<ProviderConfig>, options?: { forChat?: boolean }) {
  const profile = config.sourceHome;
  const command = config.binaryPath || config.acp?.command;
  if (!profile || !isAbsolute(profile) || !command || !isAbsolute(command))
    throw new Error("Install Antigravity in Providers before connecting.");
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env))
    if (!removedKeys.has(key.toUpperCase())) env[key] = value;
  Object.assign(env, {
    GEMINI_HOME: profile,
    AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    AGY_ACP_FORCE_FILE_STORAGE: "1",
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
    // The native CLI's SSH flow stores the Google login in this profile instead of a shared OS keyring.
    SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0",
    PYTHONUNBUFFERED: "1",
    ...(process.platform === "win32"
      ? { TEMP: join(profile, "tmp"), TMP: join(profile, "tmp") }
      : { TMPDIR: join(profile, "tmp") }),
  });
  // Runtime upgrades preserve identity; changing the account creates a different profile.
  const instanceId = createHash("sha256")
    .update(JSON.stringify([provider, ANTIGRAVITY_INTEGRATION, profile, config.binaryPath ?? null]))
    .digest("hex");
  return {
    command,
    args: ["acp", "--gemini-dir", profile, "--app-data-dir", "antigravity-acp",
      ...(options?.forChat && config.nativeMode === "full-access" ? ["--dangerously-skip-permissions"] : [])],
    env,
    sourceHome: profile,
    instanceId,
    validateAgentInfo,
    requestTimeoutMs: 120_000,
    resumeMethod: "session/resume" as const,
    authRequiredPrefix: "Open the following link to authenticate the ACP server: ",
  };
}
