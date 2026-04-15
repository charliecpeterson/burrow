# Changelog

## v0.1.0 — initial release

- Tauri + xterm.js terminal emulator
- OSC 133 command markers (click to copy/highlight command blocks)
- SSH-aware: shell integration injected into remote sessions via base64 bootstrap
- AI panel: spawns `claude`, `opencode`, or `codex` as a subprocess
- `?` shell function for quick one-shot AI queries
- Task system: markdown task files with `auto_run` commands
- File preview: `aiterm_render` — works over SSH via OSC 9999 base64 transfer
- `burrow_push` — deploy shell integration to a remote in one command
- `burrow_sudo` — markers survive `sudo -i` / `sudo -s`
- `burrow_docker` — markers in interactive `docker exec -it` / `docker run -it`
