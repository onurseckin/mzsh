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

function _railwayp_binary() {
  emulate -L zsh
  local resolved
  resolved="$(whence -p railwayp 2>/dev/null || true)"
  if [[ -n "$resolved" && -f "$resolved" ]]; then
    print -r -- "$resolved"
    return 0
  fi
  if [[ -f "$HOME/.local/bin/railwayp" ]]; then
    print -r -- "$HOME/.local/bin/railwayp"
    return 0
  fi
  local real_home
  real_home="$(_mzsh_profile_real_home)"
  if [[ -n "$real_home" && -f "$real_home/.local/bin/railwayp" ]]; then
    print -r -- "$real_home/.local/bin/railwayp"
    return 0
  fi
  local user_home
  user_home="$(eval print -r -- ~$USER 2>/dev/null || true)"
  if [[ -n "$user_home" && -f "$user_home/.local/bin/railwayp" ]]; then
    print -r -- "$user_home/.local/bin/railwayp"
    return 0
  fi
  local source_file="${(%):-%x}"
  if [[ -n "$source_file" && -f "${source_file:A:h}/../../../bin/railwayp.ts" ]]; then
    print -r -- "${source_file:A:h}/../../../bin/railwayp.ts"
    return 0
  fi
  return 1
}

function railwayp() {
  emulate -L zsh
  local railwayp_bin
  if ! railwayp_bin="$(_railwayp_binary)"; then
    print -u2 -- "mzsh: railwayp executable not found in PATH"
    return 1
  fi

  local cmd_output exit_code
  if [[ "$railwayp_bin" == *.ts ]]; then
    cmd_output=$(bun "$railwayp_bin" "$@")
  else
    cmd_output=$("$railwayp_bin" "$@")
  fi
  exit_code=$?

  if (( exit_code != 0 )); then
    [[ -n "$cmd_output" ]] && print -u2 -- "$cmd_output"
    return $exit_code
  fi

  local applied_account=0 applied_workspace=0
  local export_pat='^export[[:space:]]+(RAILWAYP_ACCOUNT|RAILWAYP_HOME|RAILWAYP_REAL_HOME|RAILWAYP_WORKSPACE|RAILWAYP_WORKSPACE_ID)=(.*)$'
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
          if [[ "$var_name" == "RAILWAYP_ACCOUNT" ]]; then
            applied_account=1
          elif [[ "$var_name" == "RAILWAYP_WORKSPACE" ]]; then
            applied_workspace=1
          fi
          continue
        fi
      elif [[ "$line" =~ $unset_pat ]]; then
        unset_vars=(${=match[1]})
        unset_valid=1
        for unset_name in "${unset_vars[@]}"; do
          case "$unset_name" in
            RAILWAYP_ACCOUNT|RAILWAYP_HOME|RAILWAYP_REAL_HOME|RAILWAYP_WORKSPACE|RAILWAYP_WORKSPACE_ID)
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

  if (( applied_account == 1 )) && [[ -n "${RAILWAYP_ACCOUNT:-}" ]]; then
    if [[ -n "${RAILWAYP_WORKSPACE:-}" ]]; then
      printf '\033[1;32m✓\033[0m This shell now uses \033[1;37m%s\033[0m (%s)\n' "$RAILWAYP_ACCOUNT" "$RAILWAYP_WORKSPACE"
    else
      printf '\033[1;32m✓\033[0m This shell now uses \033[1;37m%s\033[0m\n' "$RAILWAYP_ACCOUNT"
    fi
  elif (( applied_workspace == 1 )) && [[ -n "${RAILWAYP_WORKSPACE:-}" ]]; then
    printf '\033[1;32m✓\033[0m This shell workspace is now \033[1;37m%s\033[0m\n' "$RAILWAYP_WORKSPACE"
  fi

  return 0
}

function railway() {
  emulate -L zsh
  if _mzsh_uses_profile_shim railway; then
    command railway "$@"
    return $?
  fi

  if [[ "${RAILWAYP_SHIM_BYPASS:-}" == "1" ]]; then
    unset RAILWAYP_SHIM_BYPASS
    command railway "$@"
    return $?
  fi

  if [[ -n "${RAILWAYP_HOME:-}" && ! -d "$RAILWAYP_HOME" ]]; then
    print -u2 -- "mzsh: RAILWAYP_HOME directory does not exist: $RAILWAYP_HOME"
    return 1
  fi

  local real_home
  real_home="$(_mzsh_profile_real_home)"
  local ws_id="${RAILWAYP_WORKSPACE_ID:-}"
  if [[ -z "${RAILWAYP_HOME:-}" && -z "$ws_id" ]]; then
    local ws_file="$real_home/.railwayp/active-workspace-id"
    if [[ -f "$ws_file" && -r "$ws_file" ]]; then
      IFS= read -r ws_id < "$ws_file" || true
      ws_id="${ws_id%$'\r'}"
      ws_id="${ws_id#"${ws_id%%[![:space:]]*}"}"
      ws_id="${ws_id%"${ws_id##*[![:space:]]}"}"
    fi
  fi

  local -a args=("$@")
  if [[ -n "$ws_id" && $# -gt 0 ]]; then
    local skip_ws=0 has_new=0 arg
    for arg in "$@"; do
      case "$arg" in
        -w|--workspace|--workspace=*|-t|--team|--team=*|-h|--help|-V|--version|--)
          skip_ws=1
          break
          ;;
        --new)
          has_new=1
          ;;
      esac
    done

    if (( skip_ws == 0 )); then
      local should_inject=0
      case "${1:-}" in
        init|link|usage)
          should_inject=1
          ;;
        project)
          [[ "${2:-}" == "link" ]] && should_inject=1
          ;;
        templates)
          [[ "${2:-}" == "list" ]] && should_inject=1
          ;;
        up)
          (( has_new == 1 )) && should_inject=1
          ;;
      esac
      if (( should_inject == 1 )); then
        args+=(--workspace "$ws_id")
      fi
    fi
  fi

  local target_home="${RAILWAYP_HOME:-$real_home}"
  HOME="$target_home" command railway "${args[@]}"
}

return 0
