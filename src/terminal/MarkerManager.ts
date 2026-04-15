// src/terminal/MarkerManager.ts
// Parses OSC 133 sequences from PTY output and tracks command blocks.
// Each command block = { prompt → command → output } with exit code and timing.
//
// OSC sequences handled:
//   ESC ] 133 ; A ST  — prompt start
//   ESC ] 133 ; B ST  — command start (after user types, before enter)
//   ESC ] 133 ; C ST  — output start
//   ESC ] 133 ; D ; exit=N ST — command done with exit code
//   ESC ] 1337 ; RemoteHost=user@host ST — SSH session label
//   ESC ] 7 ; file://host/path ST — CWD update
//   ESC ] 9999 ; burrow_render=name;ext;b64 ST — file preview

import { Terminal, IMarker } from '@xterm/xterm'

export type MarkerState = 'running' | 'success' | 'error'

export interface CommandBlock {
  id: string
  promptRow: number       // absolute buffer row where prompt started (OSC 133 A)
  commandRow: number      // absolute buffer row where command started (OSC 133 B)
  outputRow: number       // absolute buffer row where output started (OSC 133 C)
  endRow: number          // absolute buffer row where command ended (OSC 133 D)
  exitCode: number | null
  state: MarkerState
  startTime: number       // Date.now() when command started
  endTime: number | null
  marker: IMarker | null  // xterm marker (absolute buffer line)
  remoteHost: string | null
  cwd: string | null
}

export type RenderRequest = {
  filename: string
  ext: string
  b64: string
}

type MarkerEventMap = {
  'block-updated': (block: CommandBlock) => void
  'block-complete': (block: CommandBlock) => void
  'remote-host': (host: string | null) => void
  'cwd': (cwd: string) => void
  'render': (req: RenderRequest) => void
  'scroll': (viewportY: number) => void
}

export class MarkerManager {
  private terminal: Terminal
  private blocks: Map<string, CommandBlock> = new Map()
  private currentBlock: CommandBlock | null = null
  private remoteHost: string | null = null
  private listeners: Partial<{ [K in keyof MarkerEventMap]: MarkerEventMap[K][] }> = {}

  // OSC sequence buffer — accumulates incomplete sequences across data chunks
  private oscBuffer = ''
  private inOSC = false

  // Current viewport scroll offset (absolute buffer row at top of viewport)
  private _viewportY = 0

  constructor(terminal: Terminal) {
    this.terminal = terminal

    // Track scroll to keep _viewportY current for gutter position calculations
    terminal.onScroll((newViewportY: number) => {
      this._viewportY = newViewportY
      this.emit('scroll', newViewportY)
    })
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  on<K extends keyof MarkerEventMap>(event: K, cb: MarkerEventMap[K]) {
    if (!this.listeners[event]) this.listeners[event] = []
    ;(this.listeners[event] as MarkerEventMap[K][]).push(cb)
  }

  getBlocks(): CommandBlock[] {
    return Array.from(this.blocks.values())
  }

  getBlock(id: string): CommandBlock | undefined {
    return this.blocks.get(id)
  }

  getCurrentRemoteHost(): string | null {
    return this.remoteHost
  }

  getViewportY(): number {
    return this._viewportY
  }

  /**
   * Extract the command text and output for a block from the xterm scroll buffer.
   * Returns empty strings if rows have been evicted from the buffer.
   */
  getBlockText(block: CommandBlock): { command: string; output: string } {
    const buf = this.terminal.buffer.active

    const readRows = (startRow: number, endRow: number): string => {
      const lines: string[] = []
      const start = Math.max(0, startRow)
      const end = Math.min(endRow, buf.length - 1)
      for (let r = start; r <= end; r++) {
        const line = buf.getLine(r)
        if (line) {
          // translateToString(true) trims trailing spaces xterm pads short lines with
          lines.push(line.translateToString(true))
        }
      }
      // Remove trailing blank lines
      return lines.join('\n').replace(/(\n\s*)+$/, '')
    }

    return {
      command: readRows(block.commandRow, block.outputRow - 1),
      output:  readRows(block.outputRow,  block.endRow),
    }
  }

  /**
   * Process raw PTY data. Strips OSC sequences before writing to xterm,
   * fires events for each parsed sequence.
   * Returns cleaned data (no OSC sequences) to write to the terminal.
   */
  process(data: string): string {
    let output = ''
    let i = 0

    while (i < data.length) {
      const char = data[i]

      if (this.inOSC) {
        // ST terminator: BEL (0x07) or ESC \
        if (char === '\x07' || (char === '\\' && this.oscBuffer.endsWith('\x1b'))) {
          if (char === '\\') this.oscBuffer = this.oscBuffer.slice(0, -1)
          this.handleOSC(this.oscBuffer)
          this.oscBuffer = ''
          this.inOSC = false
        } else {
          this.oscBuffer += char
        }
        i++
        continue
      }

      // ESC ] starts an OSC sequence
      if (char === '\x1b' && data[i + 1] === ']') {
        this.inOSC = true
        this.oscBuffer = ''
        i += 2
        continue
      }

      output += char
      i++
    }

    return output
  }

  // ── OSC dispatch ────────────────────────────────────────────────────────────

  private handleOSC(seq: string) {
    if (seq.startsWith('133;')) {
      this.handle133(seq.slice(4))
    } else if (seq.startsWith('1337;RemoteHost=')) {
      this.handleRemoteHost(seq.slice(16))
    } else if (seq.startsWith('7;file://')) {
      this.handleCWD(seq.slice(9))
    } else if (seq.startsWith('9999;burrow_render=')) {
      this.handleRender(seq.slice(19))
    }
  }

  private handle133(payload: string) {
    switch (payload[0]) {
      case 'A': this.onPromptStart(); break
      case 'B': this.onCommandStart(); break
      case 'C': this.onOutputStart(); break
      case 'D': {
        const m = payload.match(/D;exit=(-?\d+)/)
        this.onCommandDone(m ? parseInt(m[1], 10) : 0)
        break
      }
    }
  }

  // Current absolute buffer row (scroll offset + cursor row in viewport)
  private absRow(): number {
    const buf = this.terminal.buffer.active
    return buf.cursorY + buf.viewportY
  }

  private onPromptStart() {
    const row = this.absRow()
    const id = `block-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

    // Close any dangling block (e.g. blank Enter with no D sequence)
    if (this.currentBlock && this.currentBlock.exitCode === null) {
      this.currentBlock.endRow = Math.max(row - 1, this.currentBlock.outputRow)
      this.currentBlock.exitCode = 0
      this.currentBlock.state = 'success'
      this.currentBlock.endTime = Date.now()
      this.emit('block-complete', this.currentBlock)
    }

    this.currentBlock = {
      id,
      promptRow: row,
      commandRow: row,
      outputRow: row,
      endRow: row,
      exitCode: null,
      state: 'running',
      startTime: Date.now(),
      endTime: null,
      marker: this.terminal.registerMarker(0) ?? null,
      remoteHost: this.remoteHost,
      cwd: null,
    }

    this.blocks.set(id, this.currentBlock)
    this.emit('block-updated', this.currentBlock)
  }

  private onCommandStart() {
    if (!this.currentBlock) return
    this.currentBlock.commandRow = this.absRow()
    this.emit('block-updated', this.currentBlock)
  }

  private onOutputStart() {
    if (!this.currentBlock) return
    this.currentBlock.outputRow = this.absRow()
    this.emit('block-updated', this.currentBlock)
  }

  private onCommandDone(exitCode: number) {
    if (!this.currentBlock) return
    this.currentBlock.endRow = this.absRow()
    this.currentBlock.exitCode = exitCode
    this.currentBlock.state = exitCode === 0 ? 'success' : 'error'
    this.currentBlock.endTime = Date.now()
    this.emit('block-complete', this.currentBlock)
    this.emit('block-updated', this.currentBlock)
  }

  private handleRemoteHost(host: string) {
    this.remoteHost = host || null
    if (this.currentBlock) this.currentBlock.remoteHost = this.remoteHost
    this.emit('remote-host', this.remoteHost)
  }

  private handleCWD(path: string) {
    // path = "hostname/actual/path" — strip hostname prefix
    const slash = path.indexOf('/')
    const cwd = slash >= 0 ? path.slice(slash) : path
    if (this.currentBlock) this.currentBlock.cwd = cwd
    this.emit('cwd', cwd)
  }

  private handleRender(payload: string) {
    const first = payload.indexOf(';')
    const second = payload.indexOf(';', first + 1)
    if (first < 0 || second < 0) return
    const filename = payload.slice(0, first)
    const ext = payload.slice(first + 1, second)
    const b64 = payload.slice(second + 1)
    this.emit('render', { filename, ext, b64 })
  }

  // ── Event emitter ───────────────────────────────────────────────────────────

  private emit<K extends keyof MarkerEventMap>(event: K, ...args: Parameters<MarkerEventMap[K]>) {
    const cbs = this.listeners[event] as ((...a: any[]) => void)[] | undefined
    if (cbs) cbs.forEach(cb => cb(...args))
  }

  dispose() {
    this.blocks.clear()
    this.listeners = {}
  }
}
