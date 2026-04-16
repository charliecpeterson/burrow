# Burrow

A lightweight, AI-aware terminal emulator for sysadmins.

Burrow is built for people who live in the terminal — especially over SSH.
It does a few things well and delegates everything else to tools that already exist.

## What it does

- **Terminal emulator** — Tauri + xterm.js, fast, native, no Electron
- **Command markers** — visual indicators in the gutter for every command (grey/green/red). Click to copy command, output, or both. Works over SSH.
- **SSH-aware** — shell integration is automatically injected into remote sessions via base64 bootstrap. No permanent files on the remote. No installation required on the remote.
- **AI panel** — a side panel that runs `claude`, `opencode`, or `codex` as a subprocess. No custom agent code. Shift+Click any command marker to add its output as AI context.
- **`?` function** — quick one-shot AI queries from the shell: `? why is swap full`, `journalctl | ? summarize errors`
- **Task system** — saved diagnostic scripts with AI analysis: `burrow doctor`, `burrow jobcheck`
- **File preview** — `aiterm_render file.md` opens a preview window. Works over SSH.
- **`burrow_push`** — deploy shell integration to a remote in one command

## What it doesn't do

- No custom AI agent/tool-calling (Claude Code handles that)
- No autocomplete (separate future project)
- No Python/R REPL markers (fragile, not worth it)
- No MCP management UI (edit `~/.config/burrow/mcp.json`)
- No session save/restore (shell history is enough)

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/charliecpeterson/burrow/main/install.sh | bash
```

Or download the `.dmg` / `.AppImage` directly from [Releases](https://github.com/charliecpeterson/burrow/releases).

**Requirements:** An AI CLI — `claude` (recommended), `opencode`, or `codex`.

### Build from source

```bash
git clone https://github.com/charliecpeterson/burrow
cd burrow
npm ci
npm run tauri build
```

Requires Node.js 20+ and Rust stable.

## AI backends

Burrow uses your existing AI CLI. Install one:

```bash
# Claude Code (Anthropic) — recommended
npm install -g @anthropic-ai/claude-code
claude login

# opencode
# See https://opencode.ai

# Codex (OpenAI)
npm install -g @openai/codex
```

Burrow auto-detects whichever is installed. To switch, set `"active"` in `~/.config/burrow/models.json` (Linux) or `~/Library/Application Support/burrow/models.json` (macOS).

## Shell integration (outside Burrow)

To use `?` and `burrow` commands in any terminal:

```bash
# macOS — add to ~/.zshrc or ~/.bash_profile
[ -f "$HOME/Library/Application Support/burrow/scripts/burrow.bash" ] && \
  source "$HOME/Library/Application Support/burrow/scripts/burrow.bash"

# Linux — add to ~/.bashrc or ~/.zshrc
[ -f "${XDG_CONFIG_HOME:-$HOME/.config}/burrow/scripts/burrow.bash" ] && \
  source "${XDG_CONFIG_HOME:-$HOME/.config}/burrow/scripts/burrow.bash"
```

The install script adds this automatically. On a fresh install you just need to restart your shell.

Then:

```bash
? why is the load average so high
? check disk usage on /scratch
dmesg | tail -50 | ? what do these kernel messages mean
cat /var/log/nginx/error.log | ? summarize the errors

burrow doctor        # system health check
burrow jobcheck      # SLURM job analysis
burrow tasks         # list all tasks
```

## SSH workflow

Burrow automatically wraps `ssh` to inject shell integration into remote sessions:

```bash
ssh user@remote-server
# markers now work on the remote
# ? function is available on the remote
```

To bypass: `\ssh user@host` or `command ssh user@host`

To deploy integration manually (for machines you ssh to often):

```bash
burrow_push user@remote-server
# copies shell scripts, adds source line to remote ~/.bashrc
```

## Per-machine instructions

Edit `~/.config/burrow/instructions.md` to give the AI context about the current machine:

```markdown
# Cluster: Hoffman2 (UCLA)
Scheduler: SLURM. Partitions: shared (CPU), gpu (GPU).
Home: /u/username  Scratch: /scratch/username (purged after 14 days)
No sudo. Software: module load <name>
```

This file is injected as context into every AI session and `?` query.

## Tasks

Tasks are markdown files in `~/.config/burrow/tasks/`. They run commands silently,
collect the output, and send it to the AI with a prompt.

```markdown
---
description: Check GPU memory and utilization
auto_run:
  - nvidia-smi
  - nvidia-smi --query-gpu=name,memory.used,memory.total --format=csv,noheader
---
Analyze GPU utilization. Flag any GPUs with issues.
```

```bash
burrow gpucheck    # runs auto_run commands, sends output + prompt to AI
```

Built-in tasks: `doctor` (system health), `jobcheck` (SLURM).

## MCP servers

MCP is handled by your AI CLI. Configure in `~/.config/burrow/mcp.json`:

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "ghp_..." }
    }
  }
}
```

Burrow passes this config to `claude`/`opencode` automatically.

## File preview

```bash
aiterm_render README.md       # markdown
aiterm_render report.pdf      # PDF
aiterm_render config.json     # JSON tree
aiterm_render diagram.png     # image

# Over SSH — works automatically
ssh prod-server
aiterm_render /var/log/app/error.log
```

## Config

All config lives in `~/.config/burrow/`:

```
settings.json       appearance, font, active backend
models.json         AI backend definitions
instructions.md     per-machine AI context
tasks/              task files
mcp.json            MCP server config (passed to claude/opencode)
bash_init.sh        shell integration (auto-updated by app)
scripts/            burrow.bash, ssh_helper.sh
```

## Architecture

```
Tauri (Rust)     PTY management, file I/O, shell spawning
React + xterm.js terminal rendering, marker UI
bash_init.sh     OSC 133 sequences — local + SSH sessions
AI panel         spawns claude/opencode as subprocess, pipes I/O
Task system      markdown files with auto_run + AI prompt
aiterm_render    file preview via OSC 9999 base64 transfer
```

See [docs/DEV_GUIDE.md](docs/DEV_GUIDE.md) for architecture details.

## License

MIT
