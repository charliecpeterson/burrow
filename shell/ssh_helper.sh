#!/usr/bin/env bash
# shell/ssh_helper.sh
# SSH bootstrap helper. Included by bash_init.sh.
# Separated here for clarity and independent testing.
#
# The bootstrap approach:
#   1. base64-encode bash_init.sh locally
#   2. Connect via ssh with a RemoteCommand that decodes + sources it
#   3. No permanent files left on the remote
#   4. Falls back to plain ssh on any failure

# This file is sourced by bash_init.sh — functions defined here
# are available in the shell alongside the rest of Burrow integration.

# Test the SSH bootstrap without connecting (for debugging)
burrow_ssh_test() {
  local init_script="${HOME}/.config/burrow/bash_init.sh"
  if [[ ! -f "$init_script" ]]; then
    echo "ERROR: bash_init.sh not found at ${init_script}" >&2
    return 1
  fi

  echo "✓ bash_init.sh found ($(wc -l < "$init_script") lines)"

  # Test base64 encoding
  local b64
  b64=$(base64 < "$init_script" 2>/dev/null) || {
    echo "ERROR: base64 encoding failed" >&2
    return 1
  }
  echo "✓ base64 encoding works (${#b64} chars)"

  # Test decoding round-trip
  local decoded
  decoded=$(echo "$b64" | base64 -d 2>/dev/null) || {
    echo "ERROR: base64 decoding failed" >&2
    return 1
  }

  local original
  original=$(cat "$init_script")
  if [[ "$decoded" == "$original" ]]; then
    echo "✓ Round-trip encode/decode successful"
  else
    echo "ERROR: Decoded content doesn't match original" >&2
    return 1
  fi

  echo "✓ SSH integration is ready"
  echo ""
  echo "Use: ssh user@host  (aliased to burrow_ssh automatically)"
  echo "     \\ssh user@host  (bypass integration, plain ssh)"
  echo "     command ssh user@host  (also bypasses)"
}

# Deploy burrow to a remote host (sysai's 'push' concept)
# Usage: burrow_push user@host
burrow_push() {
  local target="${1:-}"
  if [[ -z "$target" ]]; then
    echo "Usage: burrow_push user@host" >&2
    return 1
  fi

  local config_dir="${HOME}/.config/burrow"

  echo "Pushing Burrow shell integration to ${target}..."

  # Create remote config dir
  command ssh "$target" "mkdir -p ~/.config/burrow/tasks ~/.config/burrow/scripts" || {
    echo "ERROR: Could not connect to ${target}" >&2
    return 1
  }

  # Copy shell scripts
  scp "${config_dir}/bash_init.sh" "${target}:~/.config/burrow/bash_init.sh" && \
  scp "${config_dir}/scripts/burrow.bash" "${target}:~/.config/burrow/scripts/burrow.bash" && \
  scp "${config_dir}/scripts/ssh_helper.sh" "${target}:~/.config/burrow/scripts/ssh_helper.sh" || {
    echo "ERROR: File transfer failed" >&2
    return 1
  }

  # Copy built-in tasks
  for task in "${config_dir}/tasks/"*.md; do
    [[ -f "$task" ]] || continue
    scp "$task" "${target}:~/.config/burrow/tasks/$(basename "$task")" 2>/dev/null || true
  done

  # Add source line to remote .bashrc if not present
  command ssh "$target" '
    line="[ -f ~/.config/burrow/scripts/burrow.bash ] && source ~/.config/burrow/scripts/burrow.bash"
    grep -qF "$line" ~/.bashrc 2>/dev/null || echo "$line" >> ~/.bashrc
    echo "Added to ~/.bashrc"
  '

  # Try to install an AI backend if none present
  command ssh "$target" '
    if ! command -v claude &>/dev/null && ! command -v opencode &>/dev/null; then
      echo ""
      echo "Note: No AI backend found on remote."
      echo "Install one to use ? on this machine:"
      echo "  npm install -g @anthropic-ai/claude-code"
      echo "  (or opencode, codex)"
    else
      echo "AI backend: OK"
    fi
  '

  echo ""
  echo "✓ Burrow deployed to ${target}"
  echo "  Run: ssh ${target}  (then reload shell with: source ~/.bashrc)"
}

export -f burrow_push 2>/dev/null || true
