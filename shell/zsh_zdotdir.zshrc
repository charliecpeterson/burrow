#!/usr/bin/env zsh
# Placed at $ZDOTDIR/.zshrc by Burrow on startup.
# Loaded instead of ~/.zshrc when Burrow sets ZDOTDIR=<burrow-config-dir>.
#
# 1. Sources Burrow shell integration (bash_init.sh handles $ZSH_VERSION).
# 2. Chains to the user's real ~/.zshrc so their config is preserved.

# Source burrow integration — bash_init.sh checks $ZSH_VERSION and sets up
# zsh-specific hooks (precmd/preexec via add-zsh-hook).
builtin source "${ZDOTDIR}/bash_init.sh" 2>/dev/null

# Restore ZDOTDIR so nested zsh invocations work normally, then chain
# to the user's real .zshrc so their prompt/aliases/plugins load.
unset ZDOTDIR
[[ -f "${HOME}/.zshrc" ]] && builtin source "${HOME}/.zshrc"
