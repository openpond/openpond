import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { WorkspaceCreditsSchema, type WorkspaceCredits } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { CirclePlus, CreditCard } from "../icons";

export const creditCurrency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export type WorkspaceCreditsScope = { teamId: string; actorId: string; apiOrigin: string; baseUrl: string };

const CreditsContext = createContext<{ credits: WorkspaceCredits; baseUrl: string } | null>(null);

export function WorkspaceCreditsProvider({ connection, scope, children }: {
  connection: ClientConnection | null;
  scope?: WorkspaceCreditsScope | null;
  children: ReactNode;
}) {
  const { teamId, actorId, apiOrigin, baseUrl } = scope ?? {};
  const balance = useQuery({
    queryKey: ["workspace-credits", connectionQueryScope(connection), apiOrigin, baseUrl, actorId, teamId],
    enabled: Boolean(connection && scope),
    queryFn: async ({ signal }) => {
      if (!connection || !teamId || !actorId || !apiOrigin) return null;
      const parameters = new URLSearchParams({ teamId, actorId, apiOrigin });
      const raw = await apiFetch<unknown>(connection, `/v1/openpond/workspace-credits?${parameters}`, { signal });
      if (raw === null) return null;
      const credits = WorkspaceCreditsSchema.parse(raw);
      if (credits.actorId !== actorId || credits.teamId !== teamId) throw new Error("The workspace changed while loading credits.");
      return credits;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  useErrorToast(balance.error, { prefix: "Workspace credits" });
  const value = baseUrl && balance.data?.balanceUsd != null && !balance.isError
    ? { credits: balance.data, baseUrl } : null;
  return <CreditsContext.Provider value={value}>{children}</CreditsContext.Provider>;
}

export function useWorkspaceCredits() {
  return useContext(CreditsContext)?.credits;
}

export function WorkspaceCreditsControl({ onClose }: { onClose(): void }) {
  const workspace = useContext(CreditsContext);
  const toast = useAppToast();
  if (!workspace) return null;

  const { credits, baseUrl } = workspace;
  const href = new URL("/billing", baseUrl);
  href.searchParams.set("workspace", credits.teamId);
  href.searchParams.set("addCredits", "1");
  const label = creditCurrency.format(Number(credits.balanceUsd));
  return <div className="user-auth-credits">
    <CreditCard size={15} aria-hidden="true" />
    <span>Credits</span>
    <span className="user-auth-credit-balance" title={label}>{label}</span>
    {credits.canPurchase !== false && <a className="user-auth-add-credits" role="menuitem"
      href={href.href} target="_blank" rel="noopener noreferrer" title="Add credits" aria-label="Add credits"
      onClick={(event) => {
        onClose();
        const browser = window.openpond?.browser;
        if (!browser?.openExternal) return;
        event.preventDefault();
        void browser.openExternal({ conversationId: "workspace-credits", url: href.href })
          .then(result => { if (!result.ok) toast?.("Could not open Add credits.", "error"); })
          .catch(() => toast?.("Could not open Add credits.", "error"));
      }}><CirclePlus size={16} aria-hidden="true" /></a>}
  </div>;
}
