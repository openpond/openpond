import "../../styles/training/training.css";
import "../../styles/terminal/python.css";
import { AppDialog } from "../dialogs/AppDialog";
import type { TerminalTab } from "./terminal-overlay-types";
export default function PythonReview({
  reviewTab,
  decide,
}: {
  reviewTab: TerminalTab;
  decide: (approve: boolean) => void;
}) {
  if (!reviewTab.review) return null;
  return (
    <AppDialog
      ariaLabel="Review Python request"
      className="terminal-action-dialog"
      onClose={() => decide(false)}
    >
      <h2>Run agent code in {reviewTab.title}?</h2>
      <p>
        {reviewTab.cwd}
        <br />
        {reviewTab.python?.executable}
      </p>
      <p>
        This code runs on your computer with access to files and live variables. Printed output and
        errors are sent back to the agent.
      </p>
      <pre className="python-output">{reviewTab.review.code}</pre>
      <footer>
        <button className="training-button secondary" onClick={() => decide(false)}>
          Decline
        </button>
        <button
          className="training-button"
          disabled={!reviewTab.python?.ready}
          onClick={() => decide(true)}
        >
          Allow once
        </button>
      </footer>
    </AppDialog>
  );
}
