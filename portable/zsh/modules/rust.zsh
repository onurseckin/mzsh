if [[ -n ${MZSH_HOMEBREW_EFFECTIVE_PREFIX:-} && -d "$MZSH_HOMEBREW_EFFECTIVE_PREFIX/opt/rustup/bin" ]]; then
  mzsh_path_add_homebrew "$MZSH_HOMEBREW_EFFECTIVE_PREFIX/opt/rustup/bin"
fi
typeset mzsh_cargo_home="${CARGO_HOME:-$HOME/.cargo}"
mzsh_path_add_application "$mzsh_cargo_home/bin"
unset mzsh_cargo_home
return 0
