export function ModelToolLearning({ consoleUrl }: { consoleUrl: string }) {
  return <section className="training-detail-section" aria-label="Tool learning">
    <h2>Tool learning</h2>
    <p>Capture tool errors from OpenPond, Claude Code, OpenCode, or Codex CLI in your private Fix-it dataset.</p>
    <p>OpenPond and Claude Code can consult a qualified specialist. Setup is opt-in, with separate review for training and activation.</p>
    <a className="training-button secondary" href={consoleUrl} target="_blank" rel="noreferrer">Set up tool learning</a>
  </section>;
}
