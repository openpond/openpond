// Electron can paint a hidden renderer during the splash. Wait for the first
// presentation before competing with the editor for the renderer thread.
let presented = false;
const waiting = new Set<() => void>();

export function workspacePresented() {
  presented = true;
  for (const schedule of waiting) schedule();
  waiting.clear();
}

// Minimized windows may never receive animation frames. Bound the delay even
// if the presentation acknowledgement or the idle callback never arrives.
export function afterWorkspacePaint(run: () => void) {
  let frame: number | undefined;
  let idle: number | undefined;
  const limit = window.setTimeout(finish, 500);
  function schedule() {
    frame = window.requestAnimationFrame(() => {
      idle = window.requestIdleCallback(finish);
    });
  }
  function cancel() {
    waiting.delete(schedule);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    window.clearTimeout(limit);
  }
  function finish() {
    cancel();
    run();
  }
  if (presented || !window.openpond?.presentStartup) schedule();
  else waiting.add(schedule);
  return cancel;
}
