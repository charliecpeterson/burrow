// src/preview/PreviewWindow.tsx
// Renders files sent via the OSC 9999 aiterm_render protocol.
// Supports: markdown, html, pdf, images, json, yaml, text.
// Each render request opens as a floating overlay panel.

import { useState, useEffect } from 'react'
import { marked } from 'marked'

// Sanitise marked output — strip on*=, javascript: hrefs, data: srcs.
// Avoids pulling in a heavy sanitiser library for this internal-only preview.
function sanitiseHtml(html: string): string {
  return html
    .replace(/\son\w+\s*=\s*["'][^"']*["']/gi, '')
    .replace(/href\s*=\s*["']javascript:[^"']*["']/gi, 'href="#"')
    .replace(/src\s*=\s*["']data:[^"']*["']/gi, 'src=""')
}

interface PreviewProps {
  filename: string
  ext: string
  b64: string
  onClose: () => void
}

export function PreviewWindow({ filename, ext, b64, onClose }: PreviewProps) {
  const [content, setContent] = useState<string>('')
  const [objectUrl, setObjectUrl] = useState<string>('')

  useEffect(() => {
    // Decode base64 to binary
    try {
      const binary = atob(b64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
      }

      const type = mimeType(ext)

      if (isText(ext)) {
        // Decode as UTF-8 text
        setContent(new TextDecoder().decode(bytes))
      } else {
        // Binary types (pdf, images) — create object URL
        const blob = new Blob([bytes], { type })
        const url = URL.createObjectURL(blob)
        setObjectUrl(url)
        return () => URL.revokeObjectURL(url)
      }
    } catch (e) {
      setContent(`[Error decoding file: ${e}]`)
    }
  }, [b64, ext])

  return (
    <div className="preview-overlay">
      <div className="preview-window">
        <div className="preview-header">
          <span className="preview-filename">{filename}</span>
          <button className="preview-close" onClick={onClose}>×</button>
        </div>
        <div className="preview-body">
          {renderContent(ext, content, objectUrl)}
        </div>
      </div>
    </div>
  )
}

function renderContent(ext: string, content: string, objectUrl: string) {
  switch (ext.toLowerCase()) {
    case 'md':
    case 'markdown':
    case 'rmd':
    case 'qmd':
      return (
        <div
          className="preview-markdown"
          dangerouslySetInnerHTML={{ __html: sanitiseHtml(marked.parse(content) as string) }}
        />
      )

    case 'html':
    case 'htm':
      return (
        <iframe
          className="preview-iframe"
          srcDoc={content}
          sandbox="allow-scripts allow-same-origin"
          title="HTML preview"
        />
      )

    case 'pdf':
      return objectUrl
        ? <iframe className="preview-iframe" src={objectUrl} title="PDF preview" />
        : <div className="preview-loading">Loading PDF…</div>

    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'svg':
    case 'webp':
    case 'bmp':
    case 'ico':
      return objectUrl
        ? <img className="preview-image" src={objectUrl} alt={`Preview`} />
        : <div className="preview-loading">Loading image…</div>

    case 'json':
      try {
        const parsed = JSON.parse(content)
        return (
          <pre className="preview-code preview-json">
            {JSON.stringify(parsed, null, 2)}
          </pre>
        )
      } catch {
        return <pre className="preview-code">{content}</pre>
      }

    default:
      // Plain text, logs, configs, etc.
      return <pre className="preview-code">{content}</pre>
  }
}


function mimeType(ext: string): string {
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    webp: 'image/webp',
  }
  return map[ext.toLowerCase()] ?? 'application/octet-stream'
}

function isText(ext: string): boolean {
  const text = new Set([
    'md', 'markdown', 'rmd', 'qmd', 'html', 'htm',
    'json', 'yaml', 'yml', 'txt', 'log', 'rst',
    'tex', 'latex', 'adoc', 'asciidoc', 'asc',
    'sh', 'bash', 'py', 'js', 'ts', 'css', 'conf',
  ])
  return text.has(ext.toLowerCase())
}
