// src/config/settings.ts
// Typed wrappers around Tauri invoke calls for settings/models config.

import { invoke } from '@tauri-apps/api/core'

export interface Settings {
  font_size?: number
  font_family?: string
  theme?: 'dark' | 'light' | 'system'
  scrollback_lines?: number
  active_backend?: string
}

export interface AIBackend {
  name: string
  command: string
  args: string[]
  mcp_config?: string
}

export interface ModelsConfig {
  backends: AIBackend[]
  active: string
}

export async function loadSettings(): Promise<Settings> {
  return invoke<Settings>('load_settings')
}

export async function saveSettings(settings: Settings): Promise<void> {
  return invoke('save_settings', { settings })
}

export async function loadModels(): Promise<ModelsConfig> {
  return invoke<ModelsConfig>('load_models')
}

export async function saveModels(config: ModelsConfig): Promise<void> {
  return invoke('save_models', { config })
}

export async function getConfigDir(): Promise<string> {
  return invoke<string>('get_config_dir')
}

/** Returns the active backend config, falling back to claude */
export function getActiveBackend(config: ModelsConfig): AIBackend {
  return (
    config.backends.find(b => b.name === config.active) ??
    config.backends[0] ?? {
      name: 'claude',
      command: 'claude',
      args: [],
    }
  )
}
