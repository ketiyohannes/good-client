import { classify } from '../classify/classifier'
import { INBOX_ID } from '@shared/types'
import type { NewMessage } from '../db/store'
import type { FactSource } from '../filters/facts'
import type { IncomingMessage } from './provider'

const SNIPPET_LENGTH = 180

/** Collapses whitespace and drops quoted reply text so the preview shows new content. */
export function makeSnippet(bodyText: string): string {
  const lines = bodyText.split('\n').filter((line) => !line.startsWith('>') && !/^On .+ wrote:$/.test(line.trim()))
  return lines.join(' ').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_LENGTH)
}

/**
 * Turns a provider message into a stored message: detects what it is, lets `assign` pick the
 * filter that claims it, and assigns its thread.
 * Notifications about the same PR, issue, or pipeline share one thread regardless of account;
 * ordinary mail threads by the root of its reference chain.
 */
export function toNewMessage(accountId: string, incoming: IncomingMessage, assign: (source: FactSource) => string): NewMessage {
  const classification = classify({
    fromAddress: incoming.from.address,
    fromName: incoming.from.name,
    subject: incoming.subject,
    bodyText: incoming.bodyText,
    headers: incoming.headers
  })
  const root = incoming.references[0] ?? incoming.inReplyTo ?? incoming.messageId
  const received = incoming.folderRole === 'inbox'
  const entity = received ? classification.entity : null
  const kind = received ? classification.kind : 'person'
  const entityState = received ? classification.state : null

  return {
    accountId,
    folderRole: incoming.folderRole,
    uid: incoming.uid,
    messageId: incoming.messageId,
    threadKey: entity?.key ?? `t:${root}`,
    from: incoming.from,
    to: incoming.to,
    cc: incoming.cc,
    subject: incoming.subject || '(no subject)',
    snippet: makeSnippet(incoming.bodyText),
    date: incoming.date,
    seen: incoming.seen,
    starred: incoming.starred,
    bodyText: incoming.bodyText,
    bodyHtml: incoming.bodyHtml,
    attachments: incoming.attachments,
    headers: incoming.headers,
    filterId: received
      ? assign({
          from: incoming.from,
          to: incoming.to,
          cc: incoming.cc,
          subject: incoming.subject,
          bodyText: incoming.bodyText,
          headers: incoming.headers,
          attachments: incoming.attachments,
          kind,
          entityState,
          filterId: INBOX_ID
        })
      : INBOX_ID,
    kind,
    entityKind: entity?.kind ?? null,
    entityRef: entity?.ref ?? null,
    entityUrl: entity?.url ?? null,
    entityState
  }
}
