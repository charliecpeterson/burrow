// src-tauri/src/shell.rs
// Writes embedded shell scripts to the Burrow config dir on startup.
// Scripts are embedded in the binary at compile time via include_str!.

use tauri::AppHandle;
use std::fs;
use anyhow::Result;
use crate::config::get_burrow_config_dir;

const BASH_INIT:  &str = include_str!("../../shell/bash_init.sh");
const SSH_HELPER: &str = include_str!("../../shell/ssh_helper.sh");
const BURROW_BASH: &str = include_str!("../../shell/burrow.bash");
const ZSH_ZDOTRC:  &str = include_str!("../../shell/zsh_zdotdir.zshrc");
const ZSH_ZDOTENV: &str = include_str!("../../shell/zsh_zdotdir.zshenv");

// Built-in tasks — embedded so they're deployed on every fresh install
const TASK_DOCTOR:   &str = include_str!("../../tasks/doctor.md");
const TASK_JOBCHECK: &str = include_str!("../../tasks/jobcheck.md");

/// Write shell scripts and built-in tasks to config dir.
/// Called on every startup so app updates automatically update the scripts.
/// Tasks are only written if they don't already exist (user edits preserved).
pub fn write_shell_scripts(_app: &AppHandle) -> Result<()> {
    let config_dir = get_burrow_config_dir()?;
    let scripts_dir = config_dir.join("scripts");
    let tasks_dir   = config_dir.join("tasks");
    fs::create_dir_all(&scripts_dir)?;
    fs::create_dir_all(&tasks_dir)?;

    // Shell scripts — always overwrite so updates land automatically
    fs::write(config_dir.join("bash_init.sh"), BASH_INIT)?;
    fs::write(scripts_dir.join("ssh_helper.sh"), SSH_HELPER)?;
    fs::write(scripts_dir.join("burrow.bash"), BURROW_BASH)?;

    // zsh ZDOTDIR shims — loaded when Burrow sets ZDOTDIR=<config_dir>
    fs::write(config_dir.join(".zshrc"),  ZSH_ZDOTRC)?;
    fs::write(config_dir.join(".zshenv"), ZSH_ZDOTENV)?;

    // Built-in tasks — write only if absent so user edits are preserved
    let doctor_path   = tasks_dir.join("doctor.md");
    let jobcheck_path = tasks_dir.join("jobcheck.md");
    if !doctor_path.exists() {
        fs::write(&doctor_path, TASK_DOCTOR)?;
    }
    if !jobcheck_path.exists() {
        fs::write(&jobcheck_path, TASK_JOBCHECK)?;
    }

    // Make scripts executable
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for rel in &["bash_init.sh", "scripts/ssh_helper.sh", "scripts/burrow.bash"] {
            let path = config_dir.join(rel);
            if path.exists() {
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755))?;
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub fn get_shell_scripts_path() -> Result<String, String> {
    get_burrow_config_dir()
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|e| e.to_string())
}
