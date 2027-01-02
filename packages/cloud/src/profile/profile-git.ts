import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type {
  OpenPondProfileGitFileChange,
  OpenPondProfileGitState,
} from "./local-profile-types.js";

const PROFILE_REPO_GITIGNORE = [
  "**/node_modules/",
  "**/.bun/",
  "**/.env",
  "**/.env.*",
  "**/.openpond/traces/",
  "**/.openpond/vendor/",
  "**/.openpond/eval-results.json",
  "**/.openpond/artifact-index.json",
  "**/.openpond/source-upload-cache.json",
  "",
].join("\n");

export async function ensureProfileGitRepo(repoPath: string): Promise<void> {
  const existing = existsSync(path.join(repoPath, ".git"));
  const gitignorePath = path.join(repoPath, ".gitignore");
  if (!existsSync(gitignorePath)) {
    await writeFile(gitignorePath, PROFILE_REPO_GITIGNORE, "utf8");
  } else {
    await ensureProfileGitignoreRules(gitignorePath);
  }

  if (!existing) {
    // Local actions can use the bundled runner without source control.
    // Leave history absent so revision-dependent operations stay unavailable.
    const init = await runGitCommand(repoPath, ["init", "-b", "main"]).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" && error.path === "git" && existsSync(repoPath)) return null;
      throw error;
    });
    if (!init) return;
    if (init.code !== 0) {
      throw new Error(gitFailureMessage("git init", init));
    }
  }

  if (existing && await hasGitHead(repoPath)) return;
  // Check for an unborn branch and changes together, including when another
  // process initialized the repository just before git init.
  const status = await runGitCommand(repoPath, ["status", "--porcelain=v2", "--branch", "-z", "-unormal"]);
  if (status.code !== 0) throw new Error(gitFailureMessage("git status", status));
  const { head, files } = parseProfileStatus(status.stdout);
  if (head || !files.length || !status.stdout.split("\0").includes("# branch.oid (initial)")) return;

  const add = await runGitCommand(repoPath, ["add", "-A"]);
  if (add.code !== 0) {
    throw new Error(gitFailureMessage("git add", add));
  }
  const commit = await runGitCommand(repoPath, ["commit", "-m", "Initialize OpenPond profile"], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || "OpenPond",
      GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || "openpond@example.invalid",
      GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || "OpenPond",
      GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || "openpond@example.invalid",
    },
  });
  if (commit.code !== 0 && !/nothing to commit/i.test(commit.stdout + commit.stderr)) {
    throw new Error(gitFailureMessage("git commit", commit));
  }
}

async function ensureProfileGitignoreRules(gitignorePath: string): Promise<void> {
  const current = await readFile(gitignorePath, "utf8").catch(() => "");
  const missing = PROFILE_REPO_GITIGNORE.split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !current.split(/\r?\n/).some((existing) => existing.trim() === line));
  if (missing.length === 0) return;
  const suffix = current.endsWith("\n") || current.length === 0 ? "" : "\n";
  await writeFile(gitignorePath, `${current}${suffix}${missing.join("\n")}\n`, "utf8");
}

export async function loadProfileGitState(repoPath: string): Promise<OpenPondProfileGitState> {
  if (!existsSync(path.join(repoPath, ".git"))) {
    return {
      isRepo: false,
      branch: null,
      head: null,
      shortHead: null,
      dirty: false,
      upstream: null,
      ahead: null,
      behind: null,
      remoteUrl: null,
      files: [],
      error: null,
    };
  }

  // Porcelain v2 reports HEAD, tracking counts and file changes in one
  // consistent read. NUL delimiters preserve whitespace and rename paths.
  const [status, remoteUrl] = await Promise.all([
    runGitCommand(repoPath, ["status", "--porcelain=v2", "--branch", "--ahead-behind", "-uall", "-z"]),
    gitText(repoPath, ["remote", "get-url", "origin"]),
  ]);
  const state = parseProfileStatus(status.stdout);
  return {
    ...state,
    remoteUrl,
    isRepo: status.code === 0,
    shortHead: state.head?.slice(0, 12) ?? null,
    dirty: state.files.length > 0,
    error: status.code === 0 ? null : gitFailureMessage("git status", status),
  };
}

export async function commitProfileChanges(repoPath: string, message: string): Promise<{
  committed: boolean;
  stdout: string;
  stderr: string;
  state: OpenPondProfileGitState;
}> {
  const before = await loadProfileGitState(repoPath);
  if (!before.isRepo) {
    throw new Error(before.error ?? "Active OpenPond profile source is not a Git repo.");
  }
  if (!before.dirty) {
    return {
      committed: false,
      stdout: "",
      stderr: "",
      state: before,
    };
  }

  const add = await runGitCommand(repoPath, ["add", "-A"]);
  if (add.code !== 0) {
    throw new Error(gitFailureMessage("git add", add));
  }
  const commit = await runGitCommand(repoPath, ["commit", "-m", message]);
  if (commit.code !== 0) {
    throw new Error(gitFailureMessage("git commit", commit));
  }

  return {
    committed: true,
    stdout: commit.stdout,
    stderr: commit.stderr,
    state: await loadProfileGitState(repoPath),
  };
}

export async function profileGitHead(repoPath: string): Promise<string | null> {
  return gitText(repoPath, ["rev-parse", "HEAD"]);
}

export type ProfileBenchmarkGitReceipt = {
  ref: string;
  commit: string;
  baseCommit: string;
  paths: string[];
};

/**
 * Preserves a benchmark result without changing the checked-out branch, index,
 * or worktree. The caller supplies the complete bounded files to add on top of
 * the admitted Profile commit; large run artifacts remain in managed storage.
 */
export async function commitProfileBenchmarkRef(input: {
  repoPath: string;
  runId: string;
  baseCommit?: string | null;
  files: Array<{ path: string; contents: string | Uint8Array }>;
  message?: string;
}): Promise<ProfileBenchmarkGitReceipt> {
  const state = await loadProfileGitState(input.repoPath);
  if (!state.isRepo) {
    throw new Error(state.error ?? "Active OpenPond profile source is not a Git repo.");
  }
  const baseCommit = input.baseCommit ?? state.head;
  if (!baseCommit) throw new Error("A Profile benchmark requires an admitted Git commit.");
  const runSegment = safeGitSegment(input.runId);
  const ref = `refs/openpond/benchmarks/${runSegment}`;
  const existing = await gitText(input.repoPath, ["rev-parse", "--verify", ref]);
  if (existing) {
    return {
      ref,
      commit: existing,
      baseCommit,
      paths: input.files.map((file) => safeGitPath(file.path)).sort(),
    };
  }
  const files = input.files
    .map((file) => ({ ...file, path: safeGitPath(file.path) }))
    .sort((left, right) => left.path.localeCompare(right.path));
  if (!files.length) throw new Error("A Profile benchmark commit requires at least one file.");
  if (new Set(files.map((file) => file.path)).size !== files.length) {
    throw new Error("A Profile benchmark commit cannot contain duplicate paths.");
  }

  const indexPath = path.join(
    input.repoPath,
    ".git",
    `openpond-benchmark-index-${randomUUID()}`,
  );
  const env = {
    ...process.env,
    GIT_INDEX_FILE: indexPath,
    GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || "OpenPond",
    GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || "openpond@example.invalid",
    GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || "OpenPond",
    GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || "openpond@example.invalid",
  };
  try {
    await requireGitSuccess(
      input.repoPath,
      ["read-tree", baseCommit],
      "git read-tree",
      { env },
    );
    for (const file of files) {
      const blob = await requireGitSuccess(
        input.repoPath,
        ["hash-object", "-w", "--stdin"],
        `git hash-object ${file.path}`,
        { env, input: file.contents },
      );
      await requireGitSuccess(
        input.repoPath,
        ["update-index", "--add", "--cacheinfo", `100644,${blob.stdout.trim()},${file.path}`],
        `git update-index ${file.path}`,
        { env },
      );
    }
    const tree = await requireGitSuccess(
      input.repoPath,
      ["write-tree"],
      "git write-tree",
      { env },
    );
    const commit = await requireGitSuccess(
      input.repoPath,
      [
        "commit-tree",
        tree.stdout.trim(),
        "-p",
        baseCommit,
        "-m",
        input.message ?? `Preserve OpenPond benchmark ${input.runId}`,
      ],
      "git commit-tree",
      { env },
    );
    await requireGitSuccess(
      input.repoPath,
      ["update-ref", ref, commit.stdout.trim()],
      "git update-ref",
      { env },
    );
    return {
      ref,
      commit: commit.stdout.trim(),
      baseCommit,
      paths: files.map((file) => file.path),
    };
  } finally {
    await rm(indexPath, { force: true }).catch(() => undefined);
  }
}

function safeGitSegment(value: string): string {
  const segment = value.trim().replace(/[^A-Za-z0-9._-]+/g, "-");
  if (!segment || segment === "." || segment === "..") {
    throw new Error("Benchmark run id cannot form a safe Git ref.");
  }
  return segment;
}

function safeGitPath(value: string): string {
  const normalized = value.trim().replaceAll("\\", "/");
  if (
    !normalized
    || normalized.startsWith("/")
    || normalized.split("/").some((segment) => !segment || segment === "." || segment === "..")
    || normalized.includes("\0")
  ) {
    throw new Error(`Unsafe benchmark Git path: ${value}`);
  }
  return normalized;
}

async function hasGitHead(repoPath: string): Promise<boolean> {
  const result = await runGitCommand(repoPath, ["rev-parse", "--verify", "HEAD"]);
  return result.code === 0;
}

async function gitText(repoPath: string, args: string[]): Promise<string | null> {
  const result = await runGitCommand(repoPath, args);
  if (result.code !== 0) return null;
  const text = result.stdout.trim();
  return text || null;
}

function parseProfileStatus(output: string) {
  let branch: string | null = null;
  let head: string | null = null;
  let upstream: string | null = null;
  let ahead: number | null = null;
  let behind: number | null = null;
  const files: OpenPondProfileGitFileChange[] = [];
  const records = output.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    if (record.startsWith("# ")) {
      const [, key, value, other] = record.split(" ");
      if (key === "branch.oid" && value !== "(initial)") head = value ?? null;
      if (key === "branch.head" && value !== "(detached)") branch = value ?? null;
      if (key === "branch.upstream") upstream = value ?? null;
      if (key === "branch.ab" && value && other) {
        ahead = Number(value);
        behind = Number(other.slice(1));
      }
      continue;
    }
    if (record.startsWith("? ")) {
      files.push({ path: record.slice(2), originalPath: null, indexStatus: "?",
        worktreeStatus: "?", status: "??", category: "untracked" });
      continue;
    }
    // Ordinary, renamed/copied and unmerged entries have 8, 9 and 10
    // metadata fields respectively. The path itself may contain spaces.
    const kind = record[0];
    if (kind !== "1" && kind !== "2" && kind !== "u") continue;
    const fields = kind === "1" ? 8 : kind === "2" ? 9 : 10;
    let offset = 0;
    for (let j = 0; j < fields; j++) offset = record.indexOf(" ", offset) + 1;
    const indexStatus = record[2] === "." ? null : record[2]!;
    const worktreeStatus = record[3] === "." ? null : record[3]!;
    files.push({
      path: record.slice(offset),
      originalPath: kind === "2" ? records[++i] : null,
      indexStatus, worktreeStatus,
      status: (indexStatus ?? "") + (worktreeStatus ?? ""),
      category: gitChangeCategory(indexStatus, worktreeStatus),
    });
  }
  return { branch, head, upstream, ahead, behind, files };
}

function gitChangeCategory(
  indexStatus: string | null,
  worktreeStatus: string | null,
): OpenPondProfileGitFileChange["category"] {
  if (indexStatus === "?" && worktreeStatus === "?") return "untracked";
  if (indexStatus === "R" || worktreeStatus === "R") return "renamed";
  if (indexStatus === "A" || worktreeStatus === "A") return "added";
  if (indexStatus === "D" || worktreeStatus === "D") return "deleted";
  if (indexStatus === "M" || worktreeStatus === "M") return "modified";
  return "changed";
}

function gitFailureMessage(
  label: string,
  result: { code: number | null; stdout: string; stderr: string },
): string {
  const detail = result.stderr.trim() || result.stdout.trim();
  return detail || `${label} failed with exit code ${result.code ?? "unknown"}`;
}

export async function runGitCommand(
  repoPath: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; input?: string | Uint8Array } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn("git", args, {
      cwd: repoPath,
      env: options.env,
      stdio: "pipe",
    });
    let stdout = "";
    let stderr = "";
    proc.stdout?.setEncoding("utf8");
    proc.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
    });
    proc.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
    if (options.input !== undefined) proc.stdin?.end(options.input);
    else proc.stdin?.end();
  });
}

async function requireGitSuccess(
  repoPath: string,
  args: string[],
  label: string,
  options: { env?: NodeJS.ProcessEnv; input?: string | Uint8Array } = {},
) {
  const result = await runGitCommand(repoPath, args, options);
  if (result.code !== 0) throw new Error(gitFailureMessage(label, result));
  return result;
}
