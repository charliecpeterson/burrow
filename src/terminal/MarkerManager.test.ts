// src/terminal/MarkerManager.test.ts
// Unit tests for MarkerManager OSC parsing and block tracking.
//
// We mock xterm's Terminal — these tests exercise the parsing logic only,
// not the actual terminal rendering. The real Terminal is tested e2e.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { MarkerManager, CommandBlock } from './MarkerManager'

// ── Minimal xterm Terminal mock ─────────────────────────────────────────────

function makeXterm() {
  let scrollCb: ((y: number) => void) | null = null
  let cursorY = 0
  let viewportY = 0
  let markerSeq = 0

  // Fake buffer lines for getBlockText tests
  const fakeLines: Record<number, string> = {}

  return {
    // These are the Terminal properties/methods MarkerManager actually uses
    onScroll: vi.fn((cb: (y: number) => void) => { scrollCb = cb }),
    buffer: {
      get active() {
        return {
          get cursorY() { return cursorY },
          get viewportY() { return viewportY },
          get length() { return 1000 },
          getLine: (r: number) => ({
            translateToString: (_trim: boolean) => fakeLines[r] ?? '',
          }),
        }
      },
    },
    registerMarker: vi.fn(() => ({ id: ++markerSeq, dispose: vi.fn() })),
    // Test helpers — not part of xterm API
    _setCursor: (y: number, vp: number) => { cursorY = y; viewportY = vp },
    _setLine: (row: number, text: string) => { fakeLines[row] = text },
    _fireScroll: (y: number) => scrollCb?.(y),
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

// Build an OSC sequence string. Uses BEL terminator by default.
const osc = (payload: string, st: 'bel' | 'st' = 'bel') =>
  st === 'bel' ? `\x1b]${payload}\x07` : `\x1b]${payload}\x1b\\`

// ── Tests ────────────────────────────────────────────────────────────────────

describe('MarkerManager.process() — OSC stripping', () => {
  it('passes non-OSC data through unchanged', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    expect(mgr.process('hello world\r\n')).toBe('hello world\r\n')
  })

  it('strips a complete OSC 133 A sequence', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    const result = mgr.process(`before${osc('133;A')}after`)
    expect(result).toBe('beforeafter')
  })

  it('strips multiple OSC sequences in one chunk', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    const result = mgr.process(`${osc('133;A')}cmd${osc('133;B')}output${osc('133;C')}`)
    expect(result).toBe('cmdoutput')
  })

  it('handles ESC-backslash string terminator (ST)', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    const result = mgr.process(`before${osc('133;A', 'st')}after`)
    expect(result).toBe('beforeafter')
  })

  it('handles OSC sequence split across two chunks', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    // Split right in the middle of the OSC sequence
    const full = `${osc('133;A')}`
    const half1 = full.slice(0, 4)  // '\x1b]13'
    const half2 = full.slice(4)     // '3;A\x07'
    mgr.process(half1)
    const out2 = mgr.process(half2)
    // Neither half should leak OSC bytes into the terminal output
    expect(out2).toBe('')
  })

  it('preserves normal ANSI escape sequences (non-OSC)', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    // CSI colour code — must pass through
    const result = mgr.process('\x1b[32mgreen\x1b[0m')
    expect(result).toBe('\x1b[32mgreen\x1b[0m')
  })
})

describe('MarkerManager — block lifecycle', () => {
  let xterm: ReturnType<typeof makeXterm>
  let mgr: MarkerManager
  let updates: CommandBlock[]
  let completions: CommandBlock[]

  beforeEach(() => {
    xterm = makeXterm()
    mgr = new MarkerManager(xterm as any)
    updates = []
    completions = []
    mgr.on('block-updated', b => updates.push({ ...b }))
    mgr.on('block-complete', b => completions.push({ ...b }))
  })

  it('creates a block on OSC 133 A', () => {
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))
    expect(updates.length).toBeGreaterThan(0)
    expect(updates[0].promptRow).toBe(5)
    expect(updates[0].state).toBe('running')
    expect(updates[0].exitCode).toBeNull()
  })

  it('updates commandRow on OSC 133 B', () => {
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))
    xterm._setCursor(6, 0)
    mgr.process(osc('133;B'))
    const last = updates[updates.length - 1]
    expect(last.commandRow).toBe(6)
  })

  it('updates outputRow on OSC 133 C', () => {
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))
    xterm._setCursor(7, 0)
    mgr.process(osc('133;C'))
    const last = updates[updates.length - 1]
    expect(last.outputRow).toBe(7)
  })

  it('marks block success on OSC 133 D;exit=0', () => {
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))
    mgr.process(osc('133;D;exit=0'))
    expect(completions.length).toBe(1)
    expect(completions[0].exitCode).toBe(0)
    expect(completions[0].state).toBe('success')
    expect(completions[0].endTime).not.toBeNull()
  })

  it('marks block error on non-zero exit code', () => {
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))
    mgr.process(osc('133;D;exit=1'))
    expect(completions[0].state).toBe('error')
    expect(completions[0].exitCode).toBe(1)
  })

  it('handles large exit codes (e.g. 127 command not found)', () => {
    xterm._setCursor(0, 0)
    mgr.process(osc('133;A'))
    mgr.process(osc('133;D;exit=127'))
    expect(completions[0].exitCode).toBe(127)
    expect(completions[0].state).toBe('error')
  })

  it('closes a dangling block when a new prompt arrives', () => {
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))  // block 1 starts
    // No D sequence — block 1 is dangling
    xterm._setCursor(10, 0)
    mgr.process(osc('133;A'))  // block 2 starts, should auto-close block 1
    // block 1 should now be complete with exit 0
    expect(completions.length).toBe(1)
    expect(completions[0].state).toBe('success')
    expect(completions[0].exitCode).toBe(0)
  })

  it('assigns the current remoteHost to new blocks', () => {
    mgr.process(osc('1337;RemoteHost=charlie@gpu01'))
    xterm._setCursor(0, 0)
    mgr.process(osc('133;A'))
    expect(updates[updates.length - 1].remoteHost).toBe('charlie@gpu01')
  })

  it('returns all tracked blocks via getBlocks()', () => {
    xterm._setCursor(0, 0)
    mgr.process(osc('133;A'))
    mgr.process(osc('133;D;exit=0'))
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))
    expect(mgr.getBlocks().length).toBe(2)
  })
})

describe('MarkerManager — OSC event handlers', () => {
  it('fires remote-host event on OSC 1337;RemoteHost=', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    const hosts: (string | null)[] = []
    mgr.on('remote-host', h => hosts.push(h))
    mgr.process(osc('1337;RemoteHost=alice@myserver'))
    expect(hosts).toEqual(['alice@myserver'])
  })

  it('fires cwd event on OSC 7', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    const cwds: string[] = []
    mgr.on('cwd', c => cwds.push(c))
    mgr.process(osc('7;file://hostname/home/alice/projects'))
    expect(cwds).toEqual(['/home/alice/projects'])
  })

  it('fires render event on OSC 9999;burrow_render=', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    const renders: any[] = []
    mgr.on('render', r => renders.push(r))
    mgr.process(osc('9999;burrow_render=readme.md;md;aGVsbG8='))
    expect(renders.length).toBe(1)
    expect(renders[0].filename).toBe('readme.md')
    expect(renders[0].ext).toBe('md')
    expect(renders[0].b64).toBe('aGVsbG8=')
  })

  it('fires scroll event when terminal scrolls', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    const scrolls: number[] = []
    mgr.on('scroll', y => scrolls.push(y))
    xterm._fireScroll(42)
    expect(scrolls).toEqual([42])
    expect(mgr.getViewportY()).toBe(42)
  })
})

describe('MarkerManager.getBlockText()', () => {
  it('reads command and output from the xterm buffer', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)

    // Row 5: prompt + command typed by user
    // Row 6: first output line
    // Row 7: second output line
    xterm._setLine(5, '$ ls -la')
    xterm._setLine(6, 'total 42')
    xterm._setLine(7, 'drwxr-xr-x  3 alice  staff  96')

    // A: prompt appears at row 5
    xterm._setCursor(5, 0)
    mgr.process(osc('133;A'))
    // B: user typed command, still on row 5
    xterm._setCursor(5, 0)
    mgr.process(osc('133;B'))
    // C: output starts at row 6 (after pressing enter)
    xterm._setCursor(6, 0)
    mgr.process(osc('133;C'))
    // D: command finished at row 8
    xterm._setCursor(8, 0)
    mgr.process(osc('133;D;exit=0'))

    const block = mgr.getBlocks()[0]
    const { command, output } = mgr.getBlockText(block)
    expect(command).toContain('ls -la')
    expect(output).toContain('total 42')
  })
})

describe('MarkerManager.dispose()', () => {
  it('clears blocks and listeners without throwing', () => {
    const xterm = makeXterm()
    const mgr = new MarkerManager(xterm as any)
    xterm._setCursor(0, 0)
    mgr.process(osc('133;A'))
    mgr.dispose()
    expect(mgr.getBlocks().length).toBe(0)
  })
})
