// src-tauri/src/config.rs
// Manages ~/.config/burrow/settings.json and models.json

use std::fs;
use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use anyhow::Result;

#[derive(Serialize, Deserialize, Default)]
pub struct Settings {
    pub font_size: Option<f32>,
    pub font_family: Option<String>,
    pub theme: Option<String>,          // "dark" | "light" | "system"
    pub scrollback_lines: Option<u32>,
    pub active_backend: Option<String>, // "claude" | "opencode" | "codex"
}

#[derive(Serialize, Deserialize)]
pub struct AIBackend {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub mcp_config: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
pub struct ModelsConfig {
    pub backends: Vec<AIBackend>,
    pub active: String,
}

/// Called on startup — creates config dir and default files if needed
pub fn init_config_dir(_app: &AppHandle) -> Result<()> {
    let dir = get_burrow_config_dir()?;
    fs::create_dir_all(&dir)?;
    fs::create_dir_all(dir.join("tasks"))?;

    // Write default settings if not present
    let settings_path = dir.join("settings.json");
    if !settings_path.exists() {
        let defaults = Settings {
            font_size: Some(14.0),
            font_family: Some("monospace".to_string()),
            theme: Some("system".to_string()),
            scrollback_lines: Some(10000),
            active_backend: Some("claude".to_string()),
        };
        fs::write(&settings_path, serde_json::to_string_pretty(&defaults)?)?;
    }

    // Write default models config if not present
    let models_path = dir.join("models.json");
    if !models_path.exists() {
        let defaults = ModelsConfig {
            backends: vec![
                AIBackend {
                    name: "claude".to_string(),
                    command: "claude".to_string(),
                    args: vec![],
                    mcp_config: Some("~/.config/burrow/mcp.json".to_string()),
                },
                AIBackend {
                    name: "opencode".to_string(),
                    command: "opencode".to_string(),
                    args: vec![],
                    mcp_config: None,
                },
            ],
            active: "claude".to_string(),
        };
        fs::write(&models_path, serde_json::to_string_pretty(&defaults)?)?;
    }

    // Write default instructions.md if not present
    let instructions_path = dir.join("instructions.md");
    if !instructions_path.exists() {
        fs::write(
            &instructions_path,
            "# Machine Instructions\n\nAdd notes about this machine here.\n\
            The AI will read this file at the start of every session.\n\n\
            Examples:\n- Scheduler: SLURM\n- Scratch: /scratch/username\n- No sudo access\n",
        )?;
    }

    Ok(())
}

#[tauri::command]
pub fn load_settings() -> Result<Settings, String> {
    let path = get_burrow_config_dir()
        .map_err(|e| e.to_string())?
        .join("settings.json");
    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_settings(settings: Settings) -> Result<(), String> {
    let path = get_burrow_config_dir()
        .map_err(|e| e.to_string())?
        .join("settings.json");
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn load_models() -> Result<ModelsConfig, String> {
    let path = get_burrow_config_dir()
        .map_err(|e| e.to_string())?
        .join("models.json");
    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_models(config: ModelsConfig) -> Result<(), String> {
    let path = get_burrow_config_dir()
        .map_err(|e| e.to_string())?
        .join("models.json");
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_config_dir() -> Result<String, String> {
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

#[derive(Serialize)]
pub struct TaskFile {
    pub name: String,
    pub content: String,
}

/// List all .md files in ~/.config/burrow/tasks/
#[tauri::command]
pub fn list_task_files() -> Result<Vec<TaskFile>, String> {
    let tasks_dir = get_burrow_config_dir()
        .map_err(|e| e.to_string())?
        .join("tasks");

    let mut tasks: Vec<TaskFile> = Vec::new();

    if let Ok(entries) = fs::read_dir(&tasks_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("md") {
                let name = path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string();
                if let Ok(content) = fs::read_to_string(&path) {
                    tasks.push(TaskFile { name, content });
                }
            }
        }
    }

    tasks.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(tasks)
}
