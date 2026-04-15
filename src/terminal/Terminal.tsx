// src/terminal/Terminal.tsx
// xterm.js terminal component wired to Tauri PTY backend and MarkerManager.

import { useEffect, useRef, useCallback } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { MarkerManager, CommandBlock } from './MarkerManager'
import '@xterm/xterm/css/xterm.css'

interface TerminalProps {
  sessionId: string
  onBlockUpdate?: (block: CommandBlock) => void
  onBlockComplete?: (block: CommandBlock) => void
  onRemoteHost?: (host: string | null) => void
  onCwd?: (cwd: string) => void
  onRenderRequest?: (filename: string, ext: string, b64: string) => void
  onReady?: (manager: MarkerManager) => void
  // Called whenever the viewport scrolls — arg is the new absolute viewportY
  onScrollY?: (viewportY: number) => void
  // Called after fit with the measured cell height in px
  onCellHeight?: (px: number) => void
  // Called after fit with the number of visible rows
  onVisibleRows?: (rows: number) => void
  fontSize?: number
  fontFamily?: string
}

export function Terminal({
  sessionId,
  onBlockUpdate,
  onBlockComplete,
  onRemoteHost,
  onCwd,
  onRenderRequest,
  onReady,
  onScrollY,
  onCellHeight,
  onVisibleRows,
  fontSize = 14,
  fontFamily = 'monospace',
}: TerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const xtermRef = useRef<XTerm | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const markerRef = useRef<MarkerManager | null>(null)

  // Stable refs so callbacks don't cause effect re-runs
  const onScrollYRef = useRef(onScrollY)
  const onCellHeightRef = useRef(onCellHeight)
  const onVisibleRowsRef = useRef(onVisibleRows)
  useEffect(() => { onScrollYRef.current = onScrollY }, [onScrollY])
  useEffect(() => { onCellHeightRef.current = onCellHeight }, [onCellHeight])
  useEffect(() => { onVisibleRowsRef.current = onVisibleRows }, [onVisibleRows])

  const reportCellHeight = useCallback(() => {
    if (!containerRef.current || !xtermRef.current) return
    const rows = xtermRef.current.rows
    if (rows > 0) {
      const h = containerRef.current.clientHeight / rows
      onCellHeightRef.current?.(h)
      onVisibleRowsRef.current?.(rows)
    }
  }, [])

  useEffect(() => {
    if (!containerRef.current) return

    // ── Initialize xterm ──────────────────────────────────────────────────────
    const xterm = new XTerm({
      fontSize,
      fontFamily,
      theme: {
        background: '#1a1a1a',
        foreground: '#e0e0e0',
        cursor:     '#e0e0e0',
        selectionBackground: '#3a4a6b',
      },
      scrollback: 10000,
      allowTransparency: false,
      macOptionIsMeta: true,
    })

    const fit = new FitAddon()
    xterm.loadAddon(fit)
    xterm.loadAddon(new WebLinksAddon())
    xterm.open(containerRef.current)
    fit.fit()
    reportCellHeight()

    xtermRef.current = xterm
    fitRef.current = fit

    // ── MarkerManager ─────────────────────────────────────────────────────────
    const manager = new MarkerManager(xterm)
    markerRef.current = manager

    if (onBlockUpdate)  manager.on('block-updated',  onBlockUpdate)
    if (onBlockComplete) manager.on('block-complete', onBlockComplete)
    if (onRemoteHost)   manager.on('remote-host',    onRemoteHost)
    if (onCwd)          manager.on('cwd',            onCwd)
    if (onRenderRequest) {
      manager.on('render', ({ filename, ext, b64 }) => onRenderRequest(filename, ext, b64))
    }
    manager.on('scroll', (y) => onScrollYRef.current?.(y))

    onReady?.(manager)

    // ── PTY output → xterm ────────────────────────────────────────────────────
    const decoder = new TextDecoder('utf-8')
    const unlisten = listen<number[]>(`pty-data:${sessionId}`, (event) => {
      const raw = decoder.decode(new Uint8Array(event.payload))
      const cleaned = manager.process(raw)
      if (cleaned) xterm.write(cleaned)
    })

    const unlistenExit = listen(`pty-exit:${sessionId}`, () => {
      xterm.write('\r\n[session ended]\r\n')
    })

    // ── xterm input → PTY ─────────────────────────────────────────────────────
    xterm.onData((data) => {
      const bytes = Array.from(data).map(c => c.charCodeAt(0))
      invoke('write_pty', { sessionId, data: bytes }).catch(console.error)
    })

    // ── Resize handling ───────────────────────────────────────────────────────
    const resizeObserver = new ResizeObserver(() => {
      fit.fit()
      reportCellHeight()
      invoke('resize_pty', {
        sessionId,
        cols: xterm.cols,
        rows: xterm.rows,
      }).catch(console.error)
    })
    resizeObserver.observe(containerRef.current)

    // ── Create PTY session ────────────────────────────────────────────────────
    invoke('create_pty', {
      sessionId,
      cols: xterm.cols,
      rows: xterm.rows,
    }).catch(console.error)

    // ── Cleanup ───────────────────────────────────────────────────────────────
    return () => {
      unlisten.then(f => f())
      unlistenExit.then(f => f())
      resizeObserver.disconnect()
      invoke('close_pty', { sessionId }).catch(() => {})
      manager.dispose()
      xterm.dispose()
    }
  }, [sessionId]) // Only re-init if sessionId changes

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '100%', overflow: 'hidden' }}
    />
  )
}
