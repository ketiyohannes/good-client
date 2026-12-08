import type { Address, AttachmentMeta, FolderRole } from '@shared/types'
import type { FolderState, MessageLocation } from '../db/store'

/** One message as read from a mail server, before classification. */
export interface IncomingMessage {
  folderRole: FolderRole
  uid: number | null
  messageId: string
  inReplyTo: string | null
  references: string[]
  from: Address
  to: Address[]
  cc: Address[]
  subject: string
  date: number
  seen: boolean
  starred: boolean
  bodyText: string
  bodyHtml: string | null
  attachments: AttachmentMeta[]
  headers: Record<string, string>
}

export interface OutgoingAttachment {
  filename: string
  content: Buffer
  contentType: string
  cid?: string
}

export interface OutgoingMail {
  messageId: string
  from: Address
  to: string
  cc: string
  bcc: string
  subject: string
  text: string
  html: string
  inReplyTo: string | null
  references: string[]
  attachments?: OutgoingAttachment[]
}

/** The local cache as seen by a provider during one sync pass. */
export interface SyncContext {
  getState(role: FolderRole): FolderState | null
  setState(role: FolderRole, state: FolderState): void
  /** Drops the cached folder. Called when server identifiers are no longer valid. */
  resetFolder(role: FolderRole): void
  ingest(messages: IncomingMessage[]): void
  minCachedUid(role: FolderRole): number | null
  reconcile(role: FolderRole, serverFlags: Map<number, { seen: boolean; starred: boolean }>): void
}

/**
 * The seam between the app and a mail backend. Everything above this interface
 * (classification, threading, views, rules) is provider-independent.
 */
export interface MailProvider {
  /** Throws a readable error when the credentials or servers are wrong. */
  verify(): Promise<void>
  sync(context: SyncContext): Promise<void>
  setFlags(locations: MessageLocation[], flags: { seen?: boolean; starred?: boolean }): Promise<void>
  archive(locations: MessageLocation[]): Promise<void>
  trash(locations: MessageLocation[]): Promise<void>
  send(mail: OutgoingMail): Promise<void>
  fetchAttachment(location: MessageLocation, index: number): Promise<{ filename: string; content: Buffer } | null>
  /** Registers a callback fired when the server reports new mail. */
  watch(onActivity: () => void): void
  close(): Promise<void>
}
