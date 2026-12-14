import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function defaultShell(): { command: string; args: string[]; label: string; env?: Record<string, string>; integrationDir?: string | null } {
  if (process.env.OPENPOND_TERMINAL_SHELL) {
    const command = process.env.OPENPOND_TERMINAL_SHELL;
    return shellLaunch(command, interactiveShellArgs(command), path.basename(command));
  }
  if (process.platform === "win32") {
    return { command: "powershell.exe", args: ["-NoLogo"], label: "PowerShell" };
  }
  const command = process.platform === "darwin" && existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/bash";
  return shellLaunch(command, ["-i"], path.basename(command) || "bash");
}

function interactiveShellArgs(command: string): string[] {
  if (process.platform === "win32") return [];
  const name = path.basename(command);
  return name === "bash" || name === "zsh" || name === "fish" ? ["-i"] : [];
}

function shellLaunch(
  command: string,
  fallbackArgs: string[],
  label: string,
): { command: string; args: string[]; label: string; env?: Record<string, string>; integrationDir?: string | null } {
  if (process.platform === "win32") return { command, args: fallbackArgs, label, integrationDir: null };
  const name = path.basename(command);
  if (name === "bash") return bashShellLaunch(command, label);
  if (name === "zsh") return zshShellLaunch(command, label);
  if (name === "fish") return fishShellLaunch(command, label);
  return { command, args: fallbackArgs, label, integrationDir: null };
}

export function createShellIntegrationDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "openpond-terminal-"));
}

export function removeShellIntegrationDir(dir: string | null): void {
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup only. These files contain no credentials.
  }
}

function bashShellLaunch(command: string, label: string) {
  const integrationDir = createShellIntegrationDir();
  const rcFile = path.join(integrationDir, "openpond.bashrc");
  writeFileSync(rcFile, bashIntegrationScript(), "utf8");
  return {
    command,
    args: ["--rcfile", rcFile, "-i"],
    label,
    env: {
      OPENPOND_ORIGINAL_BASHRC: path.join(process.env.HOME ?? "", ".bashrc"),
    },
    integrationDir,
  };
}

function zshShellLaunch(command: string, label: string) {
  const integrationDir = createShellIntegrationDir();
  writeFileSync(path.join(integrationDir, ".zshenv"), zshEnvScript(), "utf8");
  writeFileSync(path.join(integrationDir, ".zshrc"), zshIntegrationScript(), "utf8");
  return {
    command,
    args: ["-i"],
    label,
    env: {
      ZDOTDIR: integrationDir,
      OPENPOND_INTEGRATION_ZDOTDIR: integrationDir,
      OPENPOND_ORIGINAL_ZDOTDIR: process.env.ZDOTDIR ?? process.env.HOME ?? "",
    },
    integrationDir,
  };
}

function fishShellLaunch(command: string, label: string) {
  const integrationDir = createShellIntegrationDir();
  const scriptPath = path.join(integrationDir, "openpond.fish");
  writeFileSync(scriptPath, fishIntegrationScript(), "utf8");
  return {
    command,
    args: ["-i", "--init-command", `source ${shellQuote(scriptPath)}`],
    label,
    integrationDir,
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function bashIntegrationScript(): string {
  const parameter = "$";
  return String.raw`if [ -n "${parameter}{OPENPOND_ORIGINAL_BASHRC:-}" ] && [ -r "$OPENPOND_ORIGINAL_BASHRC" ]; then
  . "$OPENPOND_ORIGINAL_BASHRC"
fi

__openpond_seq=0
__openpond_command_running=0
__openpond_in_prompt=0

__openpond_b64() {
  printf "%s" "$1" | base64 | tr '+/' '-_' | tr -d '=\n'
}

__openpond_marker() {
  printf '\033]1337;OpenPond;%s;sequence=%s%s\007' "$1" "$2" "$3"
}

__openpond_debug_trap() {
  local status=$?
  if [ "${parameter}{__openpond_in_prompt:-0}" = "1" ]; then return "$status"; fi
  if [ "${parameter}{__openpond_command_running:-0}" = "1" ]; then return "$status"; fi
  case "$BASH_COMMAND" in
    __openpond_*|trap\ *|PROMPT_COMMAND=*|return\ *|local\ *) return "$status" ;;
  esac
  __openpond_seq=$((__openpond_seq + 1))
  __openpond_command_running=1
  __openpond_marker "command_start" "$__openpond_seq" ";command=$(__openpond_b64 "$BASH_COMMAND")"
  return "$status"
}

__openpond_prompt_start() {
  local exit_code=$?
  __openpond_in_prompt=1
  if [ "${parameter}{__openpond_command_running:-0}" = "1" ]; then
    __openpond_seq=$((__openpond_seq + 1))
    __openpond_marker "command_end" "$__openpond_seq" ";exitCode=$exit_code"
    __openpond_command_running=0
  fi
  return "$exit_code"
}

__openpond_prompt_finish() {
  local prompt_status=$?
  __openpond_seq=$((__openpond_seq + 1))
  __openpond_marker "prompt_ready" "$__openpond_seq" ""
  __openpond_in_prompt=0
  return "$prompt_status"
}

if declare -p PROMPT_COMMAND 2>/dev/null | grep -q '^declare \-[^ ]*a'; then
  PROMPT_COMMAND=(__openpond_prompt_start "${parameter}{PROMPT_COMMAND[@]}" __openpond_prompt_finish)
elif [ -n "${parameter}{PROMPT_COMMAND:-}" ]; then
  PROMPT_COMMAND="__openpond_prompt_start
${parameter}{PROMPT_COMMAND}
__openpond_prompt_finish"
else
  PROMPT_COMMAND="__openpond_prompt_start
__openpond_prompt_finish"
fi

if [ -z "$(trap -p DEBUG)" ]; then
  trap '__openpond_debug_trap' DEBUG
fi
`;
}

function zshEnvScript(): string {
  const parameter = "$";
  return String.raw`if [[ -n "${parameter}{OPENPOND_ORIGINAL_ZDOTDIR:-}" && -r "${parameter}{OPENPOND_ORIGINAL_ZDOTDIR}/.zshenv" ]]; then
  source "${parameter}{OPENPOND_ORIGINAL_ZDOTDIR}/.zshenv"
fi
# A user's .zshenv may relocate their configuration. Keep that location for
# .zshrc, but let zsh load our wrapper before restoring it.
if [[ "$ZDOTDIR" != "$OPENPOND_INTEGRATION_ZDOTDIR" ]]; then
  export OPENPOND_ORIGINAL_ZDOTDIR="${parameter}{ZDOTDIR:-$HOME}"
fi
export ZDOTDIR="$OPENPOND_INTEGRATION_ZDOTDIR"
`;
}

function zshIntegrationScript(): string {
  const parameter = "$";
  return String.raw`export ZDOTDIR="$OPENPOND_ORIGINAL_ZDOTDIR"
if [[ -n "${parameter}{OPENPOND_ORIGINAL_ZDOTDIR:-}" && -r "${parameter}{OPENPOND_ORIGINAL_ZDOTDIR}/.zshrc" ]]; then
  source "${parameter}{OPENPOND_ORIGINAL_ZDOTDIR}/.zshrc"
fi

autoload -Uz add-zsh-hook
typeset -g __openpond_seq=0
typeset -g __openpond_command_running=0

__openpond_b64() {
  printf "%s" "$1" | base64 | tr '+/' '-_' | tr -d '=\n'
}

__openpond_marker() {
  printf '\033]1337;OpenPond;%s;sequence=%s%s\007' "$1" "$2" "$3"
}

__openpond_preexec() {
  __openpond_seq=$((__openpond_seq + 1))
  __openpond_command_running=1
  __openpond_marker "command_start" "$__openpond_seq" ";command=$(__openpond_b64 "$1")"
}

__openpond_precmd() {
  local exit_code=$?
  if [[ "$__openpond_command_running" == "1" ]]; then
    __openpond_seq=$((__openpond_seq + 1))
    __openpond_marker "command_end" "$__openpond_seq" ";exitCode=$exit_code"
    __openpond_command_running=0
  fi
  __openpond_seq=$((__openpond_seq + 1))
  __openpond_marker "prompt_ready" "$__openpond_seq" ""
}

add-zsh-hook preexec __openpond_preexec
add-zsh-hook precmd __openpond_precmd
`;
}

function fishIntegrationScript(): string {
  return String.raw`set -g __openpond_seq 0
set -g __openpond_command_running 0

function __openpond_b64
  printf "%s" "$argv" | base64 | tr '+/' '-_' | tr -d '=\n'
end

function __openpond_marker
  printf '\e]1337;OpenPond;%s;sequence=%s%s\a' "$argv[1]" "$argv[2]" "$argv[3]"
end

function __openpond_preexec --on-event fish_preexec
  set -g __openpond_seq (math $__openpond_seq + 1)
  set -g __openpond_command_running 1
  __openpond_marker command_start $__openpond_seq ";command="(__openpond_b64 "$argv")
end

function __openpond_postexec --on-event fish_postexec
  set exit_code $status
  if test "$__openpond_command_running" = "1"
    set -g __openpond_seq (math $__openpond_seq + 1)
    __openpond_marker command_end $__openpond_seq ";exitCode=$exit_code"
    set -g __openpond_command_running 0
  end
  set -g __openpond_seq (math $__openpond_seq + 1)
  __openpond_marker prompt_ready $__openpond_seq ""
end
`;
}
