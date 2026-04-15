// src-tauri/src/shell.rs
// Writes embedded shell scripts to ~/.config/burrow/ on startup.
// Scripts are embedded in the binary at compile time via include_str!.

use tauri::AppHandle;
use std::fs;
use std::path::PathBuf;
use anyhow::Result;

const BASH_INIT: &str = include_str!("../../shell/bash_init.sh");
const SSH_HELPER: &str = include_str!("../../shell/ssh_helper.sh");
const BURROW_BASH: &str = include_str!("../../shell/burrow.bash");
const ZSH_ZDOTRC: &str = include_str!("../../shell/zsh_zdotdir.zshrc");
const ZSH_ZDOTENV: &str = include_str!("../../shell/zsh_zdotdir.zshenv");

/// Write shell scripts to config dir. Called on every startup so updates
/// to the app automatically update the scripts.
pub fn write_shell_scripts(_app: &AppHandle) -> Result<()> {
    let config_dir = get_burrow_config_dir()?;
    let scripts_dir = config_dir.join("scripts");
    fs::create_dir_all(&scripts_dir)?;

    fs::write(config_dir.join("bash_init.sh"), BASH_INIT)?;
    fs::write(scripts_dir.join("ssh_helper.sh"), SSH_HELPER)?;
    fs::write(scripts_dir.join("burrow.bash"), BURROW_BASH)?;

    // zsh ZDOTDIR shims — loaded when Burrow sets ZDOTDIR=<config_dir>
    fs::write(config_dir.join(".zshrc"), ZSH_ZDOTRC)?;
    fs::write(config_dir.join(".zshenv"), ZSH_ZDOTENV)?;

    // Make scripts executable
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for script in &["bash_init.sh"] {
            let path = config_dir.join(script);
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755))?;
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

pub fn get_burrow_config_dir() -> Result<PathBuf> {
    let dir = dirs::config_dir()
        .ok_or_else(|| anyhow::anyhow!("Cannot find config directory"))?
        .join("burrow");
    Ok(dir)
}
