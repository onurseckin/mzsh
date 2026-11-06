#!/usr/bin/env bash
# Isolated stand-in for `claude` CLI in tests (`claude auth login`, `claude auth status --json`).
set -euo pipefail

if [[ "${1:-}" == "auth" && "${2:-}" == "status" ]]; then
  if [[ -n "${FAKE_CLAUDE_SIGN_IN_EMAIL:-}" ]]; then
    printf '{"loggedIn":true,"authMethod":"claude.ai","email":"%s"}\n' "$FAKE_CLAUDE_SIGN_IN_EMAIL"
    exit 0
  fi
  if [[ -f "$HOME/.claude.json" ]]; then
    extracted="$(sed -n 's/.*"emailAddress"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$HOME/.claude.json" | head -n 1)"
    if [[ -n "$extracted" ]]; then
      printf '{"loggedIn":true,"authMethod":"claude.ai","email":"%s"}\n' "$extracted"
      exit 0
    fi
  fi
  printf '{"loggedIn":false}\n'
  exit 1
fi

if [[ "${1:-}" == "auth" && "${2:-}" == "login" ]] || [[ "${1:-}" == "login" ]]; then
  if [[ -n "${FAKE_CLAUDE_SIGN_IN_RECORD_ARGS:-}" ]]; then
    printf '%s' "$*" > "$FAKE_CLAUDE_SIGN_IN_RECORD_ARGS"
  fi
  if [[ -n "${FAKE_CLAUDE_SIGN_IN_RECORD_TTY:-}" ]]; then
    if [[ -t 0 ]]; then
      printf 'tty:yes' > "$FAKE_CLAUDE_SIGN_IN_RECORD_TTY"
    else
      printf 'tty:no' > "$FAKE_CLAUDE_SIGN_IN_RECORD_TTY"
    fi
  fi
  if [[ -n "${FAKE_CLAUDE_SIGN_IN_EXIT_CODE:-}" && "${FAKE_CLAUDE_SIGN_IN_EXIT_CODE}" != "0" ]]; then
    exit "${FAKE_CLAUDE_SIGN_IN_EXIT_CODE}"
  fi
  if [[ -n "${FAKE_CLAUDE_SIGN_IN_BLOB:-}" ]]; then
    sec_bin="${FAKE_SECURITY_BINARY:-${FAKE_SECURITY:-$(dirname "$0")/fake-security.sh}}"
    keychain_path="$HOME/Library/Keychains/claudep.keychain-db"
    acct="${USER:-claude-code-user}"
    "$sec_bin" add-generic-password -U -s "Claude Code-credentials" -a "$acct" -w "$FAKE_CLAUDE_SIGN_IN_BLOB" "$keychain_path"
    if [[ "$acct" != "test-user" ]]; then
      "$sec_bin" add-generic-password -U -s "Claude Code-credentials" -a "test-user" -w "$FAKE_CLAUDE_SIGN_IN_BLOB" "$keychain_path"
    fi
    if [[ "$acct" != "antigravity" ]]; then
      "$sec_bin" add-generic-password -U -s "Claude Code-credentials" -a "antigravity" -w "$FAKE_CLAUDE_SIGN_IN_BLOB" "$keychain_path"
    fi
  fi
  if [[ -n "${FAKE_CLAUDE_SIGN_IN_EMAIL:-}" ]]; then
    printf '{"oauthAccount":{"emailAddress":"%s"},"hasCompletedOnboarding":true}\n' "$FAKE_CLAUDE_SIGN_IN_EMAIL" > "$HOME/.claude.json"
  fi
  exit 0
fi

exit 1
