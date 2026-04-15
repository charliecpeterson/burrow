#!/usr/bin/env bash
# ~/.config/burrow/bash_init.sh
# Burrow shell integration — OSC 133 command markers
# Sourced by Burrow on local sessions. Injected via base64 into SSH sessions.
# Must be POSIX-compatible enough to work on bash 3.x+ and zsh.
# Do NOT use bash 4+ features here.

# Skip if not in an interactive session
[[ $- != *i* ]] && return

# ── OSC helpers ────────────────────────────────────────────────────────────────

# Send an OSC sequence. Uses \e]...\a format (compatible everywhere).
_burrow_osc() {
    printf '\e]%s\a' "$1"
}

# OSC 133 A — prompt start
_burrow_prompt_start() {
    _burrow_osc "133;A"
}

# OSC 133 B — command start (user is typing)
_burrow_command_start() {
    _burrow_osc "133;B"
}

# OSC 133 C — output start (command is running)
_burrow_output_start() {
    _burrow_osc "133;C"
}

# OSC 133 D — command done, with exit code
_burrow_command_done() {
    local exit_code=$?
    _burrow_osc "133;D;exit=${exit_code}"
    return $exit_code
}

# OSC 7 — report working directory (for cwd tracking)
_burrow_report_cwd() {
    local host
    host=$(hostname -f 2>/dev/null || hostname)
    _burrow_osc "7;file://${host}${PWD}"
}

# OSC 1337;RemoteHost — report SSH host for tab label
_burrow_report_remote() {
    if [[ -n "$SSH_CONNECTION" ]]; then
        local user host
        user=$(whoami)
        host=$(hostname -f 2>/dev/null || hostname)
        _burrow_osc "1337;RemoteHost=${user}@${host}"
    fi
}

# ── Bash integration ───────────────────────────────────────────────────────────

if [[ -n "$BASH_VERSION" ]]; then
    # PROMPT_COMMAND runs before each prompt
    _burrow_precmd() {
        _burrow_command_done  # sends D with exit code of last command
        _burrow_report_cwd
        _burrow_prompt_start  # sends A
    }

    # DEBUG trap runs before each command — sends B then C
    _burrow_preexec() {
        _burrow_command_start
        _burrow_output_start
    }

    # Install hooks without clobbering existing PROMPT_COMMAND
    if [[ -z "$PROMPT_COMMAND" ]]; then
        PROMPT_COMMAND="_burrow_precmd"
    else
        PROMPT_COMMAND="_burrow_precmd; $PROMPT_COMMAND"
    fi

    # Use DEBUG trap for preexec — only fire on actual commands, not empty enter
    _burrow_debug_trap() {
        if [[ "$BASH_COMMAND" != "_burrow_precmd"* ]]; then
            _burrow_preexec
        fi
    }
    trap '_burrow_debug_trap' DEBUG

    # Send initial remote host info
    _burrow_report_remote
fi

# ── Zsh integration ────────────────────────────────────────────────────────────

if [[ -n "$ZSH_VERSION" ]]; then
    autoload -Uz add-zsh-hook 2>/dev/null

    _burrow_precmd_zsh() {
        _burrow_command_done
        _burrow_report_cwd
        _burrow_prompt_start
    }

    _burrow_preexec_zsh() {
        _burrow_command_start
        _burrow_output_start
    }

    add-zsh-hook precmd _burrow_precmd_zsh
    add-zsh-hook preexec _burrow_preexec_zsh

    _burrow_report_remote
fi

# ── SSH wrapper ────────────────────────────────────────────────────────────────
# Intercepts `ssh` calls to inject shell integration into remote sessions.
# Falls back to plain ssh on any failure.

burrow_ssh() {
    local ssh_args=("$@")

    # Don't wrap non-interactive SSH (e.g. scp, rsync tunnels)
    local has_interactive=false
    for arg in "$@"; do
        [[ "$arg" == "-T" ]] && { command ssh "$@"; return; }
        [[ "$arg" == "-N" ]] && { command ssh "$@"; return; }
    done

    # Resolve config dir — Burrow sets BURROW_CONFIG_DIR at PTY launch.
    # Falls back to XDG path for use outside Burrow (e.g. sourced from .bashrc).
    local _burrow_config_dir="${BURROW_CONFIG_DIR:-${HOME}/.config/burrow}"

    # Read and base64-encode bash_init.sh
    local init_script="${_burrow_config_dir}/bash_init.sh"
    if [[ ! -f "$init_script" ]]; then
        command ssh "$@"
        return
    fi

    local b64_init
    b64_init=$(base64 < "$init_script" 2>/dev/null) || { command ssh "$@"; return; }

    # The bootstrap command injected into the remote shell.
    # It decodes bash_init.sh, sources it, then sources the user's rc file.
    local bootstrap
    bootstrap=$(cat <<'BOOTSTRAP'
__burrow_init() {
    local b64="__B64_PLACEHOLDER__"
    local tmpfile
    tmpfile=$(mktemp /tmp/.burrow_init.XXXXXX 2>/dev/null) || return 1
    echo "$b64" | base64 -d > "$tmpfile" 2>/dev/null || { rm -f "$tmpfile"; return 1; }
    # shellcheck source=/dev/null
    source "$tmpfile"
    rm -f "$tmpfile"
    # Source user rc to preserve their customizations
    if [[ -n "$BASH_VERSION" && -f ~/.bashrc ]]; then
        source ~/.bashrc 2>/dev/null
    elif [[ -n "$ZSH_VERSION" && -f ~/.zshrc ]]; then
        source ~/.zshrc 2>/dev/null
    fi
}
__burrow_init
unset -f __burrow_init
BOOTSTRAP
)
    # Replace placeholder with actual base64 content
    bootstrap="${bootstrap/__B64_PLACEHOLDER__/$b64_init}"

    # Connect with bootstrap injected via --rcfile (bash) or -c (zsh fallback)
    # The RemoteCommand trick: run bash with our init as rcfile
    command ssh \
        -o "RemoteCommand=bash --rcfile <(echo '${bootstrap}')" \
        -o "RequestTTY=yes" \
        "${ssh_args[@]}" \
        2>/dev/null \
    || command ssh "$@"  # fallback to plain ssh on any failure
}

# Replace ssh with our wrapper (bypass with \ssh or command ssh)
alias ssh='burrow_ssh'

# Export so it's available in scripts and subshells
export -f burrow_ssh 2>/dev/null || true

# ── sudo/su wrapper ────────────────────────────────────────────────────────────
# For interactive elevation, source bash_init.sh in the new shell.

burrow_sudo() {
    local first_non_flag=""
    local args=("$@")
    local _burrow_config_dir="${BURROW_CONFIG_DIR:-${HOME}/.config/burrow}"

    # Find first non-flag argument
    for arg in "$@"; do
        [[ "$arg" == -* ]] && continue
        first_non_flag="$arg"
        break
    done

    # Only wrap interactive shell invocations
    if [[ "$first_non_flag" == "-i" || "$first_non_flag" == "-s" || -z "$first_non_flag" ]]; then
        command sudo "$@" --rcfile "${_burrow_config_dir}/bash_init.sh" 2>/dev/null \
            || command sudo "$@"
    else
        command sudo "$@"
    fi
}

alias sudo='burrow_sudo'
export -f burrow_sudo 2>/dev/null || true

# ── docker/podman wrapper ──────────────────────────────────────────────────────
# Inject into interactive container shells.

burrow_docker() {
    local subcmd="$1"
    shift
    local _burrow_config_dir="${BURROW_CONFIG_DIR:-${HOME}/.config/burrow}"

    # Only intercept interactive exec/run sessions
    if [[ "$subcmd" == "exec" || "$subcmd" == "run" ]]; then
        local has_interactive=false
        local args=("$@")
        for arg in "${args[@]}"; do
            [[ "$arg" == "-it" || "$arg" == "-ti" ]] && has_interactive=true
            # Handle -i and -t as separate flags
            [[ "$arg" =~ ^-[a-zA-Z]*i[a-zA-Z]*$ ]] && has_interactive=true
        done

        if [[ "$has_interactive" == true ]]; then
            local init_script="${_burrow_config_dir}/bash_init.sh"
            if [[ -f "$init_script" ]]; then
                local b64_init
                b64_init=$(base64 < "$init_script" 2>/dev/null)
                if [[ -n "$b64_init" ]]; then
                    # Inject the bootstrap by prepending a bash -c that sources the init.
                    # We wrap the user's command (or the default shell) to source
                    # bash_init.sh before handing off.
                    local bootstrap_cmd
                    bootstrap_cmd="eval \"\$(echo '${b64_init}' | base64 -d 2>/dev/null)\"; exec bash"
                    if [[ "$subcmd" == "exec" ]]; then
                        # docker exec <flags> <container> bash -c '<bootstrap>'
                        # Find the container name (first non-flag arg) and insert after it
                        local new_args=()
                        local found_container=false
                        for arg in "${args[@]}"; do
                            if [[ "$found_container" == false && "$arg" != -* ]]; then
                                new_args+=("$arg")
                                found_container=true
                                new_args+=("bash" "-c" "$bootstrap_cmd")
                            else
                                new_args+=("$arg")
                            fi
                        done
                        command docker "$subcmd" "${new_args[@]}" 2>/dev/null \
                            || command docker "$subcmd" "$@"
                        return
                    elif [[ "$subcmd" == "run" ]]; then
                        # docker run <flags> <image> bash -c '<bootstrap>'
                        # Replace the command portion (everything after the image name)
                        # with our bootstrap. Find image name (first non-flag after flags).
                        local new_args=()
                        local found_image=false
                        for arg in "${args[@]}"; do
                            if [[ "$found_image" == false && "$arg" != -* && "$arg" != *=* ]]; then
                                new_args+=("$arg")
                                found_image=true
                                new_args+=("bash" "-c" "$bootstrap_cmd")
                                break
                            else
                                new_args+=("$arg")
                            fi
                        done
                        command docker "$subcmd" "${new_args[@]}" 2>/dev/null \
                            || command docker "$subcmd" "$@"
                        return
                    fi
                fi
            fi
        fi
    fi

    command docker "$subcmd" "$@"
}
# Only alias if docker is installed
command -v docker &>/dev/null && alias docker='burrow_docker'

# ── aiterm_render ──────────────────────────────────────────────────────────────
# Preview files locally or over SSH. Sends file content via OSC 9999.

aiterm_render() {
    local file="$1"
    if [[ -z "$file" ]]; then
        echo "Usage: aiterm_render <file>" >&2
        return 1
    fi

    if [[ ! -f "$file" ]]; then
        echo "File not found: $file" >&2
        return 1
    fi

    # Base64-encode the file and send via OSC 9999
    # Burrow's frontend listens for this sequence and opens the preview window
    local b64
    b64=$(base64 < "$file" 2>/dev/null) || { echo "Failed to encode file" >&2; return 1; }

    local filename
    filename=$(basename "$file")
    local ext="${filename##*.}"

    # Format: OSC 9999 ; burrow_render=<filename>;<ext>;<b64data>
    printf '\e]9999;burrow_render=%s;%s;%s\a' "$filename" "$ext" "$b64"
}

export -f aiterm_render 2>/dev/null || true

# ── ? function (from sysai) ────────────────────────────────────────────────────
# Quick one-shot AI query. Works inside and outside Burrow.
# Usage: ? why is the load average high
#        dmesg | tail | ? what do these kernel messages mean

'?'() {
    local query="$*"
    local config_dir="${BURROW_CONFIG_DIR:-${HOME}/.config/burrow}"
    local backend_cmd

    # Determine which AI CLI to use
    if command -v claude &>/dev/null; then
        backend_cmd="claude"
    elif command -v opencode &>/dev/null; then
        backend_cmd="opencode"
    elif command -v codex &>/dev/null; then
        backend_cmd="codex"
    else
        echo "burrow: no AI backend found. Install claude, opencode, or codex." >&2
        return 1
    fi

    # Build context: machine info
    local context
    context=$(cat <<EOF
Hostname: $(hostname)
User: $(whoami)
CWD: $(pwd)
OS: $(uname -s) $(uname -r)
Shell: $SHELL
EOF
)

    # Add SSH context if present
    if [[ -n "$SSH_CONNECTION" ]]; then
        context="${context}\nSSH: ${SSH_CONNECTION}"
    fi

    # Add instructions.md if it exists
    local instructions=""
    if [[ -f "${config_dir}/instructions.md" ]]; then
        instructions=$(cat "${config_dir}/instructions.md")
    fi

    # Build system prompt
    local system_prompt="You are a terminal AI assistant for a sysadmin.
${instructions}

Machine context:
${context}"

    # Handle piped input
    local stdin_data=""
    if [[ ! -t 0 ]]; then
        stdin_data=$(cat)
        query="${query}\n\nStdin:\n${stdin_data}"
    fi

    # Dispatch to backend
    case "$backend_cmd" in
        claude)
            echo "$query" | claude --print \
                --system-prompt "$system_prompt" \
                2>/dev/null \
            || echo "$query" | claude --print
            ;;
        opencode|codex)
            echo "$query" | "$backend_cmd" "$query"
            ;;
    esac
}

export -f '?' 2>/dev/null || true

# ── Done ───────────────────────────────────────────────────────────────────────
# Signal to Burrow that integration loaded successfully
_burrow_osc "633;H;$(hostname)"
