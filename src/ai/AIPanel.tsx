// src/ai/AIPanel.tsx
// AI panel — spawns claude/opencode/codex as a subprocess.
// Does NOT implement tool calling, streaming, or agent logic.
// Spawns CLI → pipes stdin/stdout → renders output.
//
// Multi-turn: injects recent conversation history into each --print call
// so follow-up questions retain context without managing a persistent session.

import { useState, useRef, useCallback, useEffect, forwardRef, useImperativeHandle } from 'react'
import { Command } from '@tauri-apps/plugin-shell'
import { AIBackend } from '../config/settings'

export interface BlockContext {
  blockId: string
  command: string
  output: string
  exitCode: number | null
  remoteHost: string | null
  cwd: string | null
}

interface Message {
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  stderr?: string  // captured stderr from the CLI subprocess (tool use, warnings, etc.)
}

interface AIPanelProps {
  backend: AIBackend
  pendingContext: BlockContext[]
  onClearContext: () => void
  // Optional external message (e.g. from task runner) — triggers auto-send
  externalMessage?: string
  onExternalMessageHandled?: () => void
}

export interface AIPanelHandle {
  sendWithContent: (content: string) => void
}

export const AIPanel = forwardRef<AIPanelHandle, AIPanelProps>(function AIPanel(
  { backend, pendingContext, onClearContext, externalMessage, onExternalMessageHandled },
  ref
) {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [isRunning, setIsRunning] = useState(false)
  const [contextItems, setContextItems] = useState<BlockContext[]>([])
  const outputRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<(() => void) | null>(null)
  const messagesRef = useRef<Message[]>(messages)
  const sendMessageRef = useRef<(content?: string) => void>(() => {})

  useEffect(() => { messagesRef.current = messages }, [messages])

  // Accept context blocks pushed from terminal markers
  useEffect(() => {
    if (pendingContext.length > 0) {
      setContextItems(prev => [...prev, ...pendingContext])
      onClearContext()
    }
  }, [pendingContext, onClearContext])

  // Handle external messages from task runner
  useEffect(() => {
    if (externalMessage) {
      sendMessageRef.current(externalMessage)
      onExternalMessageHandled?.()
    }
  }, [externalMessage, onExternalMessageHandled])

  // Auto-scroll output
  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  // ── Prompt building ─────────────────────────────────────────────────────────

  const buildPrompt = useCallback((
    query: string,
    context: BlockContext[],
    history: Message[]
  ): string => {
    const parts: string[] = []

    // Terminal context blocks (command + output the user added via marker click)
    if (context.length > 0) {
      parts.push('--- Terminal context ---')
      for (const ctx of context) {
        const host = ctx.remoteHost ? `[${ctx.remoteHost}] ` : ''
        const cwd = ctx.cwd ? ` (${ctx.cwd})` : ''
        if (ctx.command.trim()) {
          parts.push(`${host}$ ${ctx.command.trim()}${cwd}`)
        }
        if (ctx.output.trim()) {
          parts.push(ctx.output.trim())
        }
        parts.push('')
      }
    }

    // Recent conversation history so follow-ups have context
    // Keep last 6 messages (3 turns) to avoid runaway prompt growth
    const recent = history.slice(-6)
    if (recent.length > 0) {
      parts.push('--- Previous conversation ---')
      for (const msg of recent) {
        parts.push(`${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`)
      }
      parts.push('')
    }

    parts.push(query)
    return parts.join('\n').trim()
  }, [])

  // ── Send ────────────────────────────────────────────────────────────────────

  const sendMessage = useCallback(async (overrideContent?: string) => {
    const query = (overrideContent ?? input).trim()
    if (!query || isRunning) return

    const currentContext = overrideContent ? [] : contextItems
    const fullPrompt = buildPrompt(query, currentContext, messagesRef.current)

    const userMsg: Message = { role: 'user', content: query, timestamp: Date.now() }
    setMessages(prev => [...prev, userMsg])
    if (!overrideContent) {
      setInput('')
      setContextItems([])
    }
    setIsRunning(true)

    // Build CLI args from backend config
    // backend.args may include flags like --system-prompt-file, --no-cache, etc.
    const args: string[] = [...backend.args]

    if (backend.name === 'claude') {
      // claude --print passes the prompt as a positional arg and prints to stdout
      args.push('--print', fullPrompt)
    } else if (backend.name === 'opencode') {
      // opencode accepts the prompt as a positional arg
      args.push(fullPrompt)
    } else {
      // Generic fallback — most AI CLIs accept prompt as last arg
      args.push(fullPrompt)
    }

    const assistantMsg: Message = { role: 'assistant', content: '', timestamp: Date.now() }
    setMessages(prev => [...prev, assistantMsg])

    let accum = ''

    try {
      const cmd = Command.create(backend.command, args, { encoding: 'utf8' })

      cmd.stdout.on('data', (chunk: string) => {
        accum += chunk
        setMessages(prev => {
          const updated = [...prev]
          const last = updated[updated.length - 1]
          if (last?.role === 'assistant') {
            updated[updated.length - 1] = { ...last, content: accum }
          }
          return updated
        })
      })

      cmd.stderr.on('data', (chunk: string) => {
        // Show stderr (tool calls, progress, warnings) as dimmed suffix on the
        // assistant message so the user can see what the CLI is doing.
        const trimmed = chunk.trimEnd()
        if (!trimmed) return
        setMessages(prev => {
          const updated = [...prev]
          const last = updated[updated.length - 1]
          if (last?.role === 'assistant') {
            updated[updated.length - 1] = {
              ...last,
              stderr: (last.stderr ?? '') + trimmed + '\n',
            }
          }
          return updated
        })
      })

      const child = await cmd.spawn()
      abortRef.current = () => child.kill().catch(() => {})

      await new Promise<void>((resolve, reject) => {
        cmd.on('close', ({ code }) => {
          if (code !== 0 && accum.trim() === '') {
            reject(new Error(`${backend.name} exited ${code} with no output`))
          } else {
            resolve()
          }
        })
        cmd.on('error', reject)
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setMessages(prev => {
        const updated = [...prev]
        const last = updated[updated.length - 1]
        if (last?.role === 'assistant') {
          updated[updated.length - 1] = {
            ...last,
            content: `Error: ${msg}\n\nMake sure \`${backend.command}\` is installed and in your PATH.`,
          }
        }
        return updated
      })
    } finally {
      setIsRunning(false)
      abortRef.current = null
    }
  }, [input, isRunning, contextItems, backend, buildPrompt])

  // Keep sendMessageRef current so externalMessage effect always calls the latest version
  useEffect(() => { sendMessageRef.current = sendMessage }, [sendMessage])

  // Expose sendWithContent for task runner (uses ref so it's always current)
  useImperativeHandle(ref, () => ({
    sendWithContent: (content: string) => sendMessageRef.current(content),
  }))

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  const cancel = () => {
    abortRef.current?.()
    setIsRunning(false)
  }

  const clearHistory = () => {
    setMessages([])
    setContextItems([])
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="ai-panel">
      {/* Header */}
      <div className="ai-panel__header">
        <span className="ai-panel__title">AI · {backend.name}</span>
        <div className="ai-panel__header-actions">
          {isRunning && (
            <button className="ai-panel__cancel" onClick={cancel} title="Stop generation">
              Stop
            </button>
          )}
          <button className="ai-panel__clear" onClick={clearHistory} title="Clear conversation">
            Clear
          </button>
        </div>
      </div>

      {/* Pending context indicator */}
      {contextItems.length > 0 && (
        <div className="ai-panel__context-bar">
          <span>
            {contextItems.length} command block{contextItems.length !== 1 ? 's' : ''} in context
          </span>
          <button onClick={() => setContextItems([])} title="Remove context">
            Clear
          </button>
        </div>
      )}

      {/* Messages */}
      <div className="ai-panel__messages" ref={outputRef}>
        {messages.length === 0 && (
          <div className="ai-panel__empty">
            Ask anything about this machine.
            <br />
            Click a command marker to add terminal output as context.
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`ai-message ai-message--${msg.role}`}>
            <div className="ai-message__role">
              {msg.role === 'user' ? 'You' : backend.name}
            </div>
            {msg.stderr && (
              <pre className="ai-message__stderr">{msg.stderr.trimEnd()}</pre>
            )}
            <pre className="ai-message__content">{msg.content || ' '}</pre>
          </div>
        ))}
        {isRunning && (
          <div className="ai-panel__thinking">
            <span className="ai-panel__dot" />
            <span className="ai-panel__dot" />
            <span className="ai-panel__dot" />
          </div>
        )}
      </div>

      {/* Input */}
      <div className="ai-panel__input-area">
        <textarea
          className="ai-panel__input"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={`Ask ${backend.name}… (Enter to send, Shift+Enter for newline)`}
          rows={3}
          disabled={isRunning}
        />
        <button
          className="ai-panel__send"
          onClick={() => sendMessage()}
          disabled={isRunning || !input.trim()}
        >
          Send
        </button>
      </div>
    </div>
  )
})
