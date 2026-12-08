import { useEffect, useMemo, useRef, useState } from 'react'
import type { Message } from '@shared/types'
import { useApp } from '../lib/state'

const REMOTE_IMAGE = /<img[^>]+src\s*=\s*["']?https?:/i
const URL_PATTERN = /(https?:\/\/[^\s<>"')\]]+)/g

/**
 * HTML mail rendered in a sandboxed frame. Scripts never run (no `allow-scripts`), and the
 * frame's own policy blocks every network request except images the user allowed.
 */
function HtmlBody({ html, allowImages }: { html: string; allowImages: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(120)

  const source = useMemo(() => {
    const images = allowImages ? 'data: cid: https: http:' : 'data: cid:'
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${images}; font-src data:">
<base target="_blank">
<style>
  html { color-scheme: light; overflow: hidden; }
  body { margin: 0; padding: 20px 22px; background: #fdfcf9; color: #1b1a17; font: 14px/1.55 -apple-system, 'Segoe UI', sans-serif; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
  a { color: #2a5db0; }
  blockquote { margin: 0 0 0 4px; padding-left: 12px; border-left: 2px solid #d9d5ca; color: #655f55; }
  pre { white-space: pre-wrap; }
</style></head><body>${html}</body></html>`
  }, [html, allowImages])

  useEffect(() => {
    const element = frame.current
    if (!element) return
    let observer: ResizeObserver | null = null
    const measure = (): void => {
      const body = element.contentDocument?.documentElement
      if (body) setHeight(Math.min(body.scrollHeight, 20_000))
    }
    const onLoad = (): void => {
      measure()
      const body = element.contentDocument?.body
      if (body) {
        observer = new ResizeObserver(measure)
        observer.observe(body)
      }
    }
    element.addEventListener('load', onLoad)
    return () => {
      element.removeEventListener('load', onLoad)
      observer?.disconnect()
    }
  }, [source])

  return (
    <iframe
      ref={frame}
      title="Message content"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={source}
      style={{ height }}
      className="block w-full rounded-md border border-line bg-[#fdfcf9]"
    />
  )
}

function Linkified({ text }: { text: string }) {
  const parts = text.split(URL_PATTERN)
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <a key={index} href={part} target="_blank" rel="noreferrer" className="text-accent-text underline decoration-accent-text/40 underline-offset-2">
            {part}
          </a>
        ) : (
          part
        )
      )}
    </>
  )
}

/** Plain-text mail in the app's own typography, with quoted history folded away. */
function TextBody({ text }: { text: string }) {
  const segments = useMemo(() => {
    const result: { quoted: boolean; lines: string[] }[] = []
    for (const line of text.replace(/\r\n/g, '\n').trimEnd().split('\n')) {
      const quoted = line.startsWith('>')
      const last = result.at(-1)
      if (last && last.quoted === quoted) last.lines.push(line)
      else result.push({ quoted, lines: [line] })
    }
    return result
  }, [text])

  return (
    <div className="selectable whitespace-pre-wrap break-words text-md">
      {segments.map((segment, index) =>
        segment.quoted ? (
          <details key={index} className="my-1">
            <summary className="inline-block cursor-pointer rounded border border-line px-1.5 font-mono text-2xs text-faint hover:text-text">
              {segment.lines.length} quoted {segment.lines.length === 1 ? 'line' : 'lines'}
            </summary>
            <div className="mt-1 border-l-2 border-line pl-3 text-muted">
              <Linkified text={segment.lines.map((line) => line.replace(/^>\s?/, '')).join('\n')} />
            </div>
          </details>
        ) : (
          <Linkified key={index} text={segment.lines.join('\n') + '\n'} />
        )
      )}
    </div>
  )
}

export function MessageBody({ message }: { message: Message }) {
  const loadRemoteImages = useApp((state) => state.settings.loadRemoteImages)
  const [imagesShown, setImagesShown] = useState(false)
  if (!message.bodyHtml) return <TextBody text={message.bodyText || '(empty message)'} />

  const blocked = !loadRemoteImages && !imagesShown && REMOTE_IMAGE.test(message.bodyHtml)
  return (
    <div>
      {blocked && (
        <div className="mb-2 flex items-center gap-3 font-mono text-xs text-faint">
          Remote images are blocked.
          <button onClick={() => setImagesShown(true)} className="text-accent-text hover:underline">
            Load for this message
          </button>
        </div>
      )}
      <HtmlBody html={message.bodyHtml} allowImages={loadRemoteImages || imagesShown} />
    </div>
  )
}
