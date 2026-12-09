import type { ChatProvider, Experience } from "@openpond/contracts";

export type ComposerSlashCommandId =
  | "agent"
  | "skill"
  | "goal"
  | "workflow"
  | "train"
  | "submit-issue"
  | "sync-cloud";

export type ComposerSlashCommand = {
  id: ComposerSlashCommandId;
  command: `/${ComposerSlashCommandId}`;
  label: string;
  description: string;
  subcommands?: readonly string[];
};

export type ParsedComposerSlashCommand = {
  command: ComposerSlashCommandId;
  args: string;
};

export type ParsedComposerDirectCommand = {
  command: string;
};

export const SUBMIT_ISSUE_COMMAND: ComposerSlashCommand = {
  id: "submit-issue",
  command: "/submit-issue",
  label: "Submit issue",
  description: "File a GitHub issue in openpond/openpond through the connected GitHub app.",
};

export const CODEX_GOAL_COMMAND: ComposerSlashCommand = {
  id: "goal",
  command: "/goal",
  label: "Goal",
  description: "Set an objective for Codex to pursue",
};

export const COMPOSER_SLASH_COMMANDS: ComposerSlashCommand[] = [
  {
    id: "agent",
    command: "/agent",
    label: "Author Agent",
    description: "Create or improve a Profile Agent in a normal skill-backed turn.",
    subcommands: ["create", "improve", "help"],
  },
  {
    id: "skill",
    command: "/skill",
    label: "Manage skills",
    description: "Create, edit, and use reusable skills for the selected provider.",
    subcommands: ["create", "edit", "list", "help"],
  },
  CODEX_GOAL_COMMAND,
  {
    id: "workflow",
    command: "/workflow",
    label: "Create automation",
    description: "Set up a local schedule that can start a new Work conversation.",
  },
  SUBMIT_ISSUE_COMMAND,
  {
    id: "train",
    command: "/train",
    label: "Set up a model",
    description: "Open Model setup with this chat as the source.",
  },
  {
    id: "sync-cloud",
    command: "/sync-cloud",
    label: "Upload/sync to Cloud",
    description: "Start a chat-visible source upload for the selected Project.",
  },
];

export function composerSlashCommandsForProvider(
  provider: ChatProvider,
): ComposerSlashCommand[] {
  return COMPOSER_SLASH_COMMANDS.filter(
    (command) => command.id !== "goal" || provider === "codex",
  );
}

export function composerSlashCommandAllowedInExperience(
  command: Pick<ComposerSlashCommand, "id">,
  experience: Experience,
): boolean {
  if (command.id === "goal") return true;
  if (experience === "work")
    return command.id === "submit-issue" || command.id === "workflow" || command.id === "train";
  if (experience === "development") return command.id !== "workflow";
  if (experience === "chat") return command.id !== "sync-cloud";
  return true;
}

export function composerSlashCommandsForExperience(
  provider: ChatProvider,
  experience: Experience,
): ComposerSlashCommand[] {
  return composerSlashCommandsForProvider(provider).filter((command) =>
    composerSlashCommandAllowedInExperience(command, experience),
  );
}

const COMPOSER_SLASH_COMMAND_IDS = new Set<ComposerSlashCommandId>(
  COMPOSER_SLASH_COMMANDS.map((command) => command.id),
);

export function composerSlashCommandText(command: ComposerSlashCommand): string {
  return `${command.command} `;
}

export function composerSlashCommandDetail(command: ComposerSlashCommand): string {
  if (command.subcommands?.length) {
    return command.subcommands.join(", ");
  }
  return command.description;
}

function composerSlashCommandPrimarySearchText(command: ComposerSlashCommand): string {
  return [
    command.id,
    command.command,
    command.label,
    command.description,
  ].join(" ");
}

function composerSlashCommandSubcommandSearchText(command: ComposerSlashCommand): string {
  return (command.subcommands ?? [])
    .flatMap((subcommand) => [
      subcommand,
      `${command.id} ${subcommand}`,
      `${command.command} ${subcommand}`,
    ])
    .join(" ");
}

export function parseComposerSlashCommandPrompt(prompt: string): ParsedComposerSlashCommand | null {
  const match = /^\/([a-z][a-z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(prompt.trim());
  if (!match) return null;
  const command = match[1];
  if (!COMPOSER_SLASH_COMMAND_IDS.has(command as ComposerSlashCommandId)) {
    return null;
  }
  return {
    command: command as ComposerSlashCommandId,
    args: match[2]?.trim() ?? "",
  };
}

export function parseComposerDirectCommandPrompt(prompt: string): ParsedComposerDirectCommand | null {
  const trimmed = prompt.trim();
  if (!trimmed.startsWith("!")) return null;
  const command = trimmed.slice(1).trim();
  return command ? { command } : null;
}

export function composerSlashCommandMatches({
  commands = COMPOSER_SLASH_COMMANDS,
  prompt,
  limit = 10,
}: {
  commands?: ComposerSlashCommand[];
  prompt: string;
  limit?: number;
}): ComposerSlashCommand[] {
  if (!prompt.startsWith("/")) return [];
  const query = prompt.slice(1).trim().toLowerCase();
  if (!query) return commands.slice(0, limit);

  const commandPrefixMatches = commands.filter((command) =>
    command.id.startsWith(query),
  );
  if (commandPrefixMatches.length > 0) {
    return commandPrefixMatches.slice(0, limit);
  }

  const primaryMatches = commands.filter((command) =>
    composerSlashCommandPrimarySearchText(command).toLowerCase().includes(query),
  );
  const matches = primaryMatches.length > 0
    ? primaryMatches
    : commands.filter((command) =>
      composerSlashCommandSubcommandSearchText(command).toLowerCase().includes(query),
    );
  return matches.slice(0, limit);
}
