#!/usr/bin/env zsh
# Placed at $ZDOTDIR/.zshenv by Burrow on startup.
# .zshenv is sourced for every zsh (interactive and non-interactive).
# We just chain to the user's real ~/.zshenv so PATH and env vars survive.

[[ -n "${HOME}" && -f "${HOME}/.zshenv" ]] && builtin source "${HOME}/.zshenv"
