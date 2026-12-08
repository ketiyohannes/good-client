import { ImapFlow, type ListResponse } from 'imapflow'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import nodemailer, { type Transporter } from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import type { Address, FolderRole } from '@shared/types'
import { RETAINED_HEADERS } from '../classify/classifier'
import type { MessageLocation } from '../db/store'
import type { IncomingMessage, MailProvider, OutgoingMail, SyncContext } from './provider'

export interface ImapConfig {
  email: string
  username: string
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
}

/** How the provider signs in: a stored password, or an OAuth access token fetched on demand. */
export type ImapCredentials = { type: 'password'; password: string } | { type: 'oauth'; accessToken: () => Promise<string>; invalidate: () => void }

/** Messages fetched per folder on the first sync. Later syncs fetch everything new. */
const INITIAL_FETCH_LIMIT = 300
const INGEST_BATCH_SIZE = 25
/** Servers that store sent mail themselves; appending would create duplicates. */
const SELF_SAVING_SMTP = /gmail\.com$|office365\.com$|outlook\.com$/

interface FolderPaths {
  inbox: string
  sent: string | null
  archive: string | null
  trash: string | null
}

function toAddresses(value: AddressObject | AddressObject[] | undefined): Address[] {
  const objects = value === undefined ? [] : Array.isArray(value) ? value : [value]
  return objects.flatMap((object) =>
    object.value.filter((entry) => entry.address).map((entry) => ({ name: entry.name ?? '', address: entry.address! }))
  )
}

function retainedHeaders(parsed: ParsedMail): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const { key, line } of parsed.headerLines) {
    if ((RETAINED_HEADERS as readonly string[]).includes(key)) {
      headers[key] = line.slice(line.indexOf(':') + 1).replace(/\s+/g, ' ').trim()
    }
  }
  return headers
}

export function toIncoming(
  parsed: ParsedMail,
  position: { folderRole: FolderRole; uid: number | null; flags: Set<string>; fallbackDate: Date }
): IncomingMessage {
  const references = parsed.references === undefined ? [] : Array.isArray(parsed.references) ? parsed.references : [parsed.references]
  const from = toAddresses(parsed.from)[0] ?? { name: '', address: 'unknown@invalid' }
  const date = parsed.date ?? position.fallbackDate
  return {
    folderRole: position.folderRole,
    uid: position.uid,
    // Mail without a Message-ID still needs a stable identity for de-duplication.
    messageId: parsed.messageId ?? `<generated-${position.folderRole}-${position.uid}-${date.getTime()}@local>`,
    inReplyTo: parsed.inReplyTo ?? null,
    references,
    from,
    to: toAddresses(parsed.to),
    cc: toAddresses(parsed.cc),
    subject: parsed.subject ?? '',
    date: date.getTime(),
    seen: position.flags.has('\\Seen'),
    starred: position.flags.has('\\Flagged'),
    bodyText: parsed.text ?? '',
    bodyHtml: parsed.html === false ? null : (parsed.html ?? null),
    attachments: parsed.attachments
      .filter((attachment) => attachment.contentDisposition !== 'inline' || !attachment.cid)
      .map((attachment) => ({
        filename: attachment.filename ?? 'attachment',
        contentType: attachment.contentType,
        size: attachment.size
      })),
    headers: retainedHeaders(parsed)
  }
}

function describeError(error: unknown, oauth: boolean): string {
  const record = error as { authenticationFailed?: boolean; responseText?: string; code?: string; message?: string }
  if (record.authenticationFailed || record.code === 'EAUTH') {
    return oauth
      ? 'The mail server rejected the sign-in. Reconnect the account, and check that IMAP access is enabled for it.'
      : 'Sign-in was rejected. Check the username and app password.'
  }
  if (record.code === 'ENOTFOUND') return 'The mail server could not be found. Check the host name.'
  if (record.code === 'ETIMEDOUT' || record.code === 'ECONNREFUSED') return 'The mail server did not respond. Check the host and port.'
  return record.responseText ?? record.message ?? 'Unknown mail server error'
}

export class ImapProvider implements MailProvider {
  private client: ImapFlow | null = null
  private connecting: Promise<ImapFlow> | null = null
  private paths: FolderPaths | null = null
  private onActivity: (() => void) | null = null

  constructor(
    private readonly config: ImapConfig,
    private readonly credentials: ImapCredentials
  ) {}

  private get oauth(): boolean {
    return this.credentials.type === 'oauth'
  }

  private async auth(): Promise<{ user: string; pass: string } | { user: string; accessToken: string }> {
    const user = this.config.username
    return this.credentials.type === 'password' ? { user, pass: this.credentials.password } : { user, accessToken: await this.credentials.accessToken() }
  }

  private async connect(): Promise<ImapFlow> {
    if (this.client?.usable) return this.client
    this.connecting ??= (async () => {
      const client = new ImapFlow({
        host: this.config.imapHost,
        port: this.config.imapPort,
        secure: this.config.imapSecure,
        auth: await this.auth(),
        logger: false
      })
      // Without a listener a dropped socket would crash the process.
      client.on('error', () => undefined)
      client.on('close', () => {
        if (this.client === client) this.client = null
      })
      client.on('exists', () => this.onActivity?.())
      try {
        await client.connect()
      } catch (error) {
        // A rejected token may have been revoked early; the next attempt fetches a fresh one.
        if (this.credentials.type === 'oauth') this.credentials.invalidate()
        throw new Error(describeError(error, this.oauth))
      }
      this.client = client
      return client
    })().finally(() => {
      this.connecting = null
    })
    return this.connecting
  }

  private async folders(client: ImapFlow): Promise<FolderPaths> {
    if (this.paths) return this.paths
    const list: ListResponse[] = await client.list()
    const bySpecialUse = (use: string): string | null => list.find((folder) => folder.specialUse === use)?.path ?? null
    const byName = (pattern: RegExp): string | null => list.find((folder) => pattern.test(folder.name))?.path ?? null
    this.paths = {
      inbox: 'INBOX',
      sent: bySpecialUse('\\Sent') ?? byName(/^sent( items| mail| messages)?$/i),
      // Gmail has no archive folder: moving a message to All Mail removes it from the inbox.
      archive: bySpecialUse('\\Archive') ?? bySpecialUse('\\All') ?? byName(/^archive$/i),
      trash: bySpecialUse('\\Trash') ?? byName(/^(trash|deleted( items| messages)?)$/i)
    }
    return this.paths
  }

  private pathFor(paths: FolderPaths, role: FolderRole): string | null {
    return role === 'inbox' ? paths.inbox : paths.sent
  }

  async verify(): Promise<void> {
    const client = await this.connect()
    await this.folders(client)
    const transport = await this.transport()
    try {
      await transport.verify()
    } catch (error) {
      throw new Error(`Receiving works, but sending failed: ${describeError(error, this.oauth)}`)
    } finally {
      transport.close()
    }
  }

  async sync(context: SyncContext): Promise<void> {
    const client = await this.connect()
    const paths = await this.folders(client)
    // The inbox goes last so the connection stays selected on it and idles for new mail.
    for (const role of ['sent', 'inbox'] as const) {
      const path = this.pathFor(paths, role)
      if (path) await this.syncFolder(client, context, role, path)
    }
  }

  private async syncFolder(client: ImapFlow, context: SyncContext, role: FolderRole, path: string): Promise<void> {
    const lock = await client.getMailboxLock(path)
    try {
      const mailbox = client.mailbox
      if (!mailbox) return
      const uidValidity = String(mailbox.uidValidity)
      let state = context.getState(role)
      if (state && state.uidValidity !== uidValidity) {
        context.resetFolder(role)
        state = null
      }
      const previousLastUid = state?.lastUid ?? 0
      let lastUid = previousLastUid

      if (mailbox.exists > 0) {
        const initial = state === null
        const range = initial ? `${Math.max(1, mailbox.exists - INITIAL_FETCH_LIMIT + 1)}:*` : `${previousLastUid + 1}:*`
        let batch: IncomingMessage[] = []
        for await (const item of client.fetch(range, { uid: true, flags: true, internalDate: true, source: true }, { uid: !initial })) {
          // `n:*` always returns the newest message, even when its UID is below n.
          if (item.uid <= previousLastUid || !item.source) continue
          const parsed = await simpleParser(item.source)
          const internalDate = item.internalDate instanceof Date ? item.internalDate : new Date(item.internalDate ?? Date.now())
          batch.push(toIncoming(parsed, { folderRole: role, uid: item.uid, flags: item.flags ?? new Set(), fallbackDate: internalDate }))
          lastUid = Math.max(lastUid, item.uid)
          if (batch.length >= INGEST_BATCH_SIZE) {
            context.ingest(batch)
            batch = []
          }
        }
        if (batch.length > 0) context.ingest(batch)
      }
      context.setState(role, { path, uidValidity, lastUid })

      if (state !== null) {
        const serverFlags = new Map<number, { seen: boolean; starred: boolean }>()
        const minUid = context.minCachedUid(role)
        if (mailbox.exists > 0 && minUid !== null) {
          for await (const item of client.fetch(`${minUid}:*`, { uid: true, flags: true }, { uid: true })) {
            serverFlags.set(item.uid, { seen: item.flags?.has('\\Seen') ?? false, starred: item.flags?.has('\\Flagged') ?? false })
          }
        }
        context.reconcile(role, serverFlags)
      }
    } finally {
      lock.release()
    }
  }

  /** Runs `work` once per folder with the server UIDs of the given messages. */
  private async eachFolder(
    locations: MessageLocation[],
    work: (client: ImapFlow, uids: string, paths: FolderPaths) => Promise<void>
  ): Promise<void> {
    const client = await this.connect()
    const paths = await this.folders(client)
    for (const role of ['inbox', 'sent'] as const) {
      const uids = locations.filter((location) => location.folderRole === role && location.uid !== null).map((location) => location.uid)
      const path = this.pathFor(paths, role)
      if (uids.length === 0 || !path) continue
      const lock = await client.getMailboxLock(path)
      try {
        await work(client, uids.join(','), paths)
      } finally {
        lock.release()
      }
    }
  }

  async setFlags(locations: MessageLocation[], flags: { seen?: boolean; starred?: boolean }): Promise<void> {
    await this.eachFolder(locations, async (client, uids) => {
      for (const [value, flag] of [[flags.seen, '\\Seen'], [flags.starred, '\\Flagged']] as const) {
        if (value === true) await client.messageFlagsAdd(uids, [flag], { uid: true })
        if (value === false) await client.messageFlagsRemove(uids, [flag], { uid: true })
      }
    })
  }

  async archive(locations: MessageLocation[]): Promise<void> {
    const inbox = locations.filter((location) => location.folderRole === 'inbox')
    await this.eachFolder(inbox, async (client, uids, paths) => {
      if (!paths.archive) {
        await client.mailboxCreate('Archive')
        paths.archive = 'Archive'
      }
      await client.messageMove(uids, paths.archive, { uid: true })
    })
  }

  async trash(locations: MessageLocation[]): Promise<void> {
    await this.eachFolder(locations, async (client, uids, paths) => {
      if (paths.trash) await client.messageMove(uids, paths.trash, { uid: true })
      else await client.messageDelete(uids, { uid: true })
    })
  }

  private async transport(): Promise<Transporter> {
    const auth = await this.auth()
    return nodemailer.createTransport({
      host: this.config.smtpHost,
      port: this.config.smtpPort,
      secure: this.config.smtpSecure,
      auth: 'pass' in auth ? auth : { type: 'OAuth2', user: auth.user, accessToken: auth.accessToken }
    })
  }

  async send(mail: OutgoingMail): Promise<void> {
    const options = {
      messageId: mail.messageId,
      from: { name: mail.from.name, address: mail.from.address },
      to: mail.to,
      cc: mail.cc || undefined,
      bcc: mail.bcc || undefined,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      inReplyTo: mail.inReplyTo ?? undefined,
      references: mail.references.length > 0 ? mail.references : undefined,
      attachments: mail.attachments?.map((attachment) => ({
        filename: attachment.filename,
        content: attachment.content,
        contentType: attachment.contentType,
        cid: attachment.cid
      }))
    }
    const transport = await this.transport()
    try {
      await transport.sendMail(options)
    } catch (error) {
      throw new Error(describeError(error, this.oauth))
    } finally {
      transport.close()
    }

    if (SELF_SAVING_SMTP.test(this.config.smtpHost)) return
    // The message is already delivered, so a failed copy to Sent must not fail the send.
    try {
      const client = await this.connect()
      const paths = await this.folders(client)
      if (!paths.sent) return
      const raw = await new MailComposer(options).compile().build()
      await client.append(paths.sent, raw, ['\\Seen'])
    } catch {
      // The local copy stored by the mail service still shows the message.
    }
  }

  async fetchAttachment(location: MessageLocation, index: number): Promise<{ filename: string; content: Buffer } | null> {
    if (location.uid === null) return null
    const client = await this.connect()
    const paths = await this.folders(client)
    const path = this.pathFor(paths, location.folderRole)
    if (!path) return null
    const lock = await client.getMailboxLock(path)
    try {
      const item = await client.fetchOne(String(location.uid), { source: true }, { uid: true })
      if (!item || !item.source) return null
      const parsed = await simpleParser(item.source)
      const attachments = parsed.attachments.filter((attachment) => attachment.contentDisposition !== 'inline' || !attachment.cid)
      const attachment = attachments[index]
      return attachment ? { filename: attachment.filename ?? 'attachment', content: attachment.content } : null
    } finally {
      lock.release()
    }
  }

  watch(onActivity: () => void): void {
    this.onActivity = onActivity
  }

  async close(): Promise<void> {
    const client = this.client
    this.client = null
    this.onActivity = null
    if (client) await client.logout().catch(() => undefined)
  }
}
