import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { SMTPServer } from 'smtp-server'
import { openDatabase } from '../src/main/db/database'
import { Store } from '../src/main/db/store'
import { FilterService } from '../src/main/filters/service'
import { MailService } from '../src/main/mail/service'

// hoodiecrow-imap is an in-memory IMAP server for tests. It ships as CommonJS without types.
const hoodiecrow = createRequire(import.meta.url)('hoodiecrow-imap') as (options: unknown) => {
  listen(port: number, callback: () => void): void
  close(callback: () => void): void
  server: { address(): AddressInfo }
  appendMessage(folder: string, flags: string[], date: Date | undefined, raw: string): void
  getMailbox(path: string): { messages: { flags: string[]; raw: string }[] }
}

const raw = (headers: Record<string, string>, body: string): string =>
  `${Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n${body}\r\n`

const imap = hoodiecrow({
  plugins: ['ID', 'SPECIAL-USE', 'MOVE', 'UIDPLUS', 'IDLE', 'LITERALPLUS', 'ENABLE'],
  users: { 'dev@test.local': { password: 'secret' } },
  storage: {
    INBOX: {
      messages: [
        { raw: raw({ From: 'Ada <ada@test.local>', To: 'dev@test.local', Subject: 'Lunch?', 'Message-ID': '<lunch@test.local>', Date: 'Mon, 02 Nov 2026 10:00:00 +0000' }, 'Noon on Friday?') },
        {
          raw: raw(
            { From: 'GitHub <notifications@github.com>', To: 'dev@test.local', Subject: '[acme/api] Run failed: CI - main (abc1234)', 'Message-ID': '<acme/api/check-suites/CS_1/1@github.com>', 'X-GitHub-Reason': 'ci_activity', Date: 'Mon, 02 Nov 2026 11:00:00 +0000' },
            'Run failed for main'
          ),
          flags: ['\\Seen']
        }
      ]
    },
    '': { folders: { Sent: { 'special-use': '\\Sent' }, Archive: { 'special-use': '\\Archive' }, Trash: { 'special-use': '\\Trash' } } }
  }
})

const delivered: string[] = []
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['STARTTLS'],
  onAuth: (_auth, _session, callback) => callback(null, { user: 'dev' }),
  onData: (stream, _session, callback) => {
    let data = ''
    stream.on('data', (chunk: Buffer) => (data += chunk.toString()))
    stream.on('end', () => {
      delivered.push(data)
      callback()
    })
  }
})

const store = new Store(openDatabase(':memory:'))
const events: string[] = []
const filters = new FilterService(store, () => undefined)
filters.seed()
const mail = new MailService(
  store,
  filters,
  { encrypt: (plain) => Buffer.from(plain), decrypt: (cipher) => Buffer.from(cipher).toString() },
  { emit: (event) => void events.push(event), notify: () => undefined, saveFile: async () => null, openBrowser: () => undefined }
)

beforeAll(async () => {
  await new Promise<void>((resolve) => imap.listen(0, resolve))
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve))
})

afterAll(async () => {
  await mail.stop()
  await new Promise<void>((resolve) => imap.close(resolve))
  await new Promise<void>((resolve) => smtp.close(resolve))
})

const until = async (condition: () => boolean, label: string): Promise<void> => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

it('connects, syncs, classifies, archives, picks up new mail, and sends over IMAP and SMTP', async () => {
  const account = await mail.addImap({
    email: 'dev@test.local', name: 'Dev', username: 'dev@test.local', password: 'secret',
    imapHost: '127.0.0.1', imapPort: imap.server.address().port, imapSecure: false,
    smtpHost: '127.0.0.1', smtpPort: (smtp.server.address() as AddressInfo).port, smtpSecure: false
  })
  await mail.syncAccount(account.id)
  expect(store.getAccount(account.id)!.syncError).toBeNull()

  // Initial sync: both messages stored and sorted by content.
  expect(store.listThreads({ view: 'inbox' }).map((thread) => thread.subject)).toEqual(['Lunch?'])
  const pipeline = store.listThreads({ view: 'ci' })[0]!
  expect(pipeline).toMatchObject({ entityState: 'failed', unreadCount: 0 })

  // Marking read reaches the server.
  await mail.act(['t:<lunch@test.local>'], { type: 'read' })
  await until(() => imap.getMailbox('INBOX').messages.some((message) => message.raw.includes('Lunch?') && message.flags.includes('\\Seen')), 'the seen flag on the server')

  // Archiving moves the message to the server's archive folder.
  await mail.act([pipeline.threadKey], { type: 'archive' })
  await until(() => imap.getMailbox('Archive').messages.length === 1, 'the message to reach Archive')
  expect(imap.getMailbox('INBOX').messages).toHaveLength(1)
  expect(store.listThreads({ view: 'ci' })).toHaveLength(0)

  // Mail that arrives later is fetched incrementally and joins its thread.
  imap.appendMessage('INBOX', [], undefined, raw({ From: 'Ada <ada@test.local>', To: 'dev@test.local', Subject: 'Re: Lunch?', 'Message-ID': '<lunch2@test.local>', References: '<lunch@test.local>' }, 'Or Thursday.'))
  await mail.syncAccount(account.id)
  const thread = store.listThreads({ view: 'inbox' })[0]!
  expect(thread).toMatchObject({ messageCount: 2, unreadCount: 1, subject: 'Re: Lunch?' })
  expect(store.listThreads({ view: 'archive' })).toHaveLength(1)

  // Replying sends over SMTP with threading headers, copies to Sent, and shows in the thread.
  const latest = store.getThread(thread.threadKey).at(-1)!
  const draft = mail.replyTo(latest.id, 'reply')
  expect(draft).toMatchObject({ to: 'ada@test.local', subject: 'Re: Lunch?' })
  mail.updateDraft(draft.id, { body: 'Thursday **works**.' })
  mail.scheduleSend(draft.id, Date.now())
  mail.start()
  await until(() => delivered.length === 1, 'the SMTP delivery')
  expect(delivered[0]).toMatch(/In-Reply-To: <lunch2@test\.local>/)
  expect(delivered[0]).toMatch(/References: <lunch@test\.local> <lunch2@test\.local>/)
  expect(delivered[0]).toContain('<strong>works</strong>')
  expect(delivered[0]).toContain('> Or Thursday.')
  await until(() => store.listDrafts().length === 0, 'the draft to be removed')
  await until(() => imap.getMailbox('Sent').messages.length === 1, 'the copy in Sent')
  expect(store.getThread(thread.threadKey).map((message) => message.folderRole)).toEqual(['inbox', 'inbox', 'sent'])

  // A later sync sees the copy in Sent and does not duplicate the local one.
  await mail.syncAccount(account.id)
  expect(store.getThread(thread.threadKey)).toHaveLength(3)
}, 30_000)
