// src/tasks/taskRunner.ts
// Task system from sysai. Tasks are markdown files with YAML frontmatter.
// Located in ~/.config/burrow/tasks/*.md
//
// Task format:
//   ---
//   description: Check GPU memory
//   auto_run:
//     - nvidia-smi
//     - df -h
//   ---
//   Analyze GPU utilization. Flag any issues.

import { invoke } from '@tauri-apps/api/core'
import { Command } from '@tauri-apps/plugin-shell'

export interface Task {
  name: string         // filename without .md
  description: string
  auto_run: string[]   // commands to run silently and collect output
  prompt: string       // the markdown body (AI prompt)
  model?: string       // optional model override
}

/**
 * Parse a task markdown file.
 * Frontmatter is YAML between --- delimiters.
 * Body is everything after the second ---.
 */
export function parseTask(filename: string, content: string): Task {
  const name = filename.replace(/\.md$/, '')
  const lines = content.split('\n')

  if (lines[0].trim() !== '---') {
    return { name, description: name, auto_run: [], prompt: content }
  }

  const endFrontmatter = lines.slice(1).findIndex(l => l.trim() === '---')
  if (endFrontmatter < 0) {
    return { name, description: name, auto_run: [], prompt: content }
  }

  const frontmatterLines = lines.slice(1, endFrontmatter + 1)
  const body = lines.slice(endFrontmatter + 2).join('\n').trim()

  // Minimal YAML parser for our simple frontmatter
  let description = name
  let auto_run: string[] = []
  let model: string | undefined

  let inAutoRun = false
  for (const line of frontmatterLines) {
    if (line.startsWith('description:')) {
      description = line.slice('description:'.length).trim()
      inAutoRun = false
    } else if (line.startsWith('model:')) {
      model = line.slice('model:'.length).trim()
      inAutoRun = false
    } else if (line.trim() === 'auto_run:') {
      inAutoRun = true
    } else if (inAutoRun && line.match(/^\s*-\s/)) {
      auto_run.push(line.replace(/^\s*-\s*/, '').trim())
    } else if (line.match(/^\S/) && !line.startsWith(' ')) {
      inAutoRun = false
    }
  }

  return { name, description, auto_run, prompt: body, model }
}

/**
 * Run a task:
 * 1. Execute each auto_run command silently, collect output
 * 2. Build context from outputs
 * 3. Return the full prompt to send to the AI panel
 */
export async function runTask(task: Task): Promise<string> {
  const outputs: string[] = []

  for (const cmd of task.auto_run) {
    try {
      const result = await Command.create('sh', ['-c', cmd]).execute()
      const out = (result.stdout + result.stderr).trim()
      if (out) {
        outputs.push(`$ ${cmd}\n${out}`)
      }
    } catch (e) {
      outputs.push(`$ ${cmd}\n[error: ${e}]`)
    }
  }

  const contextSection = outputs.length > 0
    ? `Command output:\n\`\`\`\n${outputs.join('\n\n')}\n\`\`\`\n\n`
    : ''

  return `${contextSection}${task.prompt}`
}

/**
 * List available tasks from config dir.
 * Returns built-in tasks merged with user tasks.
 */
export async function listTasks(): Promise<Task[]> {
  // This is called from the frontend — actual file listing done via Tauri invoke
  try {
    const taskFiles: { name: string; content: string }[] = await invoke('list_task_files')
    return taskFiles.map(f => parseTask(f.name, f.content))
  } catch {
    return []
  }
}
