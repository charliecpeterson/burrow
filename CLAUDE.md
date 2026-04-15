# Burrow — CLAUDE.md

Burrow is a lightweight AI-aware terminal emulator for sysadmins who live in the terminal,
especially over SSH. It is NOT trying to be a feature-complete IDE terminal. It does a few
things well and delegates everything else to existing tools.

## What Burrow is

- A Tauri + React + TypeScript terminal emulator
- With OSC 133 command markers (click to copy/highlight command blocks)
- SSH-aware: injects shell integration into remote sessions via base64 bootstrap
- An AI panel that spawns claude/opencode/codex as a subprocess — no custom agent code
- A task system (markdown files with auto_run commands) borrowed from sysai
- A file preview system (aiterm_render) that works over SSH via base64 transfer
- A `?` shell function for quick one-shot AI queries from anywhere

## What Burrow is NOT

- Not building its own AI agent/tool-calling system (Claude Code does that)
- Not building autocomplete (separate future project)
- Not building MCP server management UI (it's a JSON config file)
- Not building session save/restore (shell history handles that)
- Not building split pane drag-to-resize (basic splits only)
- Not building Python/R REPL markers (too fragile, not worth it)

## Architecture

```
Tauri (Rust)        — PTY management, file I/O, shell spawning
React + xterm.js    — terminal rendering, marker UI
bash_init.sh        — OSC 133 sequences, injected into local + remote shells
ssh_helper.sh       — base64 bootstrap for remote SSH sessions
AI panel            — spawns `claude`/`opencode`/`codex` as a subprocess
Task system         — ~/.config/burrow/tasks/*.md with YAML frontmatter
aiterm_render       — file preview over SSH via base64
```

## Key constraints

- The AI panel MUST NOT implement its own tool calling, streaming, or agent loop.
  It spawns a CLI process and pipes its I/O. That's it.
- The marker system must work for: local bash/zsh, ssh, sudo -i/sudo -s, docker exec.
  It does NOT need to work for Python/R REPLs — explicitly out of scope.
- All config lives in ~/.config/burrow/ — no hidden complexity.
- The SSH bootstrap must be stateless: base64 encoded, injected at session start,
  leaves no permanent files on the remote.

## OSC sequences used

- OSC 133 ; A — prompt start
- OSC 133 ; B — command start (after user types, before enter)
- OSC 133 ; C — output start
- OSC 133 ; D ; exit=N — command done with exit code
- OSC 1337 ; RemoteHost=user@host — SSH session label
- OSC 7 ; file://host/cwd — working directory tracking
- OSC 9999 ; burrow_render=<base64> — aiterm_render file transfer protocol

## Directory layout

```
burrow/
├── src-tauri/          Rust backend
│   └── src/
│       ├── main.rs     Tauri entry, PTY setup
│       ├── pty.rs      PTY read/write/resize
│       ├── shell.rs    shell detection, bootstrap injection
│       └── preview.rs  file read + base64 encode for aiterm_render
├── src/                React frontend
│   ├── terminal/
│   │   ├── Terminal.tsx      xterm.js component
│   │   ├── MarkerManager.ts  OSC 133 parsing + block tracking
│   │   └── MarkerUI.tsx      highlight overlay + action buttons
│   ├── ai/
│   │   └── AIPanel.tsx       panel UI + subprocess spawn/pipe logic
│   ├── preview/
│   │   └── PreviewWindow.tsx renders md/html/pdf/images
│   ├── config/
│   │   └── settings.ts       load/save ~/.config/burrow/settings.json
│   └── App.tsx
├── shell/
│   ├── bash_init.sh    OSC 133 integration (embedded in binary)
│   ├── ssh_helper.sh   SSH bootstrap function
│   └── burrow.bash     ? function + shell exports
├── tasks/              built-in tasks (doctor.md, etc.)
├── docs/
│   ├── USER_GUIDE.md
│   └── DEV_GUIDE.md
└── CLAUDE.md           (this file)
```

## Config files (all in ~/.config/burrow/)

```
settings.json       appearance, AI backend choice, font
models.json         AI backend configs (claude/opencode/codex + API keys)
instructions.md     per-machine system prompt injected into AI sessions
tasks/              user task files
mcp.json            MCP server list — passed through to claude/opencode
```

## AI backends

Burrow supports multiple AI CLI backends. Each is just a subprocess:

```json
{
  "backends": [
    {
      "name": "claude",
      "command": "claude",
      "args": ["--system-prompt-file", "~/.config/burrow/instructions.md"],
      "mcp_config": "~/.config/burrow/mcp.json"
    },
    {
      "name": "opencode",
      "command": "opencode",
      "args": []
    }
  ],
  "active": "claude"
}
```

## Task file format (from sysai)

```markdown
---
description: Check GPU memory and utilization
model: claude-sonnet
auto_run:
  - nvidia-smi 2>/dev/null || echo "No NVIDIA GPU"
  - df -h
---
Analyze GPU utilization. Flag any issues.
```

## Shell integration marker states

Markers appear in the gutter left of each command block:
- Grey  — running
- Green — exit 0
- Red   — non-zero exit

Shift+Click a marker:
- Copy command only
- Copy output only
- Copy command + output
- Add to AI context (appends to active AI panel session)
- Show timing

## SSH bootstrap flow

1. User runs `ssh user@host` (aliased to `burrow_ssh` by shell integration)
2. `burrow_ssh` base64-encodes bash_init.sh
3. Connects via ssh, injects: `eval "$(echo BASE64 | base64 -d)"` into the remote shell
4. Remote shell sources bash_init.sh, sets up OSC sequences
5. Terminal receives OSC 1337;RemoteHost and updates label to "🔒 user@host"
6. Markers work on remote. No files left on remote after session ends.

## sudo/docker bootstrap

Similar to SSH but simpler — bash_init.sh is already on the local machine,
so we just need the new shell to source it:

```bash
# sudo
sudo_wrapper() {
  if [[ "$1" == "-i" || "$1" == "-s" ]]; then
    command sudo "$@" --rcfile ~/.config/burrow/bash_init.sh
  else
    command sudo "$@"
  fi
}

# docker
docker_wrapper() {
  # inject via docker exec if interactive
  ...
}
```

## What to work on first (priority order)

1. Tauri PTY + xterm.js rendering (foundation, nothing else works without it)
2. OSC 133 MarkerManager — parsing sequences, tracking blocks
3. MarkerUI — highlight overlay, copy buttons
4. bash_init.sh + burrow.bash shell integration
5. SSH bootstrap (ssh_helper.sh + Rust injection)
6. AI panel — subprocess spawn + pipe I/O
7. settings.json + models.json config system
8. Task system
9. aiterm_render / PreviewWindow
10. sudo/docker bootstrap

## Development commands

Always use `conda run -n myburrow` to run, install, or test — never activate the env manually.

```bash
conda run -n myburrow npm run tauri dev     # dev mode
conda run -n myburrow npm run tauri build   # production build
conda run -n myburrow npm test              # unit tests
conda run -n myburrow npm install           # install dependencies
```

## Dependencies (keep minimal)

Frontend:
- @xterm/xterm + @xterm/addon-fit + @xterm/addon-web-links
- react + react-dom
- @tauri-apps/api
- vite + typescript

Rust:
- tauri
- portable-pty  (PTY management)
- base64
- serde + serde_json
- tokio

Do NOT add:
- Any AI SDK (openai, anthropic, etc.) — we spawn CLIs, not call APIs directly
- Electron or any non-Tauri desktop framework
- Heavy UI component libraries (keep CSS minimal)
- Embedding/vector libraries
