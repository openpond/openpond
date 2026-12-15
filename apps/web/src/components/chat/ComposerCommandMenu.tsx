import type { CSSProperties, RefObject } from "react";
import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { OpenPondApp, TeamChatMember } from "@openpond/contracts";
import {
  AtSign,
  BookOpenText,
  Bot,
  Bug,
  Check,
  FileText,
  Paperclip,
  RefreshCw,
  Target,
  Workflow,
} from "../icons";
import {
  actionMentionDetail,
  actionMentionLabel,
} from "../../lib/action-mentions";
import {
  composerActionCatalogHint,
  composerActionCatalogLabel,
} from "../../lib/composer-action-catalog";
import type { ConnectedAppMentionOption } from "../../lib/connected-app-mentions";
import { connectedAppIconUrl } from "../../lib/public-assets";
import type { SandboxActionCatalogEntry } from "../../lib/sandbox-types";
import {
  profileSkillInvocationText,
  type ComposerInvocableSkill,
} from "../../lib/profile-skill-invocations";
import {
  CODEX_GOAL_COMMAND,
  composerSlashCommandDetail,
  type ComposerSlashCommand,
} from "../../lib/composer-slash-commands";

export type SlashMenuItem =
  | { kind: "command"; command: ComposerSlashCommand }
  | { kind: "app-context"; app: OpenPondApp }
  | { kind: "skill"; skill: ComposerInvocableSkill }
  | { kind: "action"; action: SandboxActionCatalogEntry };

export type ComposerMentionMenuItem =
  | { kind: "app"; app: OpenPondApp }
  | { kind: "connected-app"; app: ConnectedAppMentionOption }
  | { kind: "team-member"; member: TeamChatMember }
  | { kind: "skill"; skill: ComposerInvocableSkill }
  | { kind: "action"; action: SandboxActionCatalogEntry };

export type ComposerAddMenuGroup = "agents" | "skills" | "actions";

export type ComposerCommandMenuItem =
  | { kind: "files" }
  | { kind: "group"; group: ComposerAddMenuGroup; count: number }
  | { kind: "back" }
  | { kind: "folder" }
  | { kind: "goal" }
  | { kind: "log-issue" }
  | { kind: "retry-issue-settings" }
  | { kind: "slash"; item: SlashMenuItem }
  | { kind: "mention"; item: ComposerMentionMenuItem };

export type ComposerCommandMenuSection = {
  emptyLabel?: string;
  id: string;
  items: ComposerCommandMenuItem[];
  label: string;
  grid?: boolean;
  queryScope?: "mentions" | "slash";
  queryScopes?: Array<"mentions" | "slash">;
};

const ADD_MENU_GROUP_LABELS: Record<ComposerAddMenuGroup, string> = { agents: "Agents", skills: "Skills", actions: "Actions" };

/**
 * The plus menu opens on Files and folders plus one row each for Agents, Skills and Actions; choosing a row opens
 * that list. Typing a query searches everything at once.
 */
export function buildComposerAddMenuSections({ actions, skills, openpond, mentions, group, searching }: {
  actions: SlashMenuItem[];
  skills: SlashMenuItem[];
  openpond: SlashMenuItem[];
  mentions: ComposerMentionMenuItem[];
  group: ComposerAddMenuGroup | null;
  searching: boolean;
}): ComposerCommandMenuSection[] {
  const isAgent = (item: SlashMenuItem) => item.kind === "action" && isAgentAction(item.action);
  const lists: Record<ComposerAddMenuGroup, SlashMenuItem[]> = {
    agents: actions.filter(isAgent),
    actions: actions.filter(item => !isAgent(item)),
    skills,
  };
  const slash = (items: SlashMenuItem[]): ComposerCommandMenuItem[] => items.map(item => ({ kind: "slash", item }));
  if (searching) {
    const sections: ComposerCommandMenuSection[] = [{ id: "add", items: [{ kind: "files" }], label: "Add" }];
    if (lists.agents.length) sections.push({ id: "slash", items: slash(lists.agents), label: "Agents", queryScope: "slash" });
    if (lists.actions.length) sections.push({ id: "actions", items: slash(lists.actions), label: "Actions", queryScope: "slash" });
    if (lists.skills.length) sections.push({ id: "skills", items: slash(lists.skills), label: "Skills", queryScopes: ["slash", "mentions"] });
    sections.push(
      { id: "openpond", items: slash(openpond.filter(item => item.kind !== "command" || item.command.id !== "goal")), label: "OpenPond", grid: true, queryScope: "slash" },
      { id: "mentions", items: mentions.map(item => ({ kind: "mention", item })), label: "@", emptyLabel: "No mentions available" },
    );
    return sections;
  }
  if (group) return [{ id: group, label: ADD_MENU_GROUP_LABELS[group], items: [{ kind: "back" }, ...slash(lists[group])] }];
  const groups = (["agents", "skills", "actions"] as const).filter(name => lists[name].length > 0)
    .map((name): ComposerCommandMenuItem => ({ kind: "group", group: name, count: lists[name].length }));
  return [{ id: "add", items: [{ kind: "files" }, ...groups], label: "Add" }];
}

function isAgentAction(action: SandboxActionCatalogEntry): boolean {
  const implementationType = action.implementation?.type;
  return (
    implementationType === "openpond-agent" ||
    implementationType === "local-profile-agent" ||
    (implementationType === "openpond-profile-action" &&
      (action.sourceActionId === "chat" ||
        action.id === "chat" ||
        action.id.endsWith(".chat")))
  );
}

function slashMenuItemKey(item: SlashMenuItem): string {
  if (item.kind === "command") return `command:${item.command.id}`;
  if (item.kind === "app-context") return `app-context:${item.app.id}`;
  if (item.kind === "skill") return `skill:${item.skill.name}`;
  return `action:${item.action.id}`;
}

function slashMenuItemLabel(item: SlashMenuItem): string {
  if (item.kind === "command")
    return `${item.command.command} ${item.command.label}`;
  if (item.kind === "app-context") return item.app.name;
  if (item.kind === "skill") return profileSkillInvocationText(item.skill);
  return composerActionCatalogLabel(item.action);
}

function slashMenuItemDetail(item: SlashMenuItem): string {
  if (item.kind === "command") return composerSlashCommandDetail(item.command);
  if (item.kind === "app-context") {
    return `Planning context${
      item.app.description
        ? `: ${item.app.description}`
        : item.app.gitRepo
        ? `: ${item.app.gitRepo}`
        : ""
    }`;
  }
  if (item.kind === "skill") return item.skill.description || item.skill.path;
  return item.action.description || composerActionCatalogHint(item.action);
}

function mentionMenuItemKey(item: ComposerMentionMenuItem): string {
  if (item.kind === "app") return `app:${item.app.id}`;
  if (item.kind === "connected-app")
    return `connected-app:${item.app.provider}`;
  if (item.kind === "team-member") return `team-member:${item.member.userId}`;
  if (item.kind === "skill") return `skill:${item.skill.name}`;
  return `action:${item.action.id}`;
}

function mentionMenuItemLabel(item: ComposerMentionMenuItem): string {
  if (item.kind === "app") return item.app.name;
  if (item.kind === "connected-app") return item.app.label;
  if (item.kind === "team-member") return item.member.name;
  if (item.kind === "skill") return profileSkillInvocationText(item.skill);
  return actionMentionLabel(item.action);
}

function mentionMenuItemDetail(item: ComposerMentionMenuItem): string {
  if (item.kind === "action") return actionMentionDetail(item.action);
  if (item.kind === "connected-app") return item.app.detail;
  if (item.kind === "team-member") {
    return item.member.handle ? `@${item.member.handle}` : "Team member";
  }
  if (item.kind === "skill") return item.skill.description || item.skill.path;
  const actionNames =
    item.app.sandboxActionRegistry?.actions.map((action) => action.name) ?? [];
  return actionNames.length > 0
    ? `Actions: ${actionNames.slice(0, 4).join(", ")}${
        actionNames.length > 4 ? ` +${actionNames.length - 4}` : ""
      }`
    : item.app.sandboxManifestError
    ? "Manifest registry unavailable"
    : item.app.description || item.app.gitRepo || item.app.id;
}

function menuItemKey(item: ComposerCommandMenuItem): string {
  if (item.kind === "files") return "files";
  if (item.kind === "group") return `group:${item.group}`;
  if (item.kind === "back") return "back";
  if (item.kind === "folder") return "folder";
  if (item.kind === "goal") return "goal";
  if (item.kind === "log-issue" || item.kind === "retry-issue-settings") return item.kind;
  if (item.kind === "slash") return `slash:${slashMenuItemKey(item.item)}`;
  return `mention:${mentionMenuItemKey(item.item)}`;
}

function menuItemLabel(item: ComposerCommandMenuItem): string {
  if (item.kind === "files") return "Files and folders";
  if (item.kind === "group") return ADD_MENU_GROUP_LABELS[item.group];
  if (item.kind === "back") return "Back";
  if (item.kind === "folder") return "Local folder";
  if (item.kind === "goal") return "Goal";
  if (item.kind === "log-issue") return "Log an issue";
  if (item.kind === "retry-issue-settings") return "Retry loading issue settings";
  if (item.kind === "slash") return slashMenuItemLabel(item.item);
  return mentionMenuItemLabel(item.item);
}

function menuItemDetail(item: ComposerCommandMenuItem): string {
  if (item.kind === "files") return "Attach images, documents, or other files";
  if (item.kind === "group") return `${item.count} available`;
  if (item.kind === "back") return "";
  if (item.kind === "goal") return CODEX_GOAL_COMMAND.description;
  if (item.kind === "folder") {
    return "Share a bounded folder as Work input";
  }
  if (item.kind === "log-issue") return "Ask the agent to record the latest issue";
  if (item.kind === "retry-issue-settings") return "Reload the issue Dataset settings";
  if (item.kind === "slash") return slashMenuItemDetail(item.item);
  return mentionMenuItemDetail(item.item);
}

function menuItemMatchesQuery(
  item: ComposerCommandMenuItem,
  query: string
): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = `${menuItemLabel(item)} ${menuItemDetail(
    item
  )}`.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function filterComposerCommandMenuSections(
  sections: ComposerCommandMenuSection[],
  rawQuery: string
): ComposerCommandMenuSection[] {
  const query = rawQuery.trimStart();
  const scope = query.startsWith("/")
    ? "slash"
    : query.startsWith("@")
    ? "mentions"
    : null;
  const searchQuery = scope ? query.slice(1).trimStart() : query;
  const scopedSections = scope
    ? sections.flatMap(section => {
        if (section.id === scope || section.queryScope === scope || section.queryScopes?.includes(scope)) return [section];
        if (scope !== "slash" || section.id !== "add") return [];
        const goals = section.items.filter(item => item.kind === "goal");
        return goals.length ? [{ ...section, items: goals }] : [];
      })
    : sections;
  if (!searchQuery) return scopedSections;

  const matches = scopedSections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) =>
        menuItemMatchesQuery(item, searchQuery)
      ),
    }))
    .filter((section) => section.items.length > 0);
  if (matches.length > 0) return matches;

  const emptySection = scope ? scopedSections[0] : null;
  return [
    {
      ...(emptySection ?? { id: "results", label: "Results" }),
      emptyLabel:
        scope === "slash"
          ? "No slash commands match"
          : scope === "mentions"
          ? "No mentions match"
          : "No commands match",
      items: [],
    },
  ];
}

function menuItemIcon(item: ComposerCommandMenuItem) {
  if (item.kind === "files") return <Paperclip size={14} />;
  if (item.kind === "back") return <ChevronLeft size={14} />;
  if (item.kind === "group") return item.group === "agents" ? <Bot size={14} /> : item.group === "skills" ? <BookOpenText size={14} /> : <Workflow size={14} />;
  if (item.kind === "folder") return <Paperclip size={14} />;
  if (item.kind === "goal") return <Target size={14} />;
  if (item.kind === "log-issue") return <Bug size={14} />;
  if (item.kind === "retry-issue-settings") return <RefreshCw size={14} />;
  if (item.kind === "slash") {
    const slashItem = item.item;
    if (slashItem.kind === "command") {
      if (slashItem.command.id === "agent") return <Bot size={14} />;
      if (slashItem.command.id === "skill") return <BookOpenText size={14} />;
      if (slashItem.command.id === "goal") return <Target size={14} />;
      return <Workflow size={14} />;
    }
    if (slashItem.kind === "app-context") return <AtSign size={14} />;
    if (slashItem.kind === "skill") return <FileText size={14} />;
    return isAgentAction(slashItem.action) ? (
      <Bot size={14} />
    ) : (
      <Workflow size={14} />
    );
  }
  const mentionItem = item.item;
  if (mentionItem.kind === "connected-app") {
    return (
      <img
        alt=""
        className="composer-provider-mention-icon"
        draggable={false}
        src={connectedAppIconUrl(mentionItem.app.provider)}
      />
    );
  }
  if (mentionItem.kind === "action") {
    return isAgentAction(mentionItem.action) ? (
      <Bot size={14} />
    ) : (
      <Workflow size={14} />
    );
  }
  if (mentionItem.kind === "skill") return <FileText size={14} />;
  return <AtSign size={14} />;
}

function appContextId(item: ComposerCommandMenuItem): string | undefined {
  if (item.kind === "slash" && item.item.kind === "app-context")
    return item.item.app.id;
  if (item.kind === "mention" && item.item.kind === "app")
    return item.item.app.id;
  return undefined;
}

export function ComposerCommandMenu({
  ariaLabel,
  className = "",
  id,
  menuIndex,
  menuRef,
  onSelect,
  onSelectIndex,
  sections,
  style,
  variant,
}: {
  ariaLabel: string;
  className?: string;
  id?: string;
  menuIndex: number;
  menuRef?: RefObject<HTMLDivElement | null>;
  onSelect: (item: ComposerCommandMenuItem) => void;
  onSelectIndex: (index: number) => void;
  sections: ComposerCommandMenuSection[];
  style?: CSSProperties;
  variant: "add" | "typed";
}) {
  const selectedOptionRef = useRef<HTMLButtonElement | null>(null);
  const itemCount = sections.reduce(
    (count, section) => count + section.items.length,
    0
  );

  useEffect(() => {
    if (variant === "add" && menuIndex === 0) {
      const menu = selectedOptionRef.current?.closest<HTMLElement>(
        ".composer-command-menu"
      );
      if (menu) menu.scrollTop = 0;
      return;
    }
    selectedOptionRef.current?.scrollIntoView({ block: "nearest" });
  }, [itemCount, menuIndex, variant]);

  let itemOffset = 0;
  return (
    <div
      ref={menuRef}
      id={id}
      className={`composer-project-menu composer-slash-menu ${className} composer-command-menu composer-command-menu-${variant}`.trim()}
      role={variant === "add" ? "menu" : "listbox"}
      aria-label={ariaLabel}
      style={style}
    >
      {sections.map((section) => {
        const sectionOffset = itemOffset;
        itemOffset += section.items.length;
        return (
          <div
            className={`composer-command-section ${
              section.grid ? "composer-command-section-grid" : ""
            }`.trim()}
            key={section.id}
            role="group"
            aria-label={section.label}
          >
            {sections.length > 1 ? <div className="composer-command-section-title">
              {section.label}
            </div> : null}
            {section.items.length > 0 ? (
              section.items.map((item, index) => {
                const menuItemIndex = sectionOffset + index;
                const selected = menuItemIndex === menuIndex;
                return (
                  <button
                    key={menuItemKey(item)}
                    type="button"
                    role={variant === "add" ? "menuitem" : "option"}
                    ref={selected ? selectedOptionRef : undefined}
                    aria-selected={variant === "typed" ? selected : undefined}
                    className={`composer-project-option ${
                      selected ? "selected" : ""
                    } composer-command-option`}
                    data-app-context-id={appContextId(item)}
                    data-item-kind={item.kind}
                    onFocus={() => onSelectIndex(menuItemIndex)}
                    onMouseEnter={() => onSelectIndex(menuItemIndex)}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => onSelect(item)}
                  >
                    {menuItemIcon(item)}
                    <span>
                      <strong>{menuItemLabel(item)}</strong>
                      <small>{menuItemDetail(item)}</small>
                    </span>
                    {variant === "typed" && selected ? (
                      <Check size={14} />
                    ) : item.kind === "group" ? (
                      <ChevronRight size={14} aria-hidden="true" />
                    ) : (
                      <span aria-hidden="true" />
                    )}
                  </button>
                );
              })
            ) : (
              <div className="composer-menu-empty">
                {section.emptyLabel ?? "No items available"}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
