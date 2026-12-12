import { ANTIGRAVITY_PROVIDER_ID, isRegisteredAcpProvider, type Session } from "@openpond/contracts";
import { Bot, MessageSquare, Terminal } from "../icons";
import { OPENPOND_ICON_URL } from "../../lib/public-assets";

const SOURCES: Record<string, string> = {
  codex: "Codex", "claude-code": "Claude Code", opencode: "OpenCode", "grok-build": "Grok Build",
};

/** Source identity stays visible independently of execution status and expansion. */
export function ConversationSourceIcon({ session, showTooltip = true }: { session: Pick<Session, "provider"> & {metadata?: Session["metadata"]}; showTooltip?: boolean }) {
  const source = SOURCES[session.provider];
  const gemini = session.provider === ANTIGRAVITY_PROVIDER_ID;
  const label = gemini ? "Gemini" : source ?? (isRegisteredAcpProvider(session.provider) ? (typeof session.metadata?.acpAgentName === "string" ? session.metadata.acpAgentName : "ACP agent") : session.provider === "openpond" ? "OpenPond Chat" : session.provider);
  return <span className="conversation-source-icon" role="img" aria-label={label} title={showTooltip ? label : undefined}>
    {gemini ? <img src="/model-brands/gemini.svg" alt="" />
      : source ? <img src={`/agent-sources/${session.provider}.svg`} alt="" />
      : session.provider === "openpond" ? <img src={OPENPOND_ICON_URL} alt="" />
      : isRegisteredAcpProvider(session.provider) ? <Bot size={15} aria-hidden="true" />
      : session.metadata?.nativeSource ? <Terminal size={15} aria-hidden="true" />
      : session.provider === "openai" ? <Bot size={15} aria-hidden="true" />
      : <MessageSquare size={15} aria-hidden="true" />}
  </span>;
}
