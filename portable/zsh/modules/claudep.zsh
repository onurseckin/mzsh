# Claude account manager and per-shell claude router
[[ -o interactive ]] || return 0

function _claudep_binary() {
  local resolved
  resolved="$(whence -p claudep 2>/dev/null)"
  if [[ -n "$resolved" && -f "$resolved" ]]; then
    print -r -- "$resolved"
    return 0
  fi
  if [[ -f "$HOME/.local/bin/claudep" ]]; then
    print -r -- "$HOME/.local/bin/claudep"
    return 0
  fi
  local user_home
  user_home="$(eval print -r -- ~$USER 2>/dev/null || true)"
  if [[ -n "$user_home" && -f "$user_home/.local/bin/claudep" ]]; then
    print -r -- "$user_home/.local/bin/claudep"
    return 0
  fi
  if [[ -f "${0:A:h}/../../../bin/claudep.ts" ]]; then
    print -r -- "${0:A:h}/../../../bin/claudep.ts"
    return 0
  fi
  return 1
}

function claudep() {
  local claudep_bin
  if ! claudep_bin="$(_claudep_binary)"; then
    print -u2 -- "mzsh: claudep executable not found in PATH"
    return 1
  fi

  # The menu draws on /dev/tty; stdout carries only shell assignments.
  local cmd_output exit_code
  if [[ "$claudep_bin" == *.ts ]]; then
    cmd_output=$(bun "$claudep_bin" "$@")
  else
    cmd_output=$("$claudep_bin" "$@")
  fi
  exit_code=$?

  if (( exit_code != 0 )); then
    [[ -n "$cmd_output" ]] && print -u2 -- "$cmd_output"
    return $exit_code
  fi

  local line
  while IFS= read -r line; do
    case "$line" in
      export\ CLAUDEP_*|unset\ CLAUDEP_*)
        eval "$line"
        ;;
      '')
        ;;
      *)
        print -r -- "$line"
        ;;
    esac
  done <<< "$cmd_output"

  if [[ "$cmd_output" == *"export CLAUDEP_ACCOUNT="* && -n "${CLAUDEP_ACCOUNT:-}" ]]; then
    print -- "\x1b[1;32m✓\x1b[0m This shell now uses \x1b[1;37m${CLAUDEP_ACCOUNT}\x1b[0m"
  fi

  return 0
}

function claude() {
  # Guard the line discipline against flow-control lockups (Ctrl-S/Q) and
  # delayed suspend (Ctrl-Y), which claude's full-screen mode cannot recover from.
  stty -ixon -ixoff -tostop dsusp undef 2>/dev/null || true

  # No account bound to this shell: run against the global default untouched.
  if [[ -z "${CLAUDEP_HOME:-}" || ! -d "$CLAUDEP_HOME" ]]; then
    command claude "$@"
    return $?
  fi

  # claude resolves ~/.claude, ~/.claude.json, and its keychain search list from
  # HOME when CLAUDE_CONFIG_DIR and CLAUDE_CODE_OAUTH_TOKEN are unset. Unlock
  # the sandbox keychain first so it never raises a GUI password prompt.
  local account_keychain="$CLAUDEP_HOME/Library/Keychains/claudep.keychain-db"
  if [[ -f "$account_keychain" ]]; then
    /usr/bin/security unlock-keychain -p '' "$account_keychain" 2>/dev/null || true
  fi

  env -u CLAUDE_CONFIG_DIR -u CLAUDE_CODE_OAUTH_TOKEN HOME="$CLAUDEP_HOME" command claude "$@"
}

# A shell that inherits CLAUDEP_HOME (a tmux restore, an agent's cached env) may
# launch claude without the wrapper. Open the account keychain now, so one locked
# since the last restart cannot surface later as a password prompt.
if [[ -n "${CLAUDEP_HOME:-}" && -f "$CLAUDEP_HOME/Library/Keychains/claudep.keychain-db" ]]; then
  /usr/bin/security unlock-keychain -p '' "$CLAUDEP_HOME/Library/Keychains/claudep.keychain-db" 2>/dev/null || true
fi

return 0
