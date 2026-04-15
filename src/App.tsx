// src/App.tsx
// Main application. Manages tabs, AI panel, task panel.
// Wires settings → terminal + AI, keyboard shortcuts, real text extraction.

import { useState, useCallback, useRef, useEffect } from 'react'
import { Terminal } from './terminal/Terminal'
import { MarkerUI } from './terminal/MarkerUI'
import { AIPanel, AIPanelHandle, BlockContext } from './ai/AIPanel'
import { TaskPanel } from './tasks/TaskPanel'
import { PreviewWindow } from './preview/PreviewWindow'
import { CommandBlock, MarkerManager } from './terminal/MarkerManager'
import {
  loadSettings,
  loadModels,
  getActiveBackend,
  Settings,
  AIBackend,
} from './config/settings'
import './styles.css'

interface Tab {
  id: string
  label: string
  remoteHost: string | null
  cwd: string | null
  blocks: CommandBlock[]
  manager: MarkerManager | null
  // Viewport state for accurate marker gutter positioning
  viewportY: number
  cellHeight: number
  visibleRows: number
}

let tabCounter = 0
const newTab = (): Tab => ({
  id: `tab-${++tabCounter}-${Date.now()}`,
  label: 'Local',
  remoteHost: null,
  cwd: null,
  blocks: [],
  manager: null,
  viewportY: 0,
  cellHeight: 20,
  visibleRows: 50,
})

const DEFAULT_BACKEND: AIBackend = {
  name: 'claude',
  command: 'claude',
  args: [],
}

export default function App() {
  const [tabs, setTabs] = useState<Tab[]>([newTab()])
  const [activeTabId, setActiveTabId] = useState(tabs[0].id)
  const [aiVisible, setAiVisible] = useState(false)
  const [taskPanelVisible, setTaskPanelVisible] = useState(false)
  const [pendingAIContext, setPendingAIContext] = useState<BlockContext[]>([])
  const [externalMessage, setExternalMessage] = useState<string | undefined>()
  const [previewQueue, setPreviewQueue] = useState<
    { filename: string; ext: string; b64: string }[]
  >([])
  const [settings, setSettings] = useState<Settings>({})
  const [backend, setBackend] = useState<AIBackend>(DEFAULT_BACKEND)

  const aiPanelRef = useRef<AIPanelHandle>(null)

  const activeTab = tabs.find(t => t.id === activeTabId) ?? tabs[0]

  // ── Load settings on startup ───────────────────────────────────────────────

  useEffect(() => {
    loadSettings()
      .then(s => setSettings(s))
      .catch(() => {}) // use defaults on error

    loadModels()
      .then(cfg => setBackend(getActiveBackend(cfg)))
      .catch(() => {}) // use defaults on error
  }, [])

  // ── Keyboard shortcuts ─────────────────────────────────────────────────────

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Ctrl+B — toggle AI panel
      if (e.ctrlKey && e.key === 'b') {
        e.preventDefault()
        setAiVisible(v => !v)
        return
      }
      // Ctrl+T — new tab
      if (e.ctrlKey && e.key === 't') {
        e.preventDefault()
        addTab()
        return
      }
      // Ctrl+W — close current tab
      if (e.ctrlKey && e.key === 'w') {
        e.preventDefault()
        closeTab(activeTabId)
        return
      }
      // Escape — close task panel if open
      if (e.key === 'Escape') {
        setTaskPanelVisible(false)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [activeTabId])

  // ── Tab management ─────────────────────────────────────────────────────────

  const addTab = useCallback(() => {
    const tab = newTab()
    setTabs(prev => [...prev, tab])
    setActiveTabId(tab.id)
  }, [])

  const closeTab = useCallback((tabId: string) => {
    setTabs(prev => {
      if (prev.length === 1) return prev
      const next = prev.filter(t => t.id !== tabId)
      if (tabId === activeTabId) {
        setActiveTabId(next[next.length - 1].id)
      }
      return next
    })
  }, [activeTabId])

  // ── Terminal event handlers ────────────────────────────────────────────────

  const handleBlockUpdate = useCallback((block: CommandBlock) => {
    setTabs(prev =>
      prev.map(t =>
        t.id === activeTabId
          ? {
              ...t,
              blocks: t.blocks.some(b => b.id === block.id)
                ? t.blocks.map(b => (b.id === block.id ? block : b))
                : [...t.blocks, block],
            }
          : t
      )
    )
  }, [activeTabId])

  const handleRemoteHost = useCallback((host: string | null) => {
    setTabs(prev =>
      prev.map(t =>
        t.id === activeTabId
          ? { ...t, remoteHost: host, label: host ? `${host}` : 'Local' }
          : t
      )
    )
  }, [activeTabId])

  const handleCwd = useCallback((cwd: string) => {
    setTabs(prev =>
      prev.map(t => (t.id === activeTabId ? { ...t, cwd } : t))
    )
  }, [activeTabId])

  const handleRenderRequest = useCallback(
    (filename: string, ext: string, b64: string) => {
      setPreviewQueue(prev => [...prev, { filename, ext, b64 }])
    },
    []
  )

  const handleManagerReady = useCallback((manager: MarkerManager) => {
    setTabs(prev =>
      prev.map(t => (t.id === activeTabId ? { ...t, manager } : t))
    )
  }, [activeTabId])

  // Per-tab viewport scroll tracking — fired by Terminal when user scrolls
  const handleScrollY = useCallback((tabId: string, viewportY: number) => {
    setTabs(prev =>
      prev.map(t => (t.id === tabId ? { ...t, viewportY } : t))
    )
  }, [])

  // Per-tab cell height — fired by Terminal after resize/fit
  const handleCellHeight = useCallback((tabId: string, cellHeight: number) => {
    setTabs(prev =>
      prev.map(t => (t.id === tabId ? { ...t, cellHeight } : t))
    )
  }, [])

  // Per-tab visible row count — fired by Terminal after resize/fit
  const handleVisibleRows = useCallback((tabId: string, visibleRows: number) => {
    setTabs(prev =>
      prev.map(t => (t.id === tabId ? { ...t, visibleRows } : t))
    )
  }, [])

  // ── Copy handlers — use real xterm buffer extraction ──────────────────────

  const getBlockText = useCallback(
    (block: CommandBlock) => {
      const manager = tabs.find(t => t.id === activeTabId)?.manager
      if (!manager) return { command: '', output: '' }
      return manager.getBlockText(block)
    },
    [tabs, activeTabId]
  )

  const copyToClipboard = (text: string) => {
    if (text.trim()) navigator.clipboard.writeText(text).catch(console.error)
  }

  const handleCopyCommand = useCallback((block: CommandBlock) => {
    const { command } = getBlockText(block)
    copyToClipboard(command || `[block ${block.id}: command not available]`)
  }, [getBlockText])

  const handleCopyOutput = useCallback((block: CommandBlock) => {
    const { output } = getBlockText(block)
    copyToClipboard(output || `[block ${block.id}: output not available]`)
  }, [getBlockText])

  const handleCopyAll = useCallback((block: CommandBlock) => {
    const { command, output } = getBlockText(block)
    const parts = []
    if (command) parts.push(`$ ${command}`)
    if (output)  parts.push(output)
    copyToClipboard(parts.join('\n') || `[block ${block.id}: not available]`)
  }, [getBlockText])

  const handleAddToAI = useCallback((block: CommandBlock) => {
    const { command, output } = getBlockText(block)
    const ctx: BlockContext = {
      blockId: block.id,
      command,
      output,
      exitCode: block.exitCode,
      remoteHost: block.remoteHost,
      cwd: block.cwd,
    }
    setPendingAIContext(prev => [...prev, ctx])
    setAiVisible(true)
  }, [getBlockText])

  // ── Task runner integration ────────────────────────────────────────────────

  const handleTaskRun = useCallback((prompt: string, taskName: string) => {
    console.info(`[task] Running: ${taskName}`)
    setAiVisible(true)
    setTaskPanelVisible(false)
    // Give AIPanel a frame to mount before sending
    setTimeout(() => setExternalMessage(prompt), 50)
  }, [])

  // ── Render ─────────────────────────────────────────────────────────────────

  const fontSize   = settings.font_size   ?? 14
  const fontFamily = settings.font_family ?? 'monospace'

  return (
    <div className="app">
      {/* ── Tab bar ── */}
      <div className="tabbar">
        {tabs.map(tab => (
          <div
            key={tab.id}
            className={`tabbar__tab ${tab.id === activeTabId ? 'tabbar__tab--active' : ''}`}
            onClick={() => setActiveTabId(tab.id)}
            title={tab.cwd ?? undefined}
          >
            {tab.remoteHost && <span className="tabbar__ssh-icon">&#x1F512;</span>}
            <span className="tabbar__label">{tab.label}</span>
            {tabs.length > 1 && (
              <button
                className="tabbar__close"
                onClick={e => { e.stopPropagation(); closeTab(tab.id) }}
                title="Close tab (Ctrl+W)"
              >
                ×
              </button>
            )}
          </div>
        ))}
        <button className="tabbar__new" onClick={addTab} title="New tab (Ctrl+T)">+</button>

        <div className="tabbar__right">
          {/* Tasks button */}
          <button
            className={`tabbar__tasks ${taskPanelVisible ? 'tabbar__tasks--active' : ''}`}
            onClick={() => setTaskPanelVisible(v => !v)}
            title="Tasks"
          >
            Tasks
          </button>

          {/* AI toggle */}
          <button
            className={`tabbar__ai ${aiVisible ? 'tabbar__ai--active' : ''}`}
            onClick={() => setAiVisible(v => !v)}
            title="Toggle AI panel (Ctrl+B)"
          >
            AI
          </button>
        </div>
      </div>

      {/* ── Main workspace ── */}
      <div className="workspace">

        {/* Task panel (slides in from left) */}
        {taskPanelVisible && (
          <TaskPanel
            onRun={handleTaskRun}
            onClose={() => setTaskPanelVisible(false)}
          />
        )}

        {/* Terminal area */}
        <div className="terminal-area">
          <MarkerUI
            blocks={activeTab.blocks}
            viewportY={activeTab.viewportY}
            cellHeight={activeTab.cellHeight}
            visibleRows={activeTab.visibleRows}
            onCopyCommand={handleCopyCommand}
            onCopyOutput={handleCopyOutput}
            onCopyAll={handleCopyAll}
            onAddToAI={handleAddToAI}
          />
          {tabs.map(tab => (
            <div
              key={tab.id}
              className="terminal-pane"
              style={{ display: tab.id === activeTabId ? 'flex' : 'none' }}
            >
              <Terminal
                sessionId={tab.id}
                onBlockUpdate={handleBlockUpdate}
                onBlockComplete={handleBlockUpdate}
                onRemoteHost={handleRemoteHost}
                onCwd={handleCwd}
                onRenderRequest={handleRenderRequest}
                onReady={handleManagerReady}
                onScrollY={y => handleScrollY(tab.id, y)}
                onCellHeight={h => handleCellHeight(tab.id, h)}
                onVisibleRows={r => handleVisibleRows(tab.id, r)}
                fontSize={fontSize}
                fontFamily={fontFamily}
              />
            </div>
          ))}
        </div>

        {/* AI panel */}
        {aiVisible && (
          <div className="ai-area">
            <AIPanel
              ref={aiPanelRef}
              backend={backend}
              pendingContext={pendingAIContext}
              onClearContext={() => setPendingAIContext([])}
              externalMessage={externalMessage}
              onExternalMessageHandled={() => setExternalMessage(undefined)}
            />
          </div>
        )}
      </div>

      {/* Preview windows — rendered as floating overlays, stacked if multiple */}
      {previewQueue.map((item, i) => (
        <PreviewWindow
          key={i}
          filename={item.filename}
          ext={item.ext}
          b64={item.b64}
          onClose={() => setPreviewQueue(q => q.filter((_, qi) => qi !== i))}
        />
      ))}
    </div>
  )
}
