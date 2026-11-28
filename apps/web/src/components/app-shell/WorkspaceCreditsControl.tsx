import { useQuery } from "@tanstack/react-query";
import { WorkspaceCreditsSchema } from "@openpond/contracts";
import { Plus } from "../icons";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useAppToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export type WorkspaceCreditsScope = { teamId: string; actorId: string; apiOrigin: string; baseUrl: string };

export function WorkspaceCreditsControl({ connection, scope }: { connection: ClientConnection; scope: WorkspaceCreditsScope }) {
  const toast = useAppToast();
  const { teamId, actorId, apiOrigin, baseUrl } = scope;
  const balance = useQuery({
    queryKey: ["workspace-credits", connectionQueryScope(connection), apiOrigin, baseUrl, actorId, teamId],
    queryFn: async ({ signal }) => {
      const parameters = new URLSearchParams({ teamId, actorId, apiOrigin });
      const raw = await apiFetch<unknown>(connection, `/v1/openpond/workspace-credits?${parameters}`, { signal });
      if (raw === null) return null;
      const credits = WorkspaceCreditsSchema.parse(raw);
      if (credits.actorId !== actorId || credits.teamId !== teamId) throw new Error("The workspace changed while loading credits.");
      return credits.balanceUsd;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
  if (balance.data === null || balance.isError) return null;

  const href = new URL("/billing", baseUrl);
  href.searchParams.set("workspace", teamId);
  href.searchParams.set("addCredits", "1");
  const label = balance.data === undefined ? null : currency.format(Number(balance.data));
  return <div className="workspace-credits-control" aria-busy={balance.isPending}>
    <span className="workspace-credits-amount" aria-label={label ? `Workspace credit balance ${label}` : "Loading workspace credits"}>
      {label ?? "…"}
    </span>
    {label ? <a href={href.href} target="_blank" rel="noopener noreferrer" aria-label="Add credits" title="Add credits"
      onClick={(event) => {
        const browser = window.openpond?.browser;
        if (!browser?.openExternal) return;
        event.preventDefault();
        void browser.openExternal({ conversationId: "workspace-credits", url: href.href })
          .then(result => { if (!result.ok) toast?.("Could not open Add credits.", "error"); })
          .catch(() => toast?.("Could not open Add credits.", "error"));
      }}><Plus size={15} aria-hidden="true" /></a> : null}
  </div>;
}
