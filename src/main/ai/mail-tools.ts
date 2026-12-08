import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { FILTER_ICONS, INBOX_ID, SYSTEM_VIEWS, type Message, type ThreadSummary } from '@shared/types'
import type { Store } from '../db/store'
import type { FilterService } from '../filters/service'
import type { MailService } from '../mail/service'
import type { MailToolDefinition } from './backend'

/** Names of the tools the agent may call, without the MCP server prefix. */
export const MAIL_TOOL_NAMES = ['search_mail', 'list_threads', 'read_thread', 'create_draft', 'propose_rule'] as const
export const MAIL_SERVER_NAME = 'mail'

const MAX_BODY_CHARS = 6_000

const conditionShape = z.object({
  field: z.enum(['from', 'to', 'subject', 'body', 'account', 'kind', 'entityState', 'header', 'attachment', 'filter']),
  op: z.enum(['contains', 'not_contains', 'equals', 'matches']).describe('"matches" takes a regular expression'),
  value: z.string().min(1)
})

/** A filter as the agent may describe it. The `filter` field is excluded: a filter cannot test its own result. */
export const filterSchema = z.object({
  name: z.string().min(1),
  icon: z.enum(FILTER_ICONS).catch('tag'),
  match: z.enum(['all', 'any']),
  conditions: z.array(conditionShape.refine((condition) => condition.field !== 'filter')).min(1)
})

/** The condition vocabulary, for prompts that ask the agent to write filters or rules. */
export const CONDITION_REFERENCE = [
  'Fields: from (name and address), to (To and Cc addresses), subject, body, account (the receiving address), kind, entityState, header (retained headers as "name: value" lines), attachment (file names).',
  'kind is the detected message type: person, pull_request, ci, issue, deploy, security, newsletter, automated.',
  'entityState values: open, merged, closed, approved, changes_requested, failed, passed, cancelled, running.',
  'Operators: contains, not_contains, equals, matches (regular expression). Matching is case-insensitive.'
].join('\n')

export const ruleShape = {
  name: z.string().min(1).describe('Short rule name'),
  match: z.enum(['all', 'any']).describe('Whether all or any of the conditions must hold'),
  conditions: z
    .array(conditionShape)
    .min(1),
  actions: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('move'), filterId: z.string().min(1).describe('A filter id, or "inbox"') }),
        z.object({ type: z.literal('archive') }),
        z.object({ type: z.literal('mark_read') }),
        z.object({ type: z.literal('star') }),
        z.object({ type: z.literal('snooze'), hours: z.number().positive() }),
        z.object({ type: z.literal('notify') }),
        z.object({ type: z.literal('ai_draft'), instruction: z.string().min(1) })
      ])
    )
    .min(1)
}
export const ruleSchema = z.object(ruleShape)

function describeThread(thread: ThreadSummary): string {
  const state = thread.entityState ? ` [${thread.entityState}]` : ''
  const unread = thread.unreadCount > 0 ? ' (unread)' : ''
  return [
    `threadKey: ${thread.threadKey}`,
    `subject: ${thread.subject}${state}${unread}`,
    `from: ${thread.participants.join(', ')}`,
    `view: ${thread.filterId} · ${new Date(thread.lastDate).toISOString()}`,
    `preview: ${thread.snippet}`
  ].join('\n')
}

export function describeMessage(message: Message): string {
  const body = message.bodyText.length > MAX_BODY_CHARS ? `${message.bodyText.slice(0, MAX_BODY_CHARS)}\n[truncated]` : message.bodyText
  return [
    `From: ${message.from.name} <${message.from.address}>`,
    `To: ${message.to.map((entry) => entry.address).join(', ')}`,
    `Date: ${new Date(message.date).toISOString()}`,
    `Subject: ${message.subject}`,
    '',
    body.trim()
  ].join('\n')
}

function text(value: string): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text: value }] }
}

function describeAvailableViews(filters: FilterService): string {
  return [
    `${INBOX_ID} (mail no filter claimed)`,
    ...filters.list().filter((filter) => filter.enabled).map((filter) => `${filter.id} (${filter.name})`),
    ...SYSTEM_VIEWS.filter((view) => view.id !== 'drafts').map((view) => view.id)
  ].join(', ')
}

/**
 * Direct in-process definitions for the five safe mail tools, used by API-key backends.
 * Shares the exact same behavior and safety boundary as the MCP server: no tool can send mail.
 */
export function createMailTools(
  store: Store,
  mail: MailService,
  filters: FilterService,
  onRulesChanged: () => void
): MailToolDefinition[] {
  const views = describeAvailableViews(filters)
  return [
    {
      name: 'search_mail',
      description: 'Full-text search over all mail in every account. Returns matching threads, newest first.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search terms' },
          limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Maximum threads to return (default 10)' }
        },
        required: ['query']
      },
      execute: async (args) => {
        const query = String(args.query ?? '').trim()
        if (!query) return 'Provide a non-empty search query.'
        const limit = typeof args.limit === 'number' ? Math.min(30, Math.max(1, Math.trunc(args.limit))) : 10
        const threads = store.listThreads({ view: 'search', search: query, limit })
        return threads.length > 0 ? threads.map(describeThread).join('\n\n') : 'No mail matches that search.'
      }
    },
    {
      name: 'list_threads',
      description: `Lists the newest threads in one view of the unified inbox. Views: ${views}.`,
      parameters: {
        type: 'object',
        properties: {
          view: { type: 'string', description: 'A view id from the list in the tool description' },
          limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Maximum threads to return (default 15)' }
        },
        required: ['view']
      },
      execute: async (args) => {
        const view = String(args.view ?? '').trim()
        if (!view || view === 'search' || view === 'drafts') return 'Use search_mail to search.'
        const limit = typeof args.limit === 'number' ? Math.min(30, Math.max(1, Math.trunc(args.limit))) : 15
        const threads = store.listThreads({ view, limit })
        return threads.length > 0 ? threads.map(describeThread).join('\n\n') : 'That view is empty or does not exist.'
      }
    },
    {
      name: 'read_thread',
      description: 'Returns every message of a thread, oldest first.',
      parameters: {
        type: 'object',
        properties: {
          threadKey: { type: 'string', description: 'The threadKey returned by list_threads or search_mail' }
        },
        required: ['threadKey']
      },
      execute: async (args) => {
        const threadKey = String(args.threadKey ?? '').trim()
        const messages = store.getThread(threadKey)
        return messages.length > 0 ? messages.map(describeMessage).join('\n\n-----\n\n') : 'No thread has that key.'
      }
    },
    {
      name: 'create_draft',
      description:
        'Saves a draft for the user to review. This never sends mail. Pass replyToThreadKey to answer the latest message of a thread; the recipients and subject are then filled in automatically.',
      parameters: {
        type: 'object',
        properties: {
          body: { type: 'string', description: 'Markdown body, without a quoted original' },
          to: { type: 'string', description: 'Comma-separated recipients. Ignored for replies.' },
          subject: { type: 'string' },
          replyToThreadKey: { type: 'string' }
        },
        required: ['body']
      },
      execute: async (args) => {
        const body = String(args.body ?? '')
        if (!body.trim()) return 'Draft body cannot be empty.'
        const replyToThreadKey = typeof args.replyToThreadKey === 'string' && args.replyToThreadKey.trim() ? args.replyToThreadKey.trim() : undefined
        if (replyToThreadKey) {
          const latest = store.getThread(replyToThreadKey).findLast((message) => message.folderRole === 'inbox')
          if (!latest) return 'No thread has that key.'
          const draft = mail.replyTo(latest.id, 'reply')
          mail.updateDraft(draft.id, { body }, 'ai')
          return `Draft saved as a reply to "${latest.subject}". The user will review it before sending.`
        }
        mail.createDraft({
          to: typeof args.to === 'string' ? args.to : '',
          subject: typeof args.subject === 'string' ? args.subject : '',
          body
        })
        return 'Draft saved. The user will review it before sending.'
      }
    },
    {
      name: 'propose_rule',
      description: `Proposes an automation rule. The rule is saved disabled; the user reviews and enables it in Settings. Rules run on each new inbox message. A "move" action takes one of these view ids: ${views}.`,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short rule name' },
          match: { type: 'string', enum: ['all', 'any'] },
          conditions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string', enum: ['from', 'to', 'subject', 'body', 'account', 'kind', 'entityState', 'header', 'attachment', 'filter'] },
                op: { type: 'string', enum: ['contains', 'not_contains', 'equals', 'matches'] },
                value: { type: 'string' }
              },
              required: ['field', 'op', 'value']
            }
          },
          actions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['move', 'archive', 'mark_read', 'star', 'snooze', 'notify', 'ai_draft'] },
                filterId: { type: 'string' },
                hours: { type: 'number' },
                instruction: { type: 'string' }
              },
              required: ['type']
            }
          }
        },
        required: ['name', 'match', 'conditions', 'actions']
      },
      execute: async (args) => {
        const parsed = ruleSchema.safeParse(args)
        if (!parsed.success) return `Invalid rule: ${parsed.error.issues[0]?.message ?? 'check fields'}`
        const rule = parsed.data
        const unknown = rule.actions.find((action) => action.type === 'move' && !filters.exists(action.filterId))
        if (unknown) return 'That rule moves mail to a view that does not exist. Use one of the listed view ids.'
        store.saveRule({ ...rule, enabled: false, source: 'ai' } as Parameters<Store['saveRule']>[0])
        onRulesChanged()
        return `Rule "${rule.name}" saved as disabled. The user enables it under Settings → Automation.`
      }
    }
  ]
}

function buildServer(store: Store, mail: MailService, filters: FilterService, onRulesChanged: () => void): McpServer {
  const server = new McpServer({ name: 'good-client-mail', version: '1.0.0' })
  const views = describeAvailableViews(filters)

  server.registerTool(
    'search_mail',
    {
      description: 'Full-text search over all mail in every account. Returns matching threads, newest first.',
      inputSchema: { query: z.string().min(1), limit: z.number().int().min(1).max(30).optional() }
    },
    async ({ query, limit }) => {
      const threads = store.listThreads({ view: 'search', search: query, limit: limit ?? 10 })
      return text(threads.length > 0 ? threads.map(describeThread).join('\n\n') : 'No mail matches that search.')
    }
  )

  server.registerTool(
    'list_threads',
    {
      description: `Lists the newest threads in one view of the unified inbox. Views: ${views}.`,
      inputSchema: { view: z.string().min(1).describe('A view id from the list in the tool description'), limit: z.number().int().min(1).max(30).optional() }
    },
    async ({ view, limit }) => {
      if (view === 'search' || view === 'drafts') return text('Use search_mail to search.')
      const threads = store.listThreads({ view, limit: limit ?? 15 })
      return text(threads.length > 0 ? threads.map(describeThread).join('\n\n') : 'That view is empty or does not exist.')
    }
  )

  server.registerTool(
    'read_thread',
    {
      description: 'Returns every message of a thread, oldest first.',
      inputSchema: { threadKey: z.string().min(1) }
    },
    async ({ threadKey }) => {
      const messages = store.getThread(threadKey)
      return text(messages.length > 0 ? messages.map(describeMessage).join('\n\n-----\n\n') : 'No thread has that key.')
    }
  )

  server.registerTool(
    'create_draft',
    {
      description:
        'Saves a draft for the user to review. This never sends mail. Pass replyToThreadKey to answer the latest message of a thread; the recipients and subject are then filled in automatically.',
      inputSchema: {
        body: z.string().min(1).describe('Markdown body, without a quoted original'),
        to: z.string().optional().describe('Comma-separated recipients. Ignored for replies.'),
        subject: z.string().optional(),
        replyToThreadKey: z.string().optional()
      }
    },
    async ({ body, to, subject, replyToThreadKey }) => {
      if (replyToThreadKey) {
        const latest = store.getThread(replyToThreadKey).findLast((message) => message.folderRole === 'inbox')
        if (!latest) return text('No thread has that key.')
        const draft = mail.replyTo(latest.id, 'reply')
        mail.updateDraft(draft.id, { body }, 'ai')
        return text(`Draft saved as a reply to "${latest.subject}". The user will review it before sending.`)
      }
      mail.createDraft({ to: to ?? '', subject: subject ?? '', body })
      return text('Draft saved. The user will review it before sending.')
    }
  )

  server.registerTool(
    'propose_rule',
    {
      description:
        `Proposes an automation rule. The rule is saved disabled; the user reviews and enables it in Settings. Rules run on each new inbox message. A "move" action takes one of these view ids: ${views}.`,
      inputSchema: ruleShape
    },
    async (rule) => {
      const unknown = rule.actions.find((action) => action.type === 'move' && !filters.exists(action.filterId))
      if (unknown) return text('That rule moves mail to a view that does not exist. Use one of the listed view ids.')
      store.saveRule({ ...(rule as z.infer<typeof ruleSchema>), enabled: false, source: 'ai' } as Parameters<Store['saveRule']>[0])
      onRulesChanged()
      return text(`Rule "${rule.name}" saved as disabled. The user enables it under Settings → Automation.`)
    }
  )

  return server
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : undefined
}

/**
 * A loopback MCP server that exposes the mailbox to the agent backends.
 * Both backends connect over HTTP, so one tool set serves Claude and Codex.
 * The URL carries a random secret, which keeps other local processes out.
 */
export class MailToolsServer {
  private server: Server | null = null
  private endpoint: string | null = null
  private readonly path = `/mcp/${randomBytes(24).toString('hex')}`

  constructor(
    private readonly store: Store,
    private readonly mail: MailService,
    private readonly filters: FilterService,
    private readonly onRulesChanged: () => void
  ) {}

  /** Starts the server on first use and returns its URL. */
  async url(): Promise<string> {
    if (this.endpoint) return this.endpoint
    const server = createServer((request, response) => void this.handle(request, response))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    this.server = server
    this.endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}${this.path}`
    return this.endpoint
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.url !== this.path) {
      response.writeHead(404).end()
      return
    }
    if (request.method !== 'POST') {
      // Stateless mode: there is no session stream to open or close.
      response.writeHead(405, { Allow: 'POST' }).end()
      return
    }
    try {
      const server = buildServer(this.store, this.mail, this.filters, this.onRulesChanged)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      response.on('close', () => {
        void transport.close()
        void server.close()
      })
      await server.connect(transport)
      await transport.handleRequest(request, response, await readBody(request))
    } catch {
      if (!response.headersSent) response.writeHead(500).end()
    }
  }

  stop(): void {
    this.server?.close()
    this.server = null
    this.endpoint = null
  }
}
