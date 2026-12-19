import { useState } from "react";
import type { RemoteMcpTool } from "@openpond/contracts";
import { remoteToolLimit, saveGrants, selectedGrants } from "../../lib/remote-mcp-selection";
import { workRuntimes } from "../../lib/connected-app-runtimes";
import { DropdownSelect } from "../DropdownSelect";
import { CreationDialog } from "../dialogs/CreationDialog";
import { ChevronRight, ExternalLink, Plug, X } from "../icons";
import { useAppToast } from "../../app/AppToastContext";

type Props = {
  available: boolean;
  tools: RemoteMcpTool[];
  accountKey: string | null;
  teamId: string | null;
  onManage(): void;
};

export function RemoteMcpRow({ available, tools, accountKey, teamId, onManage }: Props) {
  const [open, setOpen] = useState(false);
  const [runtime, setRuntime] = useState<string>("openpond");
  const [server, setServer] = useState("");
  const [, refresh] = useState(0);
  const toast = useAppToast();
  const servers = new Map(tools.map(tool => [tool.connectionId, tool.serverName]));
  const current = servers.has(server) ? server : tools[0]?.connectionId;
  const selected = new Set(accountKey && teamId ? selectedGrants(accountKey, teamId, runtime) : []);
  const enabled = tools.filter(tool => selected.has(tool.grantId)).map(tool => tool.grantId);
  const status = servers.size ? servers.size + (servers.size === 1 ? " server" : " servers") : "Set up";

  function toggle(id: string, on: boolean) {
    if (!accountKey || !teamId) return;
    const next = on ? [...enabled, id] : enabled.filter(item => item !== id);
    try {
      saveGrants(accountKey, teamId, runtime, next);
      refresh(n => n + 1);
    } catch {
      toast?.("Could not save tool access on this device.", "error");
    }
  }

  return <>
    <button type="button" className="connected-app-row" disabled={!available} onClick={() => setOpen(true)}>
      <span className="connected-app-row-main">
        <span className="connected-app-icon app-mcp"><Plug size={20} /></span>
        <span className="connected-app-copy">
          <span className="connected-app-title"><strong>Remote MCP servers</strong><span>Tools / Custom</span></span>
          <span>Choose approved read tools for agents in Work.</span>
          <span className="connected-app-capability-row"><span>Read only</span><span>Managed on web</span></span>
        </span>
      </span>
      {available && <><span className={"connected-app-status-pill " + (servers.size ? "connected" : "setup_available")}>{status}</span><ChevronRight size={16}/></>}
    </button>
    {open && available && <CreationDialog ariaLabel="Remote MCP servers" className="connected-app-dialog remote-mcp-dialog" onClose={() => setOpen(false)}>
      <button type="button" className="connected-app-dialog-close" aria-label="Close server details" onClick={() => setOpen(false)}><X size={16}/></button>
      <div className="connected-app-dialog-identity"><span className="connected-app-icon app-mcp"><Plug size={22}/></span></div>
      <h2>Remote MCP servers</h2>
      <div className="connected-app-dialog-body">
        {current && accountKey && teamId ? <>
          <section>
            <h3>Access in Work</h3>
            <p>Choose tools for this workspace and agent. Changes apply on the next turn.</p>
            <div className="connected-app-mailbox"><p>Agent</p>
              <DropdownSelect label="Work agent" value={runtime} floating topLayer onChange={setRuntime}
                options={workRuntimes.map(([value,label]) => ({value,label}))} />
            </div>
            <div className="connected-app-mailbox"><p>Server</p>
              <DropdownSelect label="Remote server" value={current} floating topLayer onChange={setServer}
                options={Array.from(servers, ([value,label]) => ({value,label}))} />
            </div>
          </section>
          <section>
            <h3>Read tools</h3>
            <div className="remote-mcp-choices">
              {tools.filter(tool => tool.connectionId === current).map(tool =>
                <label key={tool.grantId}>
                  <input type="checkbox" checked={selected.has(tool.grantId)}
                    disabled={!selected.has(tool.grantId) && enabled.length >= remoteToolLimit}
                    onChange={event => toggle(tool.grantId, event.currentTarget.checked)}/>
                  <span>{tool.name}</span>
                </label>
              )}
            </div>
            <p>{enabled.length} of {remoteToolLimit} tools enabled across servers for this agent.</p>
          </section>
        </> : <section>
          <h3>Connect a server on the web</h3>
          <p>Approve read tools in Connected Apps. Return here to choose which tools OpenPond, Claude Code and Codex can use in Work.</p>
        </section>}
      </div>
      <button type="button" className="connected-app-dialog-primary" onClick={onManage}>
        {servers.size ? "Manage on web" : "Set up on web"} <ExternalLink size={15} />
      </button>
    </CreationDialog>}
  </>;
}
