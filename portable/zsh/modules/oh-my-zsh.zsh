[[ -o interactive ]] || return 0

typeset mzsh_module_directory="${${(%):-%N}:A:h}"
source "$mzsh_module_directory/prompt-vi.zsh" || return 1
typeset mzsh_omz_root="${MZSH_OH_MY_ZSH_ROOT:-${ZSH:-$HOME/.oh-my-zsh}}"
[[ -r $mzsh_omz_root/oh-my-zsh.sh ]] || { unset mzsh_module_directory mzsh_omz_root; return 0; }

function _mzsh_brew_zsh_plugin_file() {
  emulate -L zsh
  local prefix="${MZSH_HOMEBREW_EFFECTIVE_PREFIX:-}"
  local plugin="$1"
  local candidate
  [[ -n "$prefix" ]] || return 1
  case "$plugin" in
    fzf-tab)
      for candidate in "$prefix/opt/fzf-tab/share/fzf-tab/fzf-tab.zsh" "$prefix/share/fzf-tab/fzf-tab.zsh"; do
        if [[ -r "$candidate" ]]; then
          print -r -- "$candidate"
          return 0
        fi
      done
      ;;
    you-should-use)
      candidate="$prefix/share/zsh-you-should-use/you-should-use.plugin.zsh"
      if [[ -r "$candidate" ]]; then
        print -r -- "$candidate"
        return 0
      fi
      ;;
    zsh-autosuggestions)
      candidate="$prefix/share/zsh-autosuggestions/zsh-autosuggestions.zsh"
      if [[ -r "$candidate" ]]; then
        print -r -- "$candidate"
        return 0
      fi
      ;;
    zsh-vi-mode)
      for candidate in "$prefix/opt/zsh-vi-mode/share/zsh-vi-mode/zsh-vi-mode.plugin.zsh" "$prefix/share/zsh-vi-mode/zsh-vi-mode.plugin.zsh"; do
        if [[ -r "$candidate" ]]; then
          print -r -- "$candidate"
          return 0
        fi
      done
      ;;
    zsh-syntax-highlighting)
      candidate="$prefix/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"
      if [[ -r "$candidate" ]]; then
        print -r -- "$candidate"
        return 0
      fi
      ;;
  esac
  return 1
}

export ZSH="$mzsh_omz_root"
export ZSH_CUSTOM="${ZSH_CUSTOM:-$mzsh_omz_root/custom}"
export ZSH_CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/mzsh"
(umask 077 && command mkdir -p "$ZSH_CACHE_DIR")
command chmod 700 "$ZSH_CACHE_DIR" 2>/dev/null || true
export ZSH_COMPDUMP="$ZSH_CACHE_DIR/zcompdump-${ZSH_VERSION}"
typeset -g ZSH_THEME="${MZSH_OH_MY_ZSH_THEME:-${ZSH_THEME:-powerlevel10k/powerlevel10k}}"
zstyle :omz:plugins:ssh-agent identities id_rsa id_ed25519
zstyle :omz:plugins:ssh-agent lifetime 24h
zstyle :omz:plugins:ssh-agent lazy yes
zstyle :omz:plugins:ssh-agent quiet yes
export ZSH_TMUX_CONFIG="$HOME/.tmux.conf"

typeset -a mzsh_requested_plugins mzsh_available_plugins mzsh_user_plugins mzsh_brew_plugin_names mzsh_brew_plugin_files
typeset -A mzsh_seen_plugins
typeset mzsh_brew_syntax_file=""
typeset mzsh_brew_theme_file=""
typeset mzsh_brew_candidate=""
mzsh_user_plugins=("${plugins[@]}")
mzsh_requested_plugins=(
  "${mzsh_user_plugins[@]}"
  aliases alias-finder aws brew bun colored-man-pages colorize copyfile copypath docker docker-compose extract gcloud gh git git-auto-fetch history history-substring-search kubectl macos macports minikube nestjs node npm python pip poetry pre-commit postgres redis-cli ssh ssh-agent tmux web-search yarn you-should-use vscode z fzf fzf-tab zsh-autosuggestions zsh-bat zsh-interactive-cd zsh-syntax-highlighting zsh-vi-mode
)
mzsh_available_plugins=()
mzsh_brew_plugin_names=()
mzsh_brew_plugin_files=()
typeset mzsh_custom_plugins="$ZSH_CUSTOM/plugins"
for mzsh_plugin in "${mzsh_requested_plugins[@]}"; do
  [[ -n "$mzsh_plugin" ]] || continue
  (( ${+mzsh_seen_plugins[$mzsh_plugin]} )) && continue
  mzsh_seen_plugins[$mzsh_plugin]=1
  if mzsh_brew_candidate="$(_mzsh_brew_zsh_plugin_file "$mzsh_plugin")"; then
    if [[ "$mzsh_plugin" == "zsh-syntax-highlighting" ]]; then
      mzsh_brew_syntax_file="$mzsh_brew_candidate"
    else
      mzsh_brew_plugin_names+=("$mzsh_plugin")
      mzsh_brew_plugin_files+=("$mzsh_brew_candidate")
    fi
    continue
  fi
  if [[ -d "$mzsh_custom_plugins/$mzsh_plugin" ]] && \
     [[ -r "$mzsh_custom_plugins/$mzsh_plugin/$mzsh_plugin.plugin.zsh" || \
        -r "$mzsh_custom_plugins/$mzsh_plugin/$mzsh_plugin.zsh" || \
        -r "$mzsh_custom_plugins/$mzsh_plugin/_$mzsh_plugin" ]]; then
    mzsh_available_plugins+=("$mzsh_plugin")
  elif [[ -d "$ZSH/plugins/$mzsh_plugin" ]] && \
       [[ -r "$ZSH/plugins/$mzsh_plugin/$mzsh_plugin.plugin.zsh" || \
          -r "$ZSH/plugins/$mzsh_plugin/$mzsh_plugin.zsh" || \
          -r "$ZSH/plugins/$mzsh_plugin/_$mzsh_plugin" ]]; then
    mzsh_available_plugins+=("$mzsh_plugin")
  fi
done
plugins=("${mzsh_available_plugins[@]}")

if [[ "$ZSH_THEME" == "powerlevel10k/powerlevel10k" && -n "${MZSH_HOMEBREW_EFFECTIVE_PREFIX:-}" ]]; then
  for mzsh_brew_candidate in "$MZSH_HOMEBREW_EFFECTIVE_PREFIX/share/powerlevel10k/powerlevel10k.zsh-theme" "$MZSH_HOMEBREW_EFFECTIVE_PREFIX/opt/powerlevel10k/share/powerlevel10k/powerlevel10k.zsh-theme"; do
    if [[ -r "$mzsh_brew_candidate" ]]; then
      mzsh_brew_theme_file="$mzsh_brew_candidate"
      ZSH_THEME=''
      break
    fi
  done
fi

typeset mzsh_custom_themes="$ZSH_CUSTOM/themes"
if [[ -z "$mzsh_brew_theme_file" && -n "$ZSH_THEME" ]]; then
  if [[ ! -r "$ZSH/themes/$ZSH_THEME.zsh-theme" && \
        ! -r "$ZSH/themes/$ZSH_THEME/${ZSH_THEME:t}.zsh-theme" && \
        ! -r "$ZSH/themes/$ZSH_THEME/$ZSH_THEME.zsh-theme" && \
        ! -r "$ZSH/themes/$ZSH_THEME.theme.zsh" && \
        ! -r "$mzsh_custom_themes/$ZSH_THEME.zsh-theme" && \
        ! -r "$mzsh_custom_themes/$ZSH_THEME/${ZSH_THEME:t}.zsh-theme" && \
        ! -r "$mzsh_custom_themes/$ZSH_THEME/$ZSH_THEME.zsh-theme" && \
        ! -r "$mzsh_custom_themes/$ZSH_THEME.theme.zsh" ]]; then
    ZSH_THEME=''
  fi
fi

source "$ZSH/oh-my-zsh.sh" || {
  unset mzsh_module_directory mzsh_omz_root mzsh_user_plugins mzsh_requested_plugins mzsh_available_plugins mzsh_seen_plugins mzsh_plugin mzsh_custom_plugins mzsh_custom_themes
  unset mzsh_brew_plugin_names mzsh_brew_plugin_files mzsh_brew_syntax_file mzsh_brew_theme_file mzsh_brew_candidate
  unset -f _mzsh_brew_zsh_plugin_file 2>/dev/null || true
  return 1
}

unset -f command_not_found_handler homebrew_command_not_found_handle 2>/dev/null || true

typeset -ga MZSH_HOMEBREW_ZSH_PLUGINS=()
typeset -g MZSH_HOMEBREW_ZSH_THEME=""
typeset mzsh_brew_index
for (( mzsh_brew_index = 1; mzsh_brew_index <= ${#mzsh_brew_plugin_files[@]}; ++mzsh_brew_index )); do
  source "${mzsh_brew_plugin_files[$mzsh_brew_index]}" || {
    unset mzsh_module_directory mzsh_omz_root mzsh_user_plugins mzsh_requested_plugins mzsh_available_plugins mzsh_seen_plugins mzsh_plugin mzsh_custom_plugins mzsh_custom_themes
    unset mzsh_brew_plugin_names mzsh_brew_plugin_files mzsh_brew_syntax_file mzsh_brew_theme_file mzsh_brew_candidate mzsh_brew_index
    unset -f _mzsh_brew_zsh_plugin_file 2>/dev/null || true
    return 1
  }
  MZSH_HOMEBREW_ZSH_PLUGINS+=("${mzsh_brew_plugin_names[$mzsh_brew_index]}")
done

if [[ -n "$mzsh_brew_syntax_file" ]]; then
  typeset mzsh_brew_hl_dir="${MZSH_HOMEBREW_EFFECTIVE_PREFIX}/share/zsh-syntax-highlighting/highlighters"
  if [[ -d "$mzsh_brew_hl_dir" ]]; then
    export ZSH_HIGHLIGHT_HIGHLIGHTERS_DIR="$mzsh_brew_hl_dir"
  fi
  unset mzsh_brew_hl_dir
  source "$mzsh_brew_syntax_file" || {
    unset mzsh_module_directory mzsh_omz_root mzsh_user_plugins mzsh_requested_plugins mzsh_available_plugins mzsh_seen_plugins mzsh_plugin mzsh_custom_plugins mzsh_custom_themes
    unset mzsh_brew_plugin_names mzsh_brew_plugin_files mzsh_brew_syntax_file mzsh_brew_theme_file mzsh_brew_candidate mzsh_brew_index
    unset -f _mzsh_brew_zsh_plugin_file 2>/dev/null || true
    return 1
  }
  MZSH_HOMEBREW_ZSH_PLUGINS+=("zsh-syntax-highlighting")
fi

if [[ -n "$mzsh_brew_theme_file" ]]; then
  source "$mzsh_brew_theme_file" || {
    unset mzsh_module_directory mzsh_omz_root mzsh_user_plugins mzsh_requested_plugins mzsh_available_plugins mzsh_seen_plugins mzsh_plugin mzsh_custom_plugins mzsh_custom_themes
    unset mzsh_brew_plugin_names mzsh_brew_plugin_files mzsh_brew_syntax_file mzsh_brew_theme_file mzsh_brew_candidate mzsh_brew_index
    unset -f _mzsh_brew_zsh_plugin_file 2>/dev/null || true
    return 1
  }
  MZSH_HOMEBREW_ZSH_THEME="powerlevel10k"
fi

if [[ -r "$HOME/.p10k.zsh" ]]; then
  source "$HOME/.p10k.zsh"
fi

typeset -g MZSH_OH_MY_ZSH_LOADED=1
unset mzsh_module_directory mzsh_omz_root mzsh_user_plugins mzsh_requested_plugins mzsh_available_plugins mzsh_seen_plugins mzsh_plugin mzsh_custom_plugins mzsh_custom_themes
unset mzsh_brew_plugin_names mzsh_brew_plugin_files mzsh_brew_syntax_file mzsh_brew_theme_file mzsh_brew_candidate mzsh_brew_index
unset -f _mzsh_brew_zsh_plugin_file 2>/dev/null || true

return 0
