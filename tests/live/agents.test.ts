// Live checks against the signed-in subscription backends. Run with `pnpm test:live`.
import { expect, it } from 'vitest'
import { AntigravityBackend } from '../../src/main/ai/antigravity-backend'
import type { AgentBackend } from '../../src/main/ai/backend'
import { ClaudeBackend } from '../../src/main/ai/claude-backend'
import { CodexBackend } from '../../src/main/ai/codex-backend'
import { CursorBackend } from '../../src/main/ai/cursor-backend'
import { MailToolsServer } from '../../src/main/ai/mail-tools'
import { OpenCodeBackend } from '../../src/main/ai/opencode-backend'
import { openDatabase } from '../../src/main/db/database'
import { Store } from '../../src/main/db/store'
import { FilterService } from '../../src/main/filters/service'
import { MailService } from '../../src/main/mail/service'

const store = new Store(openDatabase(':memory:'))
const filters = new FilterService(store, () => undefined)
filters.seed()
const mail = new MailService(
  store,
  filters,
  { encrypt: () => new Uint8Array(), decrypt: () => '' },
  { emit: () => undefined, notify: () => undefined, saveFile: async () => null, openBrowser: () => undefined }
)
const tools = new MailToolsServer(store, mail, filters, () => undefined)
const account = mail.addDemo()

const backends: AgentBackend[] = [
  new AntigravityBackend(),
  new ClaudeBackend(),
  new CodexBackend(),
  new OpenCodeBackend(),
  new CursorBackend()
]

for (const backend of backends) {
  it(`${backend.id}: detects subscription, lists models, answers and uses mail tools`, async () => {
    await mail.syncAccount(account.id)
    const detection = await backend.detect()
    if (!detection.available) {
      // Skip backends that are not installed or signed in on this machine.
      return
    }
    expect(detection.models.length).toBeGreaterThan(0)
    const model = detection.defaultModel

    let streamed = ''
    const plain = await backend.run({
      system: 'Reply with exactly the word PONG.',
      prompt: 'ping',
      model,
      mailToolsUrl: null,
      signal: new AbortController().signal,
      onDelta: (d) => (streamed += d)
    })
    expect(plain).toContain('PONG')
    expect(streamed).toContain('PONG')

    const before = store.listDrafts().length
    const answer = await backend.run({
      system: 'You are a mail assistant. Use the mail tools.',
      prompt: 'Search the mail for "idempotency", then save a reply draft on that pull request thread saying "Will fix the transaction today." Finally tell me the pull request number.',
      model,
      mailToolsUrl: await tools.url(),
      signal: new AbortController().signal
    })
    expect(answer).toContain('412')
    const drafts = store.listDrafts()
    expect(drafts.length).toBe(before + 1)
    expect(drafts[0]).toMatchObject({ threadKey: 'github:acme/api:pull:412', subject: expect.stringContaining('Re:') })
    expect(drafts[0]!.body).toMatch(/transaction/i)
    store.deleteDraft(drafts[0]!.id)
  }, 240_000)
}
