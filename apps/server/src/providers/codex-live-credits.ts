import { open } from "node:fs/promises";
import { loadCodexHistoryFileIndex } from "../codex-history-file-index.js";
import { readCodexJsonlTail } from "../codex-history-jsonl.js";
import { parseJson } from "../codex-history-utils.js";
import { record } from "./plan-usage-normalization.js";

type RolloutAccount = { accountId: string; userId: string };
type CreditEvent = { balance: string | null; time: number };
const HEAD_BYTES = 512 * 1024;
const TAIL_BYTES = 2 * 1024 * 1024;
const MAX_RECENT_ROLLOUTS = 12;

export function codexRolloutAccount(authJson: string): RolloutAccount | null {
  // Codex records the workspace and user in account-scoped rollout headers.
  // Read the user claim locally. Credentials are never used to fetch usage.
  const tokens = record(record(parseJson(authJson)).tokens);
  if (typeof tokens.account_id !== "string" || !tokens.account_id || typeof tokens.access_token !== "string") return null;
  const parts = tokens.access_token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  const claims = record(parseJson(Buffer.from(parts[1], "base64url").toString("utf8")));
  const auth = record(claims["https://api.openai.com/auth"]);
  const userId = auth.chatgpt_user_id ?? auth.user_id;
  if (typeof userId !== "string" || !userId) return null;
  return { accountId: tokens.account_id, userId };
}

export async function readCodexLiveCreditBalance(
  home: string,
  account: RolloutAccount,
  planType: unknown,
): Promise<{ balance: string; lastReportedAt: string } | undefined> {
  const files = (await loadCodexHistoryFileIndex(home))
    .filter(file => !file.archived)
    .sort((left, right) => right.stats.mtimeMs - left.stats.mtimeMs)
    .slice(0, MAX_RECENT_ROLLOUTS);
  const now = Date.now();
  let latest: CreditEvent | undefined;
  for (const { filePath } of files) {
    const event = await readCreditEvent(filePath, account, planType, now).catch(() => undefined);
    if (event && (!latest || event.time > latest.time)) latest = event;
  }
  if (latest?.balance != null) return { balance: latest.balance, lastReportedAt: new Date(latest.time).toISOString() };
}

async function readCreditEvent(filePath: string, account: RolloutAccount, planType: unknown, now: number): Promise<CreditEvent | undefined> {
  const file = await open(filePath, "r");
  try {
    const head = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    const firstNewline = head.subarray(0, bytesRead).indexOf(10);
    if (firstNewline < 0) return;
    const header = parseJson(head.subarray(0, firstNewline).toString("utf8"));
    const metadata = record(header?.payload);
    if (header?.type !== "session_meta" || metadata.account_scoped !== true ||
        metadata.model_provider !== "openai" || metadata.creator_account_id !== account.accountId ||
        metadata.creator_user_id !== account.userId) return;

    let latest: CreditEvent | undefined;
    for (const line of (await readCodexJsonlTail(file, TAIL_BYTES)).split("\n")) {
      if (!line.includes('"token_count"') || !line.includes('"credits"')) continue;
      const event = parseJson(line);
      const payload = record(event?.payload);
      if (event?.type !== "event_msg" || payload.type !== "token_count" || !event.timestamp) continue;
      const time = Date.parse(event.timestamp);
      if (!Number.isFinite(time) || time > now || (latest && time < latest.time)) continue;
      const limits = record(payload.rate_limits);
      if (limits.limit_id !== "codex" || (planType && limits.plan_type && planType !== limits.plan_type)) continue;
      const credits = record(limits.credits);
      if (credits.has_credits === false || credits.unlimited === true) {
        // A newer depletion or unlimited status supersedes an older number.
        latest = { balance: null, time };
      } else if (credits.has_credits === true && credits.unlimited === false && typeof credits.balance === "string") {
        const balance = credits.balance.trim();
        if (balance && Number.isFinite(Number(balance))) latest = { balance, time };
      }
    }
    return latest;
  } finally {
    await file.close();
  }
}
