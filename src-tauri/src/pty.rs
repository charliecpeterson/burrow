// src-tauri/src/pty.rs
// PTY creation, I/O, resize.
// Each terminal tab gets its own PTY instance tracked by session_id.

use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use anyhow::Result;

/// Global PTY session registry
type PtyRegistry = Arc<Mutex<HashMap<String, PtySession>>>;

struct PtySession {
    master: Box<dyn portable_pty::MasterPty + Send>,
    writer: Box<dyn std::io::Write + Send>,
    // Held so the child process is killed cleanly when close_pty is called.
    _child: Box<dyn portable_pty::Child + Send + Sync>,
}

lazy_static::lazy_static! {
    static ref PTY_SESSIONS: PtyRegistry = Arc::new(Mutex::new(HashMap::new()));
}

/// Create a new PTY session and start reading output.
/// Emits "pty-data:{session_id}" events with Vec<u8> payloads.
#[tauri::command]
pub async fn create_pty(
    app: AppHandle,
    session_id: String,
    cols: u16,
    rows: u16,
    shell: Option<String>,
    cwd: Option<String>,
) -> Result<(), String> {
    let pty_system = native_pty_system();

    let size = PtySize { rows, cols, pixel_width: 0, pixel_height: 0 };
    let pair = pty_system.openpty(size).map_err(|e| e.to_string())?;

    // Determine shell and config dir
    let shell_path = shell.unwrap_or_else(|| {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string())
    });

    // On macOS dirs::config_dir() → ~/Library/Application Support, not ~/.config.
    // Shell scripts receive this via BURROW_CONFIG_DIR so they use the right path
    // regardless of OS.
    let config_dir = dirs::config_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("/tmp"))
        .join("burrow");

    let mut cmd = CommandBuilder::new(&shell_path);

    // Detect the shell binary name to choose the right integration strategy.
    let shell_bin = std::path::Path::new(&shell_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();

    match shell_bin.as_str() {
        "bash" => {
            // bash supports --init-file: sources our script instead of ~/.bashrc
            cmd.arg("--init-file");
            cmd.arg(config_dir.join("bash_init.sh").to_string_lossy().to_string());
        }
        "zsh" => {
            // zsh has no --init-file; use ZDOTDIR to redirect dotfile lookup.
            // Our .zshrc at $ZDOTDIR/.zshrc sources bash_init.sh (which handles
            // $ZSH_VERSION) then chains to the user's real ~/.zshrc.
            cmd.env("ZDOTDIR", config_dir.to_string_lossy().to_string());
        }
        _ => {
            // fish, tcsh, etc. — launch without integration for now.
            // Shell integration is a nice-to-have; the terminal still works.
        }
    }

    if let Some(dir) = cwd {
        cmd.cwd(dir);
    }

    // Set TERM so remote hosts know what we support
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    // Let shell scripts know they're inside Burrow
    cmd.env("BURROW_TERMINAL", "1");
    cmd.env("BURROW_SESSION", &session_id);
    // Expose config dir so shell scripts resolve paths correctly on all OSes
    cmd.env("BURROW_CONFIG_DIR", config_dir.to_string_lossy().to_string());

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    // Clone session_id for reader thread
    let sid = session_id.clone();
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let app_clone = app.clone();

    // Spawn reader thread — reads PTY output, emits to frontend
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break, // EOF, session ended
                Ok(n) => {
                    let data = buf[..n].to_vec();
                    let event = format!("pty-data:{}", sid);
                    let _ = app_clone.emit(&event, data);
                }
                Err(_) => break,
            }
        }
        // Notify frontend session closed
        let _ = app_clone.emit(&format!("pty-exit:{}", sid), ());
    });

    // Store session — child is held here so it's killed when close_pty is called
    let session = PtySession {
        master: pair.master,
        writer,
        _child: child,
    };
    PTY_SESSIONS.lock().unwrap().insert(session_id, session);

    Ok(())
}

/// Write data (keystrokes) to a PTY session
#[tauri::command]
pub fn write_pty(session_id: String, data: Vec<u8>) -> Result<(), String> {
    let mut sessions = PTY_SESSIONS.lock().unwrap();
    if let Some(session) = sessions.get_mut(&session_id) {
        session.writer.write_all(&data).map_err(|e| e.to_string())?;
        session.writer.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Resize a PTY session (called when terminal window resizes)
#[tauri::command]
pub fn resize_pty(session_id: String, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = PTY_SESSIONS.lock().unwrap();
    if let Some(session) = sessions.get(&session_id) {
        session
            .master
            .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Close and remove a PTY session, killing the child process
#[tauri::command]
pub fn close_pty(session_id: String) -> Result<(), String> {
    if let Some(mut session) = PTY_SESSIONS.lock().unwrap().remove(&session_id) {
        let _ = session._child.kill();
    }
    Ok(())
}

// Need this for the lazy_static reader thread
use std::io::Read;
use std::io::Write;
