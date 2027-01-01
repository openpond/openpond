export function AgentNameForm({ name, change, busy, create, target, setup }: {
  name: string; change(value: string): void; busy: boolean; create(): void;
  target: string; setup?(): void;
}) {
  return <form className="work-agent-form" onSubmit={event => {
    event.preventDefault();
    if (!busy && name.trim()) create();
  }}>
    <label className="scheduled-field">
      <span>Name</span>
      <input autoFocus required maxLength={180} placeholder="Weekly brief" disabled={busy}
        value={name} onChange={event => change(event.target.value)} />
    </label>
    <small>Private to you. {target} Creating an agent starts no runs.</small>
    <div className="scheduled-detail-actions">
      <button type="submit" className="training-button" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Create"}</button>
      {setup && <button type="button" className="agent-inline-action" disabled={busy} onClick={setup}>More setup options</button>}
    </div>
  </form>;
}
