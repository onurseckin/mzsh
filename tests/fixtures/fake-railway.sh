#!/usr/bin/env sh
set -eu

railway_dir="${HOME:-}/.railway"
case "${RAILWAY_ENV:-}" in
  staging)
    config_file="$railway_dir/config-staging.json"
    ;;
  develop|dev)
    config_file="$railway_dir/config-dev.json"
    ;;
  *)
    config_file="$railway_dir/config.json"
    ;;
esac

if [ -n "${FAKE_RAILWAY_LOG:-}" ]; then
  logged_args=""
  for arg in "$@"; do
    if [ -n "$logged_args" ]; then
      logged_args="$logged_args [$arg]"
    else
      logged_args="[$arg]"
    fi
  done
  printf 'HOME=%s|CWD=%s|RAILWAY_TOKEN=%s|RAILWAY_API_TOKEN=%s|RAILWAYP_WORKSPACE_ID=%s|RAILWAYP_SHIM_BYPASS=%s|ARGS=%s\n' \
    "${HOME:-}" "$(pwd)" "${RAILWAY_TOKEN:-}" "${RAILWAY_API_TOKEN:-}" "${RAILWAYP_WORKSPACE_ID:-}" "${RAILWAYP_SHIM_BYPASS:-}" "$logged_args" \
    >> "$FAKE_RAILWAY_LOG"
fi

fail_unauthenticated() {
  printf "Unauthorized. Please login with \`railway login\`\n" >&2
  exit 1
}

reject_workspace_flag() {
  for arg in "$@"; do
    case "$arg" in
      -w|--workspace|--workspace=*)
        printf "error: unexpected argument '%s' found\n" "$arg" >&2
        exit 2
        ;;
    esac
  done
}

reject_short_workspace_flag() {
  for arg in "$@"; do
    case "$arg" in
      -w)
        printf "error: unexpected argument '-w' found\n" >&2
        exit 2
        ;;
    esac
  done
}

has_json_flag() {
  for arg in "$@"; do
    if [ "$arg" = "--json" ]; then
      return 0
    fi
  done
  return 1
}

extract_workspace_arg() {
  found=""
  expect_next=0
  for arg in "$@"; do
    if [ "$expect_next" -eq 1 ]; then
      found="$arg"
      expect_next=0
      continue
    fi
    case "$arg" in
      -w|--workspace)
        expect_next=1
        ;;
      --workspace=*)
        found="${arg#--workspace=}"
        ;;
    esac
  done
  printf '%s' "$found"
}

has_config_auth() {
  if [ "${FAKE_RAILWAY_AUTHED:-}" = "1" ]; then
    return 0
  fi
  if [ "${FAKE_RAILWAY_AUTHED:-}" = "0" ]; then
    return 1
  fi
  [ -f "$config_file" ] || return 1
  if grep -Eq '"(accessToken|token)"[[:space:]]*:[[:space:]]*"[^"]+"' "$config_file"; then
    return 0
  fi
  return 1
}

require_auth() {
  command_name="$1"
  if [ -n "${RAILWAY_TOKEN:-}" ] && [ "$command_name" = "whoami" ] && [ "${FAKE_RAILWAY_ALLOW_RAILWAY_TOKEN:-0}" != "1" ]; then
    printf "Unauthorized. Please check that your RAILWAY_TOKEN is valid and has access to the resource you're trying to use.\n" >&2
    exit 1
  fi
  if [ -n "${RAILWAY_API_TOKEN:-}" ]; then
    case "${RAILWAY_API_TOKEN}" in
      invalid*)
        printf "Unauthorized. Please check that your RAILWAY_API_TOKEN is valid and has access to the resource you're trying to use.\n" >&2
        exit 1
        ;;
    esac
    if [ "${FAKE_RAILWAY_INVALID_API_TOKEN:-0}" = "1" ]; then
      printf "Unauthorized. Please check that your RAILWAY_API_TOKEN is valid and has access to the resource you're trying to use.\n" >&2
      exit 1
    fi
    return 0
  fi
  if [ -n "${RAILWAY_TOKEN:-}" ]; then
    case "${RAILWAY_TOKEN}" in
      invalid*)
        printf "Unauthorized. Please check that your RAILWAY_TOKEN is valid and has access to the resource you're trying to use.\n" >&2
        exit 1
        ;;
    esac
    if [ "${FAKE_RAILWAY_INVALID_TOKEN:-0}" = "1" ]; then
      printf "Unauthorized. Please check that your RAILWAY_TOKEN is valid and has access to the resource you're trying to use.\n" >&2
      exit 1
    fi
    return 0
  fi
  if ! has_config_auth; then
    fail_unauthenticated
  fi
}

write_config_atomic() {
  payload="$1"
  mkdir -p "$railway_dir"
  if [ ! -L "$railway_dir" ]; then
    chmod 700 "$railway_dir"
  fi
  tmp_file="$railway_dir/.config.json.tmp.$$"
  printf '%s\n' "$payload" > "$tmp_file"
  chmod 600 "$tmp_file"
  mv -f "$tmp_file" "$config_file"
}

fake_name="${FAKE_RAILWAY_NAME:-Alice Example}"
fake_email="${FAKE_RAILWAY_EMAIL:-alice@example.com}"
fake_user_id="${FAKE_RAILWAY_USER_ID:-00000000-0000-0000-0000-000000000099}"
if [ -n "${FAKE_RAILWAY_WORKSPACES_JSON:-}" ]; then
  fake_workspaces="$FAKE_RAILWAY_WORKSPACES_JSON"
else
  fake_workspaces='[{"id":"11111111-1111-1111-1111-111111111111","name":"Personal Workspace"},{"id":"22222222-2222-2222-2222-222222222222","name":"Acme Workspace"}]'
fi
if [ -n "${FAKE_RAILWAY_PROJECTS_JSON:-}" ]; then
  fake_projects="$FAKE_RAILWAY_PROJECTS_JSON"
else
  fake_projects='[{"workspace":{"id":"11111111-1111-1111-1111-111111111111","name":"Personal Workspace"},"is_favorite":false,"id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","name":"demo-api","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-02T00:00:00.000Z","deletedAt":null,"environments":{"edges":[{"node":{"id":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","name":"production","canAccess":true}}]},"services":{"edges":[{"node":{"id":"cccccccc-cccc-cccc-cccc-cccccccccccc","name":"api"}}]}}]'
fi

cmd="${1:-}"
subcmd="${2:-}"

case "$cmd" in
  --version|-V)
    printf '%s\n' "${FAKE_RAILWAY_VERSION:-railway 5.71.0}"
    exit 0
    ;;
  whoami)
    reject_workspace_flag "$@"
    case "${FAKE_RAILWAY_FAIL_WHOAMI:-}" in
      ""|0)
        ;;
      invalid_api_token)
        printf "Unauthorized. Please check that your RAILWAY_API_TOKEN is valid and has access to the resource you're trying to use.\n" >&2
        exit 1
        ;;
      invalid_token)
        printf "Unauthorized. Please check that your RAILWAY_TOKEN is valid and has access to the resource you're trying to use.\n" >&2
        exit 1
        ;;
      1|unauthorized|unauthenticated)
        fail_unauthenticated
        ;;
      *)
        printf '%s\n' "$FAKE_RAILWAY_FAIL_WHOAMI" >&2
        exit 1
        ;;
    esac
    require_auth whoami
    if has_json_flag "$@"; then
      printf '{"name":"%s","email":"%s","workspaces":%s}\n' "$fake_name" "$fake_email" "$fake_workspaces"
    else
      printf 'Logged in as %s (%s) 👋\n' "$fake_name" "$fake_email"
    fi
    exit 0
    ;;
  list)
    reject_workspace_flag "$@"
    if [ "${FAKE_RAILWAY_FAIL_LIST:-0}" = "1" ]; then
      fail_unauthenticated
    fi
    require_auth list
    if has_json_flag "$@"; then
      printf '%s\n' "$fake_projects"
    else
      printf 'Projects for %s\n' "$fake_email"
    fi
    exit 0
    ;;
  project)
    case "$subcmd" in
      list)
        reject_workspace_flag "$@"
        if [ "${FAKE_RAILWAY_FAIL_LIST:-0}" = "1" ]; then
          fail_unauthenticated
        fi
        require_auth list
        if has_json_flag "$@"; then
          printf '%s\n' "$fake_projects"
        else
          printf 'Projects for %s\n' "$fake_email"
        fi
        exit 0
        ;;
      link)
        ws_arg="$(extract_workspace_arg "$@")"
        printf 'linked workspace=%s\n' "${ws_arg:-none}"
        exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
        ;;
      *)
        reject_workspace_flag "$@"
        printf 'ok project %s\n' "$subcmd"
        exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
        ;;
    esac
    ;;
  status)
    reject_workspace_flag "$@"
    if [ "${FAKE_RAILWAY_FAIL_STATUS:-0}" = "1" ]; then
      fail_unauthenticated
    fi
    require_auth status
    if [ -n "${FAKE_RAILWAY_STATUS_JSON:-}" ]; then
      printf '%s\n' "$FAKE_RAILWAY_STATUS_JSON"
      exit 0
    fi
    cwd_path="$(pwd)"
    is_linked=0
    if [ "${FAKE_RAILWAY_LINKED:-0}" = "1" ]; then
      is_linked=1
    elif [ -f "$config_file" ] && grep -Fq "\"$cwd_path\"" "$config_file"; then
      is_linked=1
    fi
    if [ "$is_linked" -eq 0 ]; then
      printf "No linked project found. Run railway link to connect to a project\n  → Run \`railway link\` to connect to a project.\n" >&2
      exit 1
    fi
    if has_json_flag "$@"; then
      printf '{"id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","name":"demo-api","workspaceId":"11111111-1111-1111-1111-111111111111","workspace":{"name":"Personal Workspace"},"deletedAt":null,"environments":{"edges":[{"node":{"id":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","name":"production"}}]},"services":{"edges":[{"node":{"id":"cccccccc-cccc-cccc-cccc-cccccccccccc","name":"api"}}]},"buckets":{"edges":[]}}\n'
    else
      printf 'Project: demo-api\nEnvironment: production\n'
    fi
    exit 0
    ;;
  login)
    reject_workspace_flag "$@"
    if [ -n "${FAKE_RAILWAY_RECORD_TTY:-}" ]; then
      if [ -t 0 ]; then
        printf 'tty:yes' > "$FAKE_RAILWAY_RECORD_TTY"
      else
        printf 'tty:no' > "$FAKE_RAILWAY_RECORD_TTY"
      fi
    fi
    if [ -n "${FAKE_RAILWAY_LOGIN_EXIT_CODE:-}" ] && [ "$FAKE_RAILWAY_LOGIN_EXIT_CODE" != "0" ]; then
      exit "$FAKE_RAILWAY_LOGIN_EXIT_CODE"
    fi
    access_token="${FAKE_RAILWAY_ACCESS_TOKEN:-fake-railway-access-token-00000000000000000}"
    refresh_token="${FAKE_RAILWAY_REFRESH_TOKEN:-fake-railway-refresh-token-0000000000000000}"
    expires_at="${FAKE_RAILWAY_TOKEN_EXPIRES_AT:-1893456000}"
    write_config_atomic "{\"activeSandbox\":null,\"agentBootstrapDefaults\":null,\"codeAgents\":null,\"editor\":null,\"linkedFunctions\":null,\"projects\":{},\"sandboxTemplates\":null,\"sandboxes\":null,\"user\":{\"id\":\"$fake_user_id\",\"token\":null,\"accessToken\":\"$access_token\",\"refreshToken\":\"$refresh_token\",\"tokenExpiresAt\":$expires_at}}"
    printf 'Logged in as %s (%s) 👋\n' "$fake_name" "$fake_email"
    exit 0
    ;;
  logout)
    reject_workspace_flag "$@"
    write_config_atomic '{"activeSandbox":null,"agentBootstrapDefaults":null,"codeAgents":null,"editor":null,"linkedFunctions":null,"projects":{},"sandboxTemplates":null,"sandboxes":null,"user":{"id":null,"token":null,"accessToken":null,"refreshToken":null,"tokenExpiresAt":null}}'
    printf 'Logged out successfully\n'
    exit 0
    ;;
  init|link|up)
    ws_arg="$(extract_workspace_arg "$@")"
    printf 'ok %s workspace=%s\n' "$cmd" "${ws_arg:-none}"
    exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
    ;;
  usage)
    reject_short_workspace_flag "$@"
    ws_arg="$(extract_workspace_arg "$@")"
    printf 'ok usage workspace=%s\n' "${ws_arg:-none}"
    exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
    ;;
  templates)
    if [ "$subcmd" = "list" ]; then
      ws_arg="$(extract_workspace_arg "$@")"
      printf 'ok templates list workspace=%s\n' "${ws_arg:-none}"
      exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
    fi
    reject_workspace_flag "$@"
    printf 'ok templates %s\n' "$subcmd"
    exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
    ;;
  ssh)
    if [ "$subcmd" != "keys" ]; then
      reject_workspace_flag "$@"
    fi
    ws_arg="$(extract_workspace_arg "$@")"
    printf 'ok ssh workspace=%s\n' "${ws_arg:-none}"
    exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
    ;;
  api|run|shell|logs|unlink|domain|variable|service|environment|open)
    reject_workspace_flag "$@"
    printf 'ok %s\n' "$cmd"
    exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
    ;;
  *)
    reject_workspace_flag "$@"
    printf 'ok %s\n' "${cmd:-default}"
    exit "${FAKE_RAILWAY_EXIT_CODE:-0}"
    ;;
esac
