import { readFile } from "node:fs/promises";
import { sampleProcessTree, type ProcessTreeSample } from "../../apps/desktop/src/desktop-process-sampler";

function processRole(args: string[], root: boolean, packaged: boolean) {
  if (root) return packaged ? "desktop" : "supervisor";
  const type = args.find(arg => arg.startsWith("--type="))?.slice(7);
  if (type === "renderer") return "renderer";
  if (type === "gpu-process") return "gpu";
  if (type) return "helpers";
  if (args.some(arg => arg.includes("/server/") || arg.startsWith("server/"))) return "server";
  if (args.some(arg => arg.endsWith("vite/bin/vite.js"))) return "vite";
  if (args.some(arg => arg.startsWith("--remote-debugging-port="))) return "desktop";
  return "other";
}

type Memory = { rssMiB: number; pssMiB: number; privateMiB: number };

function empty(): Memory {
  return { rssMiB: 0, pssMiB: 0, privateMiB: 0 };
}

// Read rollups for new high-water marks and after typing. Never include
// command lines, paths or PIDs in the report.
export async function startupMemory(pid: number, packaged: boolean, snapshot?: ProcessTreeSample) {
  if (process.platform !== "linux") return null;
  const tree = snapshot ?? await sampleProcessTree(pid);
  if (!tree) return null;
  const rows = await Promise.all(tree.processes.map(async row => {
    try {
      const [command, rollup] = await Promise.all([
        readFile("/proc/" + row.pid + "/cmdline", "utf8"),
        readFile("/proc/" + row.pid + "/smaps_rollup", "utf8"),
      ]);
      const kb = (name: string) => Number(new RegExp("^" + name + ":\\s+(\\d+)", "m").exec(rollup)?.[1]);
      const pss = kb("Pss");
      if (!Number.isFinite(pss)) return null;
      return { role: processRole(command.split(/[\0 ]+/), row.pid === pid, packaged),
        rss: kb("Rss"), pss, owned: kb("Private_Dirty") + kb("Private_Clean") };
    } catch {
      // A short-lived child may have exited since the process tree sample.
      return null;
    }
  }));
  const total = empty();
  const byRole: Record<string, Memory> = {};
  let missing = tree.processCount - rows.length;
  for (const row of rows) {
    if (!row) { missing++; continue; }
    for (const group of [total, byRole[row.role] ??= empty()]) {
      group.rssMiB += row.rss / 1024;
      group.pssMiB += row.pss / 1024;
      group.privateMiB += row.owned / 1024;
    }
  }
  for (const group of [total, ...Object.values(byRole)]) {
    group.rssMiB = Math.round(group.rssMiB);
    group.pssMiB = Math.round(group.pssMiB);
    group.privateMiB = Math.round(group.privateMiB);
  }
  return { total, byRole, missing };
}
