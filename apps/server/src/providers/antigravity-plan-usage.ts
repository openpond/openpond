import { execFile } from "node:child_process";
import { mkdir, realpath, symlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ProviderConfig, ProviderPlanUsage } from "@openpond/contracts";
import { ANTIGRAVITY_PROVIDER_ID } from "@openpond/contracts";
import {
  antigravityDataDirectory,
  antigravityLaunch,
  antigravityVersionSupported,
  hasAntigravityLogin,
  isAntigravityConfig,
  withAntigravityLoginLock,
} from "../runtime/native-agents/antigravity-profile.js";
import { antigravityUsageWindows } from "./plan-usage-normalization.js";

const exec = promisify(execFile);
type Usage = Pick<ProviderPlanUsage, "status" | "windows" | "message">;

export async function prepareAntigravityUsage(config?: Partial<ProviderConfig>) {
  if (!config?.sourceHome || !isAntigravityConfig(config)) {
    return { key: "missing", read: async (): Promise<Usage> => ({
      status: "unsupported", windows: [], message: "Install Antigravity in Providers to see Google usage.",
    }) };
  }
  const launch = antigravityLaunch(ANTIGRAVITY_PROVIDER_ID, config);
  const version = config.acp?.version ?? undefined;
  const hasLogin = await hasAntigravityLogin(launch.sourceHome);
  return {
    key: `${launch.instanceId}:${version}:${hasLogin}`,
    read: async (): Promise<Usage> => {
      if (!hasLogin) return { status: "signed_out", windows: [], message: "Sign in with Google to see Antigravity usage." };
      if (!antigravityVersionSupported(version, 22)) return {
        status: "unsupported", windows: [], message: "Update Antigravity to 1.5.22 or newer to see account usage.",
      };
      return withAntigravityLoginLock(launch.sourceHome, async () => {
        // Sign-out can remove the login while this request waits for the profile.
        if (!await hasAntigravityLogin(launch.sourceHome)) return {
          status: "signed_out", windows: [], message: "Sign in with Google to see Antigravity usage.",
        };
        return readAntigravityUsage(launch);
      });
    },
  };
}

async function readAntigravityUsage(launch: ReturnType<typeof antigravityLaunch>): Promise<Usage> {
  // The CLI command resolves its default .gemini directory under the process home.
  // Link that directory's CLI data to the same private store ACP uses so token
  // refreshes stay with the signed-in profile and never touch the user's shell login.
  const geminiDirectory = join(launch.sourceHome, ".gemini");
  const cliDirectory = join(geminiDirectory, "antigravity-cli");
  const acpDirectory = antigravityDataDirectory(launch.sourceHome);
  await mkdir(geminiDirectory, { recursive: true, mode: 0o700 });
  await symlink(acpDirectory, cliDirectory, process.platform === "win32" ? "junction" : "dir")
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  if (await realpath(cliDirectory) !== await realpath(acpDirectory))
    throw new Error("Antigravity usage profile does not match its ACP profile.");

  let stdout: string;
  try {
    ({ stdout } = await exec(launch.command, ["usage", "--json"], {
      cwd: launch.sourceHome,
      env: { ...launch.env, HOME: launch.sourceHome, USERPROFILE: launch.sourceHome },
      timeout: 12_000,
      killSignal: "SIGKILL",
      maxBuffer: 256 * 1024,
      windowsHide: true,
    }));
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr;
    if (stderr && /please sign in/i.test(stderr)) return {
      status: "signed_out", windows: [], message: "Reconnect your Google account in Providers to see Antigravity usage.",
    };
    throw error;
  }
  const windows = antigravityUsageWindows(JSON.parse(stdout));
  return windows.length ? { status: "ready", windows, message: null } : {
    status: "unavailable", windows: [], message: "Antigravity did not return account quota information.",
  };
}
