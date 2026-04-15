// src-tauri/src/preview.rs
// Reads files and base64-encodes them for the preview window.
// Also handles the OSC 9999 protocol for remote file preview over SSH.

use base64::{engine::general_purpose, Engine};
use std::fs;
use std::path::Path;
use anyhow::Result;

/// Read a file and return base64-encoded contents + detected type.
/// Used by both local preview and the SSH render protocol.
#[tauri::command]
pub fn read_file_b64(path: String) -> Result<FileReadResult, String> {
    let path = shellexpand::tilde(&path).to_string();
    let path = Path::new(&path);

    if !path.exists() {
        return Err(format!("File not found: {}", path.display()));
    }

    let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.len() > 50 * 1024 * 1024 {
        return Err("File too large for preview (>50MB)".to_string());
    }

    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let b64 = general_purpose::STANDARD.encode(&bytes);
    let file_type = detect_type_from_path(path);
    let size = metadata.len();
    let name = path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();

    Ok(FileReadResult { b64, file_type, size, name })
}

#[tauri::command]
pub fn detect_file_type(path: String) -> String {
    detect_type_from_path(Path::new(&path))
}

#[derive(serde::Serialize)]
pub struct FileReadResult {
    pub b64: String,
    pub file_type: String,
    pub size: u64,
    pub name: String,
}

fn detect_type_from_path(path: &Path) -> String {
    let ext = path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();

    match ext.as_str() {
        "md" | "markdown" => "markdown",
        "rmd" => "rmarkdown",
        "qmd" => "quarto",
        "html" | "htm" => "html",
        "pdf" => "pdf",
        "docx" => "docx",
        "ipynb" => "jupyter",
        "tex" | "latex" => "latex",
        "rst" => "rst",
        "adoc" | "asciidoc" | "asc" => "asciidoc",
        "json" => "json",
        "yaml" | "yml" => "yaml",
        "png" | "jpg" | "jpeg" | "gif" | "svg" | "webp" | "bmp" | "ico" => "image",
        _ => "text",
    }.to_string()
}
