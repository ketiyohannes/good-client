import { Marked } from 'marked'

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

const SAFE_LINK = /^(https?:|mailto:)/i

/**
 * Markdown renderer for text that may derive from untrusted mail (agent answers, drafts).
 * Raw HTML is shown as text and links are limited to web and mail addresses.
 */
const marked = new Marked({
  breaks: true,
  gfm: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens)
      return SAFE_LINK.test(href) ? `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${label}</a>` : label
    },
    image: ({ text }) => escapeHtml(text)
  }
})

export function renderMarkdown(source: string): string {
  return marked.parse(source, { async: false })
}
