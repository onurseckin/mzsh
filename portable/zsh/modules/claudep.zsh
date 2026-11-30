[[ -o interactive ]] || return 0

if (( ! $+functions[_mzsh_profile_real_home] )); then
  function _mzsh_profile_real_home() {
    emulate -L zsh
    local candidate trimmed
    for candidate in "${AGYP_REAL_HOME:-}" "${CLAUDEP_REAL_HOME:-}" "${RAILWAYP_REAL_HOME:-}"; do
      trimmed="${candidate#"${candidate%%[![:space:]]*}"}"
      trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
      if [[ -n "$trimmed" ]]; then
        print -r -- "$candidate"
        return 0
      fi
    done
    local normalized="$HOME"
    while [[ "$normalized" == */ ]]; do
      normalized="${normalized%/}"
    done
    if [[ -z "$normalized" ]]; then
      print -r -- "$HOME"
      return 0
    fi
    local vault marker prefix best_prefix="" found_marker=0
    for vault in .agyp .claudep .railwayp; do
      marker="/$vault/"
      if [[ "$normalized" == *"$marker"* ]]; then
        prefix="${normalized%%"$marker"*}"
        if (( found_marker == 0 || ${#prefix} < ${#best_prefix} )); then
          best_prefix="$prefix"
          found_marker=1
        fi
      fi
    done
    if (( found_marker == 1 )); then
      print -r -- "${best_prefix:-/}"
      return 0
    fi
    for vault in .agyp .claudep .railwayp; do
      marker="/$vault"
      if [[ "$normalized" == *"$marker" ]]; then
        prefix="${normalized%"$marker"}"
        print -r -- "${prefix:-/}"
        return 0
      fi
    done
    print -r -- "$HOME"
  }
fi

if (( ! $+functions[_mzsh_uses_profile_shim] )); then
  function _mzsh_uses_profile_shim() {
    emulate -L zsh
    local resolved
    resolved="$(whence -p "$1" 2>/dev/null || true)"
    [[ -n "$resolved" && -L "$resolved" && "${resolved:A:t}" == "profile-shim-runner" ]]
  }
fi

function _claudep_binary() {
  emulate -L zsh
  local resolved
  resolved="$(whence -p claudep 2>/dev/null || true)"
  if [[ -n "$resolved" && -f "$resolved" ]]; then
    print -r -- "$resolved"
    return 0
  fi
  if [[ -f "$HOME/.local/bin/claudep" ]]; then
    print -r -- "$HOME/.local/bin/claudep"
    return 0
  fi
  local real_home
  real_home="$(_mzsh_profile_real_home)"
  if [[ -n "$real_home" && -f "$real_home/.local/bin/claudep" ]]; then
    print -r -- "$real_home/.local/bin/claudep"
    return 0
  fi
  local user_home
  user_home="$(eval print -r -- ~$USER 2>/dev/null || true)"
  if [[ -n "$user_home" && -f "$user_home/.local/bin/claudep" ]]; then
    print -r -- "$user_home/.local/bin/claudep"
    return 0
  fi
  local source_file="${(%):-%x}"
  if [[ -n "$source_file" && -f "${source_file:A:h}/../../../bin/claudep.ts" ]]; then
    print -r -- "${source_file:A:h}/../../../bin/claudep.ts"
    return 0
  fi
  return 1
}

function claudep() {
  emulate -L zsh
  local claudep_bin
  if ! claudep_bin="$(_claudep_binary)"; then
    print -u2 -- "mzsh: claudep executable not found in PATH"
    return 1
  fi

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

  local applied_account=0
  local export_pat='^export[[:space:]]+(CLAUDEP_ACCOUNT|CLAUDEP_HOME|CLAUDEP_REAL_HOME)=(.*)$'
  local single_pat="^'([^']|'\\\\'')*'\$"
  local double_pat='^"([^"\`$]|\\["\])*"$'
  local plain_pat='^[A-Za-z0-9_@.,:/+-]+$'
  local unset_pat='^unset[[:space:]]+(.+)$'
  local -a match mbegin mend unset_vars

  if [[ -n "$cmd_output" ]]; then
    local line var_name var_val unset_valid unset_name
    while IFS= read -r line; do
      if [[ "$line" =~ $export_pat ]]; then
        var_name="${match[1]}"
        var_val="${match[2]}"
        if [[ "$var_val" =~ $single_pat || "$var_val" =~ $double_pat || "$var_val" =~ $plain_pat ]]; then
          eval "$line"
          if [[ "$var_name" == "CLAUDEP_ACCOUNT" ]]; then
            applied_account=1
          fi
          continue
        fi
      elif [[ "$line" =~ $unset_pat ]]; then
        unset_vars=(${=match[1]})
        unset_valid=1
        for unset_name in "${unset_vars[@]}"; do
          case "$unset_name" in
            CLAUDEP_ACCOUNT|CLAUDEP_HOME|CLAUDEP_REAL_HOME)
              ;;
            *)
              unset_valid=0
              break
              ;;
          esac
        done
        if (( unset_valid == 1 && ${#unset_vars[@]} > 0 )); then
          unset "${unset_vars[@]}"
          continue
        fi
      fi
      print -r -- "$line"
    done <<< "$cmd_output"
  fi

  if (( applied_account == 1 )) && [[ -n "${CLAUDEP_ACCOUNT:-}" ]]; then
    printf '\033[1;32m✓\033[0m This shell now uses \033[1;37m%s\033[0m\n' "$CLAUDEP_ACCOUNT"
  fi

  return 0
}

function claude() {
  emulate -L zsh
  stty -ixon -ixoff -tostop dsusp undef 2>/dev/null || true

  if _mzsh_uses_profile_shim claude; then
    command claude "$@"
    return $?
  fi

  if [[ "${CLAUDEP_SHIM_BYPASS:-}" == "1" ]]; then
    unset CLAUDEP_SHIM_BYPASS
    command claude "$@"
    return $?
  fi

  if [[ -n "${CLAUDEP_HOME:-}" ]]; then
    if [[ ! -d "$CLAUDEP_HOME" ]]; then
      print -u2 -- "mzsh: CLAUDEP_HOME directory does not exist: $CLAUDEP_HOME"
      return 1
    fi
    local account_keychain="$CLAUDEP_HOME/Library/Keychains/claudep.keychain-db"
    if [[ -f "$account_keychain" ]]; then
      /usr/bin/security unlock-keychain -p '' "$account_keychain" 2>/dev/null || true
    fi
    env -u CLAUDE_CONFIG_DIR -u CLAUDE_CODE_OAUTH_TOKEN HOME="$CLAUDEP_HOME" command claude "$@"
    return $?
  fi

  local real_home
  real_home="$(_mzsh_profile_real_home)"
  HOME="$real_home" command claude "$@"
}

if [[ -n "${CLAUDEP_HOME:-}" && -f "$CLAUDEP_HOME/Library/Keychains/claudep.keychain-db" ]]; then
  /usr/bin/security unlock-keychain -p '' "$CLAUDEP_HOME/Library/Keychains/claudep.keychain-db" 2>/dev/null || true
fi

return 0
