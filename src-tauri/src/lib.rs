// src-tauri/src/lib.rs
// Burrow library root — Tauri v2 requires the app setup in lib.rs
// so mobile and desktop can share the same entry point.

mod pty;
mod shell;
mod preview;
mod config;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env_logger::init();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            config::init_config_dir(app.handle())?;
            shell::write_shell_scripts(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // PTY
            pty::create_pty,
            pty::write_pty,
            pty::resize_pty,
            pty::close_pty,
            // Preview (aiterm_render)
            preview::read_file_b64,
            preview::detect_file_type,
            // Config
            config::load_settings,
            config::save_settings,
            config::load_models,
            config::save_models,
            config::get_config_dir,
            config::list_task_files,
            // Shell
            shell::get_shell_scripts_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running burrow");
}
