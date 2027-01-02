import { createAccountAuthorityChange } from "../runtime/account-authority-change.js";
import { onStartupFailure } from "../runtime/home-runtime-owner.js";
import type { TurnRunner } from "../runtime/turns/ports.js";
import { createWatchManager } from "./manager.js";

type Dependencies = Omit<Parameters<typeof createWatchManager>[0], "interrupt" | "answer"> & {
  turnRunner: Pick<TurnRunner, "interruptSessionTurn" | "resolveNativeAgentApproval">;
  resolveCodexUserQuestion: TurnRunner["resolveNativeAgentApproval"];
};

type Participant = {
  beforeAuthorityChange(): void | Promise<void>;
  afterAuthorityChange(): void;
};

// Stop the listener before changing accounts. Keep it suspended until the
// local membership, relay, desktop and catalog have all fenced their work.
export function startWatchLifecycle(
  { turnRunner, resolveCodexUserQuestion, ...deps }: Dependencies,
  ...participants: Participant[]
) {
  const watch = createWatchManager({
    ...deps,
    interrupt: (...args) => turnRunner.interruptSessionTurn(...args),
    async answer(id, answers) {
      const payload = { decision: "accept", answers };
      return await turnRunner.resolveNativeAgentApproval(id, payload) ?? resolveCodexUserQuestion(id, payload);
    },
  });
  onStartupFailure(watch.close);
  const changeAccountAuthority = createAccountAuthorityChange({
    before: async () => {
      watch.suspend();
      await Promise.all(participants.map(item => item.beforeAuthorityChange()));
    },
    after: () => {
      watch.resume();
      for (const item of participants) item.afterAuthorityChange();
    },
  });
  return { ...watch, changeAccountAuthority };
}
