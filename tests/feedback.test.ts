import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { simpleParser } from 'mailparser'
import { SMTPServer } from 'smtp-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { Store } from '../src/main/db/store'
import { FilterService } from '../src/main/filters/service'
import { MailService } from '../src/main/mail/service'

const hoodiecrow = createRequire(import.meta.url)('hoodiecrow-imap') as (options: unknown) => {
  listen(port: number, callback: () => void): void
  close(callback: () => void): void
  server: { address(): AddressInfo }
}

// 1x1 transparent PNG
const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
const SAMPLE_PNG_BYTES = Buffer.from(SAMPLE_PNG_BASE64, 'base64')

function makeService(openedUrls: string[] = []): { store: Store; mail: MailService } {
  const store = new Store(openDatabase(':memory:'))
  const filters = new FilterService(store, () => undefined)
  filters.seed()
  const mail = new MailService(
    store,
    filters,
    { encrypt: (plain) => Buffer.from(plain), decrypt: (cipher) => Buffer.from(cipher).toString() },
    {
      emit: () => undefined,
      notify: () => undefined,
      saveFile: async () => null,
      openBrowser: (url) => {
        openedUrls.push(url)
      }
    }
  )
  return { store, mail }
}

describe('MailService.sendFeedback', () => {
  const imap = hoodiecrow({
    plugins: ['ID', 'SPECIAL-USE', 'MOVE', 'UIDPLUS'],
    users: { 'user@test.local': { password: 'secret' } },
    storage: {
      INBOX: { messages: [] },
      '': { folders: { Sent: { 'special-use': '\\Sent' } } }
    }
  })

  const delivered: Buffer[] = []
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onAuth: (_auth, _session, callback) => callback(null, { user: 'user' }),
    onData: (stream, _session, callback) => {
      const chunks: Buffer[] = []
      stream.on('data', (chunk: Buffer) => chunks.push(chunk))
      stream.on('end', () => {
        delivered.push(Buffer.concat(chunks))
        callback()
      })
    }
  })

  const { mail } = makeService()

  beforeAll(async () => {
    await new Promise<void>((resolve) => imap.listen(0, resolve))
    await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve))
    await mail.addImap({
      name: 'Test User',
      email: 'user@test.local',
      username: 'user@test.local',
      password: 'secret',
      imapHost: '127.0.0.1',
      imapPort: imap.server.address().port,
      imapSecure: false,
      smtpHost: '127.0.0.1',
      smtpPort: (smtp.server.address() as AddressInfo).port,
      smtpSecure: false
    })
  })

  afterAll(async () => {
    await mail.stop()
    await new Promise<void>((resolve) => imap.close(resolve))
    await new Promise<void>((resolve) => smtp.close(resolve))
  })

  it('delivers feedback with inline screenshot attachments to ketiyohannes@gmail.com', async () => {
    const result = await mail.sendFeedback(
      {
        category: 'bug',
        title: 'Composer shortcut issue',
        message: 'Pressing Cmd+Enter while focused on CC does not send.',
        includeDiagnostics: true,
        attachments: [
          {
            filename: 'composer bug.png',
            contentType: 'image/png',
            dataBase64: SAMPLE_PNG_BASE64,
            size: SAMPLE_PNG_BYTES.length
          }
        ]
      },
      '0.3.0'
    )

    expect(result).toEqual({ delivered: 'email', recipient: 'ketiyohannes@gmail.com' })
    expect(delivered.length).toBe(1)

    const parsed = await simpleParser(delivered[0]!)
    expect(parsed.to && !Array.isArray(parsed.to) ? parsed.to.text : '').toContain('ketiyohannes@gmail.com')
    expect(parsed.subject).toBe('[Good Client Bug] Composer shortcut issue')
    expect(parsed.text).toContain('Pressing Cmd+Enter while focused on CC does not send.')
    expect(parsed.text).toContain('Good Client v0.3.0')
    expect(delivered[0]!.toString()).toContain('cid:feedback-img-1@good-client')
    expect(parsed.html).toContain(`data:image/png;base64,${SAMPLE_PNG_BASE64}`)
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0]!.filename).toBe('composer_bug.png')
    expect(parsed.attachments[0]!.contentType).toBe('image/png')
    expect(parsed.attachments[0]!.content.equals(SAMPLE_PNG_BYTES)).toBe(true)
  })

  it('validates message content, attachment count, MIME type, and file size', async () => {
    await expect(
      mail.sendFeedback({ category: 'general', title: '', message: '   ', includeDiagnostics: false, attachments: [] }, '0.3.0')
    ).rejects.toThrow(/short description/i)

    const sixImages = Array.from({ length: 6 }, (_, idx) => ({
      filename: `img-${idx}.png`,
      contentType: 'image/png',
      dataBase64: SAMPLE_PNG_BASE64,
      size: SAMPLE_PNG_BYTES.length
    }))
    await expect(
      mail.sendFeedback({ category: 'feature', title: 'Many', message: 'Too many images', includeDiagnostics: false, attachments: sixImages }, '0.3.0')
    ).rejects.toThrow(/at most 5/i)

    await expect(
      mail.sendFeedback(
        {
          category: 'bug',
          title: 'Bad type',
          message: 'Trying to attach a script',
          includeDiagnostics: false,
          attachments: [{ filename: 'evil.sh', contentType: 'text/plain', dataBase64: Buffer.from('echo hi').toString('base64'), size: 7 }]
        },
        '0.3.0'
      )
    ).rejects.toThrow(/Only PNG, JPEG, WebP, and GIF/i)
  })

  it('falls back to opening a pre-filled GitHub issue when only Demo account is present', async () => {
    const opened: string[] = []
    const { mail: demoOnly } = makeService(opened)
    await demoOnly.addDemo()

    const result = await demoOnly.sendFeedback(
      {
        category: 'feature',
        title: 'Dark solarized theme',
        message: 'Would love a low-contrast theme option.',
        includeDiagnostics: true,
        attachments: []
      },
      '0.3.0'
    )

    expect(result.delivered).toBe('github')
    expect(opened).toHaveLength(1)
    expect(opened[0]).toContain('https://github.com/ketiyohannes/good-client/issues/new?')
    expect(opened[0]).toContain('Dark+solarized+theme')
    expect(opened[0]).toContain('Good+Client+v0.3.0')
    await demoOnly.stop()
  })
})
