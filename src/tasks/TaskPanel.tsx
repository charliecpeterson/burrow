// src/tasks/TaskPanel.tsx
// Browse and run task files from ~/.config/burrow/tasks/*.md
// Tasks run their auto_run commands, collect output, and send the full
// context + prompt to the AI panel.

import { useState, useEffect } from 'react'
import { Task, listTasks, runTask } from './taskRunner'

interface TaskPanelProps {
  onRun: (prompt: string, taskName: string) => void
  onClose: () => void
}

export function TaskPanel({ onRun, onClose }: TaskPanelProps) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    listTasks()
      .then(setTasks)
      .catch(e => setError(String(e)))
      .finally(() => setLoading(false))
  }, [])

  const handleRun = async (task: Task) => {
    if (running) return
    setRunning(task.name)
    try {
      const prompt = await runTask(task)
      onRun(prompt, task.name)
      onClose()
    } catch (e) {
      setError(`Failed to run task "${task.name}": ${e}`)
      setRunning(null)
    }
  }

  return (
    <div className="task-panel">
      <div className="task-panel__header">
        <span className="task-panel__title">Tasks</span>
        <button className="task-panel__close" onClick={onClose} title="Close">×</button>
      </div>

      <div className="task-panel__body">
        {loading && (
          <div className="task-panel__status">Loading tasks…</div>
        )}

        {error && (
          <div className="task-panel__error">{error}</div>
        )}

        {!loading && tasks.length === 0 && !error && (
          <div className="task-panel__empty">
            No tasks found.
            <br />
            Add <code>.md</code> files to <code>~/.config/burrow/tasks/</code>
          </div>
        )}

        {tasks.map(task => (
          <div key={task.name} className="task-item">
            <div className="task-item__body">
              <div className="task-item__name">{task.name}</div>
              {task.description !== task.name && (
                <div className="task-item__description">{task.description}</div>
              )}
              {task.auto_run.length > 0 && (
                <div className="task-item__commands">
                  {task.auto_run.map((cmd, i) => (
                    <code key={i} className="task-item__cmd">$ {cmd}</code>
                  ))}
                </div>
              )}
            </div>
            <button
              className="task-item__run"
              onClick={() => handleRun(task)}
              disabled={running !== null}
              title={running === task.name ? 'Running…' : `Run ${task.name}`}
            >
              {running === task.name ? '…' : 'Run'}
            </button>
          </div>
        ))}
      </div>

      <div className="task-panel__footer">
        <span className="task-panel__hint">
          Tasks run auto_run commands and send output + prompt to AI
        </span>
      </div>
    </div>
  )
}
