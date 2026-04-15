// src/terminal/MarkerUI.tsx
// Renders gutter markers and the command block action bar.
// Marker colors: grey=running, green=success, red=error
// Click: toggle action bar. Shift+Click: context menu.

import { useState, useCallback } from 'react'
import { CommandBlock } from './MarkerManager'

interface MarkerUIProps {
  blocks: CommandBlock[]
  // Viewport scroll state from Terminal — needed for accurate positioning
  viewportY: number
  cellHeight: number
  visibleRows: number
  onCopyCommand: (block: CommandBlock) => void
  onCopyOutput: (block: CommandBlock) => void
  onCopyAll: (block: CommandBlock) => void
  onAddToAI: (block: CommandBlock) => void
}

interface ContextMenu {
  block: CommandBlock
  x: number
  y: number
}

export function MarkerUI({
  blocks,
  viewportY,
  cellHeight,
  visibleRows,
  onCopyCommand,
  onCopyOutput,
  onCopyAll,
  onAddToAI,
}: MarkerUIProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)

  const handleMarkerClick = useCallback(
    (e: React.MouseEvent, block: CommandBlock) => {
      e.stopPropagation()
      if (e.shiftKey) {
        setContextMenu({ block, x: e.clientX, y: e.clientY })
      } else {
        setHighlightedId(prev => (prev === block.id ? null : block.id))
      }
    },
    []
  )

  const closeMenu = useCallback(() => setContextMenu(null), [])

  const formatDuration = (block: CommandBlock): string => {
    if (!block.endTime) return ''
    const ms = block.endTime - block.startTime
    if (ms < 1000) return `${ms}ms`
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
    const mins = Math.floor(ms / 60000)
    const secs = Math.floor((ms % 60000) / 1000)
    return `${mins}m${secs}s`
  }

  // Compute screen Y for a block's prompt row.
  // promptRow is an absolute buffer position; subtract viewportY to get
  // the visible row index, then multiply by cell height.
  const screenY = (block: CommandBlock): number =>
    (block.promptRow - viewportY) * cellHeight

  // Only render markers that fall within the visible viewport
  const visibleBlocks = blocks.filter(b => {
    const row = b.promptRow - viewportY
    return row >= 0 && row < visibleRows
  })

  const highlightedBlock = highlightedId
    ? blocks.find(b => b.id === highlightedId)
    : null

  return (
    <>
      {/* Gutter markers */}
      <div className="marker-gutter" aria-hidden="true">
        {visibleBlocks.map(block => (
          <div
            key={block.id}
            className={`marker marker--${block.state}${block.id === highlightedId ? ' marker--active' : ''}`}
            style={{ top: `${screenY(block)}px` }}
            onClick={e => handleMarkerClick(e, block)}
            title={
              block.state === 'running'
                ? 'Running…'
                : `Exit ${block.exitCode} · ${formatDuration(block)} · Click for actions, Shift+Click for menu`
            }
          />
        ))}
      </div>

      {/* Inline action bar for highlighted block */}
      {highlightedBlock && (
        <div className="block-actions">
          <button onClick={() => { onCopyCommand(highlightedBlock); setHighlightedId(null) }}>
            Copy Command
          </button>
          <button onClick={() => { onCopyOutput(highlightedBlock); setHighlightedId(null) }}>
            Copy Output
          </button>
          <button onClick={() => { onCopyAll(highlightedBlock); setHighlightedId(null) }}>
            Copy All
          </button>
          <button
            className="block-actions__ai"
            onClick={() => { onAddToAI(highlightedBlock); setHighlightedId(null) }}
          >
            + AI
          </button>
          <span className="block-actions__meta">
            {highlightedBlock.exitCode !== null && (
              <>Exit {highlightedBlock.exitCode} · {formatDuration(highlightedBlock)}</>
            )}
            {highlightedBlock.cwd && <> · {highlightedBlock.cwd}</>}
            {highlightedBlock.remoteHost && <> · {highlightedBlock.remoteHost}</>}
          </span>
          <button className="block-actions__close" onClick={() => setHighlightedId(null)}>×</button>
        </div>
      )}

      {/* Shift+Click context menu */}
      {contextMenu && (
        <>
          <div className="menu-backdrop" onClick={closeMenu} />
          <div
            className="context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <div className="context-menu__header">
              <span className={`context-menu__status context-menu__status--${contextMenu.block.state}`} />
              Exit {contextMenu.block.exitCode ?? '?'} · {formatDuration(contextMenu.block)}
              {contextMenu.block.remoteHost && (
                <span className="context-menu__remote"> · {contextMenu.block.remoteHost}</span>
              )}
              {contextMenu.block.cwd && (
                <span className="context-menu__cwd"> · {contextMenu.block.cwd}</span>
              )}
            </div>
            <button onClick={() => { onCopyCommand(contextMenu.block); closeMenu() }}>
              Copy Command
            </button>
            <button onClick={() => { onCopyOutput(contextMenu.block); closeMenu() }}>
              Copy Output
            </button>
            <button onClick={() => { onCopyAll(contextMenu.block); closeMenu() }}>
              Copy Command + Output
            </button>
            <hr />
            <button
              className="context-menu__ai"
              onClick={() => { onAddToAI(contextMenu.block); closeMenu() }}
            >
              Add to AI Context
            </button>
          </div>
        </>
      )}
    </>
  )
}
