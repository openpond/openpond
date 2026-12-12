import { ANTIGRAVITY_PROVIDER_ID } from "@openpond/contracts";
import { useId } from "react";
import { Shield } from "../icons";

const fillByProvider: Record<string, Record<string, number>> = {
  codex: { "auto-review": 50, "full-access": 100 },
  "claude-code": { manual: 33, bypassPermissions: 100 },
  [ANTIGRAVITY_PROVIDER_ID]: { "full-access": 100 },
};

export function PermissionShield({ provider, mode }: { provider: string; mode: string }) {
  const gradientId = useId();
  const percent = fillByProvider[provider]?.[mode] ?? 0;
  if (percent === 0 || percent === 100) {
    return <Shield aria-hidden size={14} fill={percent === 100 ? "currentColor" : "none"} />;
  }

  const boundary = `${100 - percent}%`;
  return <Shield aria-hidden size={14} fill={`url(#${gradientId})`}>
    <defs>
      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
        <stop offset={boundary} stopColor="currentColor" stopOpacity={0} />
        <stop offset={boundary} stopColor="currentColor" />
      </linearGradient>
    </defs>
  </Shield>;
}
