# Burrow — Developer Guide

## Architecture overview

Burrow is a Tauri v2 application: Rust backend + React/TypeScript frontend.

```
┌─────────────────────────────────────────────────────────┐
│  Tauri app (native window)                              │
│                                                         │
│  ┌──────────────────────┐  ┌─────────────────────────┐ │
│  │  React frontend      │  │  AI Panel               │ │
│  │                      │  │                         │ │
│  │  Terminal.tsx        │  │  spawns subprocess:     │ │
│  │  ├─ xterm.js         │  │  claude --print ...     │ │
│  │  └─ MarkerManager    │  │  opencode ...           │ │
│  │     ├─ OSC 133 parse │  │                         │ │
│  │     └─ block tracker │  │  streams stdout/stderr  │ │
│  │                      │  │  no custom tool calling │ │
│  │  MarkerUI.tsx        │  └─────────────────────────┘ │
│  │  ├─ gutter dots      │                              │
│  │  └─ copy/AI buttons  │  PreviewWindow.tsx           │
│  └──────────────────────┘  └─ renders b64 file data    │
│                                                         │
│  ┌─────────────────────────────────────────────────────┐│
│  │  Rust (src-tauri/src/)                              ││
│  │  ├─ pty.rs      PTY create/read/write/resize        ││
│  │  ├─ shell.rs    write bash_init.sh to config dir    ││
│  │  ├─ preview.rs  read files + base64 encode          ││
│  │  └─ config.rs   settings.json / models.json I/O     ││
│  └─────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────┘
          │ IPC (invoke/emit)
          ▼
┌─────────────────────┐
│  Shell environment  │
│  bash_init.sh       │ ← sourced by every shell (local + SSH)
│  ├─ OSC 133 hooks   │
│  ├─ burrow_ssh()    │ ← wraps ssh with base64 bootstrap
│  ├─ burrow_sudo()   │ ← wraps sudo -i/-s
│  ├─ burrow_docker() │ ← wraps docker exec/run -it
│  ├─ aiterm_render() │ ← sends OSC 9999 with b64 file
│  └─ ?()             │ ← one-shot AI query
└─────────────────────┘
```

## Key design decisions

### No custom AI agent
The AI panel spawns `claude --print` / `opencode` / `codex` as a subprocess
and pipes stdout/stderr. Zero custom tool-calling, streaming, or model management.
When Claude Code improves, Burrow gets the improvement for free.

stderr from the subprocess is surfaced in the AI panel as a dimmed sidebar note,
so tool-use progress and warnings are visible without cluttering the response.

### OSC 133 for markers
OSC 133 is a widely-supported shell integration protocol (also used by iTerm2,
kitty, VS Code terminal, WezTerm). Implementation:
- `A` — prompt start (renders gutter marker)
- `B` — command start (user pressed enter)
- `C` — output start (shell executing)
- `D;exit=N` — done (updates marker color, records timing)

`MarkerManager.ts` is a real state machine, not a regex. It handles OSC sequences
split across PTY data chunks — the hard edge case most implementations miss.

### SSH bootstrap
`burrow_ssh()` in `bash_init.sh` intercepts ssh calls and injects shell integration
via base64. The injection uses `ssh -o RemoteCommand=` with `RequestTTY=yes`.
Stateless — nothing written to the remote permanently.
Falls back to plain `ssh` on any failure.

### OSC 9999 for file preview
`aiterm_render` sends file content as:
```
ESC ] 9999 ; burrow_render=filename;ext;base64data BEL
```
`MarkerManager` parses this and emits a `render` event. Works over SSH because
OSC sequences pass through the terminal connection transparently.

## File layout

```
burrow/
├── src-tauri/
│   ├── capabilities/
│   │   └── default.json    shell plugin scope (which commands can be spawned)
│   └── src/
│       ├── main.rs         Tauri entry
│       ├── lib.rs          plugin setup, invoke_handler registration
│       ├── pty.rs          PTY sessions (Arc<Mutex<HashMap<session_id, PtySession>>>)
│       ├── shell.rs        writes bash_init.sh from include_str! on every startup
│       ├── preview.rs      read_file_b64, detect_file_type
│       └── config.rs       settings.json / models.json I/O, config dir init
├── src/
│   ├── main.tsx            React entry
│   ├── App.tsx             tab management, layout, state wiring
│   ├── styles.css          all CSS (no component libraries)
│   ├── terminal/
│   │   ├── Terminal.tsx          xterm.js + PTY Tauri bridge
│   │   ├── MarkerManager.ts      OSC parser + block tracker
│   │   ├── MarkerManager.test.ts unit tests (21 tests)
│   │   └── MarkerUI.tsx          gutter dots + context menu
│   ├── ai/
│   │   └── AIPanel.tsx           subprocess spawn + I/O pipe + stderr display
│   ├── preview/
│   │   └── PreviewWindow.tsx     b64 decode + render (marked.js for markdown)
│   ├── tasks/
│   │   ├── TaskPanel.tsx         task browser UI
│   │   └── taskRunner.ts         YAML frontmatter parse + auto_run execution
│   └── config/
│       └── settings.ts           typed wrappers for Tauri invoke
├── shell/
│   ├── bash_init.sh    embedded in binary via include_str!, written on startup
│   ├── ssh_helper.sh   burrow_push, burrow_ssh_test
│   └── burrow.bash     ? function + burrow command for standalone use
├── tasks/
│   ├── doctor.md       built-in: system health check
│   └── jobcheck.md     built-in: SLURM analysis
└── .github/workflows/
    ├── release.yml             builds + signs + publishes on version tag
    └── macos-signing-check.yml manual workflow to verify signing secrets
```

## Development setup

```bash
# Prerequisites (macOS)
brew install node rustup
rustup-init

# Clone
git clone https://github.com/charliecpeterson/burrow
cd burrow
npm ci

# Dev mode (hot reload — Vite + Tauri watch)
npm run tauri dev

# Production build
npm run tauri build

# Tests (21 MarkerManager unit tests)
npm run test:run
```

## Adding a new AI backend

Edit the models config (path is OS-dependent):
- **macOS**: `~/Library/Application Support/burrow/models.json`
- **Linux**: `~/.config/burrow/models.json`
```json
{
  "backends": [
    {
      "name": "claude",
      "command": "claude",
      "args": ["--system-prompt-file", "~/.config/burrow/instructions.md"]
    }
  ],
  "active": "claude"
}
```

Then add the command to the shell plugin scope in `src-tauri/capabilities/default.json`:
```json
{ "name": "mybackend", "cmd": "mybackend", "args": true, "sidecar": false }
```

## Manual smoke test checklist

```
1. Open app — terminal renders, prompt appears
2. Run `ls -la` — green dot appears in gutter
3. Run `false` — red dot appears
4. Click green dot — action bar appears (Copy Command / Copy Output / Copy All / Add to AI)
5. Shift+click dot — context menu with timing + cwd
6. "Add to AI" → AI panel opens with block in context
7. SSH to a remote — tab label shows 🔒 user@host, markers work on remote
8. `aiterm_render /etc/os-release` on remote — preview window opens
9. `? what is the load average` — AI panel responds
10. `burrow doctor` — task runs, AI analysis appears
11. Ctrl+B — AI panel toggles
12. Ctrl+T — new tab opens
```

## Known limitations

- **Marker row drift** — if terminal scrollback wraps (>10k lines scrolled), absolute
  row numbers can drift. Track relative to buffer viewport if this becomes an issue.
- **SSH RemoteCommand** — some hardened SSH configs (`ForceCommand` in sshd_config)
  block the RemoteCommand injection. Fallback is plain ssh. Test with `burrow_ssh_test`.
- **Multi-turn context** — conversation history is injected into each `--print` call
  (last 6 messages). Each turn spawns a fresh process. Works well for Q&A; for long
  debugging sessions the startup latency adds up.
- **Docker bootstrap** — finds the container name heuristically; may miss edge cases
  with complex `docker run` flag combinations.
- **Split panes** — not implemented. Basic horizontal split is a future addition.
- **Terminal search** — `@xterm/addon-search` is in deps but not wired up yet.
- **Settings UI** — settings require editing `~/.config/burrow/settings.json` directly.

## Common issues

**Markers not appearing**
Check `bash_init.sh` is being sourced: `echo $BURROW_TERMINAL` should print `1`.

**SSH bootstrap failing**
Test with `burrow_ssh_test user@host`. Check remote allows `RemoteCommand` in sshd config.
Some systems set `ForceCommand` in `/etc/ssh/sshd_config` which overrides RemoteCommand.

**AI panel shows error**
Run `claude --version` in the terminal to verify it's in PATH.
Check `src-tauri/capabilities/default.json` includes the command.

**Preview not opening**
Run `aiterm_render /etc/os-release` and check terminal output for OSC 9999 sequence.
In the app, check the browser console (Tauri dev mode: right-click → Inspect).
