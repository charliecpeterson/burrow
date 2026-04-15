// src-tauri/src/main.rs
// Binary entry point — delegates to lib.rs for all setup.
// Tauri v2 pattern: lib.rs holds the app, main.rs just calls run().

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    burrow_lib::run()
}
