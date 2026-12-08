import type { MessageFacts } from '@shared/conditions'
import type { Address, AttachmentMeta, EntityState, MessageKind } from '@shared/types'

export interface FactSource {
  from: Address
  to: Address[]
  cc: Address[]
  subject: string
  bodyText: string
  headers: Record<string, string>
  attachments: AttachmentMeta[]
  kind: MessageKind
  entityState: EntityState | null
  filterId: string
}

/** Flattens a message into the strings that filter and rule conditions test. */
export function messageFacts(source: FactSource, accountEmail: string): MessageFacts {
  return {
    from: `${source.from.name} ${source.from.address}`,
    to: [...source.to, ...source.cc].map((address) => address.address).join(' '),
    subject: source.subject,
    body: source.bodyText,
    account: accountEmail,
    kind: source.kind,
    entityState: source.entityState ?? '',
    header: Object.entries(source.headers)
      .map(([name, value]) => `${name}: ${value}`)
      .join('\n'),
    attachment: source.attachments.map((attachment) => attachment.filename).join('\n'),
    filter: source.filterId
  }
}
