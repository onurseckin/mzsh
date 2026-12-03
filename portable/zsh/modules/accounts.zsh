[[ -o interactive ]] || return 0

function _mzsh_binary() {
  emulate -L zsh
  if [[ -n "${MZSH_BIN:-}" && ( -x "$MZSH_BIN" || ( "$MZSH_BIN" == *.ts && -f "$MZSH_BIN" ) ) ]]; then
    print -r -- "$MZSH_BIN"
    return 0
  fi
  local resolved
  resolved="$(whence -p mzsh 2>/dev/null || true)"
  if [[ -n "$resolved" && -f "$resolved" ]]; then
    print -r -- "$resolved"
    return 0
  fi
  if [[ -x "$HOME/.local/bin/mzsh" ]]; then
    print -r -- "$HOME/.local/bin/mzsh"
    return 0
  fi
  if (( $+functions[_mzsh_profile_real_home] )); then
    local real_home
    real_home="$(_mzsh_profile_real_home)"
    if [[ -n "$real_home" && -x "$real_home/.local/bin/mzsh" ]]; then
      print -r -- "$real_home/.local/bin/mzsh"
      return 0
    fi
  fi
  local source_file="${(%):-%x}"
  if [[ -n "$source_file" && -f "${source_file:A:h}/../../../bin/run-standalone.ts" ]]; then
    print -r -- "${source_file:A:h}/../../../bin/run-standalone.ts"
    return 0
  fi
  return 1
}

function _mzsh_accounts_is_blocked_var() {
  emulate -L zsh
  case "$1" in
    PATH|HOME|SHELL|USER|LOGNAME|IFS|ENV|BASH_ENV|ZDOTDIR|FPATH|LD_*|DYLD_*|NODE_OPTIONS|BUN_OPTIONS|PYTHONSTARTUP|PYTHONPATH|PROMPT_COMMAND|PERL5OPT|RUBYOPT|GIT_EXEC_PATH)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

function _mzsh_accounts_apply_output() {
  emulate -L zsh
  local payload="$1"
  local export_pat='^export[[:space:]]+([A-Z][A-Z0-9_]+)=(.*)$'
  local unset_pat='^unset[[:space:]]+(.+)$'
  local double_pat='^"([A-Za-z0-9_@.,:/+-]*)"$'
  local plain_pat='^[A-Za-z0-9_@.,:/+-]+$'
  local single_pat="^'([^']|'\\\\'')*'\$"
  local -a match mbegin mend unset_vars valid_unsets
  local line var_name var_val decoded inner unset_name unset_valid
  local single_quote="'"

  while IFS= read -r line; do
    if [[ "$line" =~ $export_pat ]]; then
      var_name="${match[1]}"
      var_val="${match[2]}"
      if _mzsh_accounts_is_blocked_var "$var_name"; then
        continue
      fi
      if [[ "$var_val" =~ $double_pat ]]; then
        decoded="${match[1]}"
        typeset -gx -- "${var_name}=${decoded}"
      elif [[ "$var_val" =~ $plain_pat ]]; then
        typeset -gx -- "${var_name}=${var_val}"
      elif [[ "$var_val" =~ $single_pat ]]; then
        inner="${var_val:1:-1}"
        decoded="${inner//\'\\\'\'/${single_quote}}"
        typeset -gx -- "${var_name}=${decoded}"
      fi
      continue
    elif [[ "$line" =~ $unset_pat ]]; then
      unset_vars=(${=match[1]})
      valid_unsets=()
      unset_valid=1
      for unset_name in "${unset_vars[@]}"; do
        if [[ ! "$unset_name" =~ ^[A-Z][A-Z0-9_]+$ ]] || _mzsh_accounts_is_blocked_var "$unset_name"; then
          unset_valid=0
          break
        fi
        valid_unsets+=("$unset_name")
      done
      if (( unset_valid == 1 && ${#valid_unsets[@]} > 0 )); then
        unset -- "${valid_unsets[@]}"
      fi
      continue
    fi
    if [[ "$line" == export[[:space:]]* || "$line" == unset[[:space:]]* ]]; then
      continue
    fi
    print -r -- "$line"
  done <<< "$payload"
}

function mzsh() {
  emulate -L zsh
  local mzsh_bin
  if ! mzsh_bin="$(_mzsh_binary)"; then
    print -u2 -- "mzsh: executable not found in PATH"
    return 1
  fi

  local subcmd="${1:-}"
  if [[ "$subcmd" != "accounts" && "$subcmd" != "account" ]]; then
    if [[ "$mzsh_bin" == *.ts ]]; then
      bun "$mzsh_bin" "$@"
    else
      "$mzsh_bin" "$@"
    fi
    return $?
  fi

  local arg direct_passthrough=0
  for arg in "$@"; do
    case "$arg" in
      -j|--json|-h|--help|help)
        direct_passthrough=1
        break
        ;;
    esac
  done
  if (( direct_passthrough == 1 )); then
    if [[ "$mzsh_bin" == *.ts ]]; then
      bun "$mzsh_bin" "$@"
    else
      "$mzsh_bin" "$@"
    fi
    return $?
  fi

  local cmd_output exit_code
  if [[ "$mzsh_bin" == *.ts ]]; then
    cmd_output=$(bun "$mzsh_bin" "$@")
  else
    cmd_output=$("$mzsh_bin" "$@")
  fi
  exit_code=$?

  if (( exit_code != 0 )); then
    [[ -n "$cmd_output" ]] && print -u2 -- "$cmd_output"
    return $exit_code
  fi
  if [[ -n "$cmd_output" ]]; then
    _mzsh_accounts_apply_output "$cmd_output"
  fi
  return 0
}

return 0
