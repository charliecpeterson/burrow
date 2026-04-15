#!/usr/bin/env bash
# shell/burrow.bash
# Source this in your ~/.bashrc or ~/.zshrc for the ? function outside Burrow.
# Inside Burrow, bash_init.sh already includes this.
#
# Add to ~/.bashrc:
#   [ -f ~/.config/burrow/scripts/burrow.bash ] && source ~/.config/burrow/scripts/burrow.bash

# ── ? — quick one-shot AI query ───────────────────────────────────────────────
# Usage:
#   ? why is the load average high
#   ? check disk on /scratch
#   dmesg | tail | ? what do these messages mean
#   cat error.log | ? summarize the errors
#   ? -y fix my nginx config   # -y = auto-approve all tool calls (claude only)

'?'() {
  local auto_approve=false
  local args=()

  # Parse flags
  for arg in "$@"; do
    if [[ "$arg" == "-y" ]]; then
      auto_approve=true
    else
      args+=("$arg")
    fi
  done

  local query="${args[*]}"
  local config_dir="${BURROW_CONFIG_DIR:-${HOME}/.config/burrow}"

  # ── Detect AI backend ──────────────────────────────────────────────────────
  local backend=""
  local backend_cmd=()

  if command -v claude &>/dev/null; then
    backend="claude"
    if $auto_approve; then
      backend_cmd=(claude --print --dangerously-skip-permissions)
    else
      backend_cmd=(claude --print)
    fi
  elif command -v opencode &>/dev/null; then
    backend="opencode"
    backend_cmd=(opencode)
  elif command -v codex &>/dev/null; then
    backend="codex"
    backend_cmd=(codex)
  else
    echo "burrow: no AI backend found." >&2
    echo "Install one of: claude (npm i -g @anthropic-ai/claude-code)" >&2
    echo "                opencode (https://opencode.ai)" >&2
    echo "                codex (npm i -g @openai/codex)" >&2
    return 1
  fi

  # ── Build context ──────────────────────────────────────────────────────────
  local context=""
  context+="Hostname: $(hostname -f 2>/dev/null || hostname)\n"
  context+="User: $(whoami)\n"
  context+="CWD: $(pwd)\n"
  context+="OS: $(uname -s) $(uname -r 2>/dev/null)\n"
  context+="Shell: ${SHELL}\n"

  # SSH context
  if [[ -n "$SSH_CONNECTION" ]]; then
    context+="SSH connection: ${SSH_CONNECTION}\n"
  fi

  # SLURM context (HPC)
  if [[ -n "$SLURM_JOB_ID" ]]; then
    context+="SLURM job: ${SLURM_JOB_ID} on ${SLURM_NODELIST}\n"
    context+="SLURM partition: ${SLURM_JOB_PARTITION}\n"
  fi

  # Container detection
  if [[ -f "/.dockerenv" ]]; then
    context+="Running in: Docker container\n"
  elif [[ -n "$SINGULARITY_CONTAINER" || -n "$APPTAINER_CONTAINER" ]]; then
    context+="Running in: Singularity/Apptainer container\n"
  fi

  # sudo context
  if [[ -n "$SUDO_USER" ]]; then
    context+="Elevated from: ${SUDO_USER}\n"
  fi

  # ── Load instructions.md ───────────────────────────────────────────────────
  local instructions=""
  if [[ -f "${config_dir}/instructions.md" ]]; then
    instructions=$(cat "${config_dir}/instructions.md")
  fi

  # ── Build system prompt ────────────────────────────────────────────────────
  local system_prompt="You are a terminal AI assistant helping a sysadmin.
You are running inside their active terminal session — local or over SSH.
Be concise and direct. Prefer shell commands and concrete answers over explanations.
When suggesting commands, consider the current machine context.

${instructions:+## Machine Instructions\n\n${instructions}\n\n}## Current Context\n\n${context}"

  # ── Handle piped stdin ─────────────────────────────────────────────────────
  local stdin_content=""
  if [[ ! -t 0 ]]; then
    stdin_content=$(cat)
    if [[ -n "$stdin_content" ]]; then
      query="${query}\n\nStdin:\n\`\`\`\n${stdin_content}\n\`\`\`"
    fi
  fi

  # ── Check for ERR trap context (last failed command) ──────────────────────
  if [[ -n "$BURROW_LAST_CMD" && -z "$stdin_content" ]]; then
    query="The last command failed:\n\`\`\`\n$ ${BURROW_LAST_CMD}\nExit code: ${BURROW_LAST_EXIT}\n\`\`\`\n\n${query}"
    # Clear after use
    unset BURROW_LAST_CMD BURROW_LAST_EXIT
  fi

  # ── Dispatch ───────────────────────────────────────────────────────────────
  case "$backend" in
    claude)
      printf '%s' "$query" | "${backend_cmd[@]}" \
        --system-prompt "$system_prompt" \
        2>/dev/null \
      || printf '%s' "$query" | claude --print
      ;;
    opencode|codex)
      printf '%s' "$query" | "${backend_cmd[@]}"
      ;;
  esac
}

export -f '?' 2>/dev/null || true

# ── ERR trap — capture last failed command ────────────────────────────────────
# Stores the failed command so ? can reference it automatically.
# Only set if not already set (don't override user's existing trap).

if [[ -z "$(trap -p ERR 2>/dev/null)" ]]; then
  trap 'export BURROW_LAST_CMD="$BASH_COMMAND"; export BURROW_LAST_EXIT="$?"' ERR
fi

# ── burrow task runner (standalone, outside the app) ─────────────────────────
# Usage: burrow doctor
#        burrow jobcheck
#        burrow tasks          (list available tasks)

burrow() {
  local subcmd="${1:-}"
  local config_dir="${BURROW_CONFIG_DIR:-${HOME}/.config/burrow}"

  case "$subcmd" in
    tasks|"")
      echo "Available tasks:"
      for f in "${config_dir}/tasks/"*.md; do
        [[ -f "$f" ]] || continue
        local name description
        name=$(basename "$f" .md)
        description=$(grep '^description:' "$f" | head -1 | sed 's/description: *//')
        printf "  %-20s %s\n" "$name" "${description:-}"
      done
      ;;
    *)
      local task_file="${config_dir}/tasks/${subcmd}.md"
      if [[ ! -f "$task_file" ]]; then
        echo "burrow: task '${subcmd}' not found. Run 'burrow tasks' to list." >&2
        return 1
      fi

      # Extract and run auto_run commands
      local in_auto_run=false
      local outputs=""
      while IFS= read -r line; do
        if [[ "$line" == "auto_run:" ]]; then
          in_auto_run=true
          continue
        fi
        if $in_auto_run && [[ "$line" =~ ^[[:space:]]*-[[:space:]](.+) ]]; then
          local cmd="${BASH_REMATCH[1]}"
          local out
          out=$(eval "$cmd" 2>&1)
          outputs+="$ ${cmd}\n${out}\n\n"
        elif $in_auto_run && [[ ! "$line" =~ ^[[:space:]]*- ]] && [[ -n "$line" ]] && [[ "${line:0:1}" != " " ]]; then
          in_auto_run=false
        fi
      done < <(sed -n '/^---$/,/^---$/p' "$task_file" | tail -n +2 | head -n -1)

      # Extract prompt body (after second ---)
      local prompt
      prompt=$(awk '/^---$/{n++; if(n==2){found=1; next}} found{print}' "$task_file")

      # Build query
      local query=""
      if [[ -n "$outputs" ]]; then
        query="Command output:\n\`\`\`\n${outputs}\`\`\`\n\n${prompt}"
      else
        query="$prompt"
      fi

      # Send to AI
      printf '%s' "$query" | '?'
      ;;
  esac
}

export -f burrow 2>/dev/null || true
