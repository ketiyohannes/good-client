import type { Address } from '@shared/types'
import type { IncomingMessage, MailProvider, SyncContext } from './provider'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Fixture {
  minutesAgo: number
  from: Address
  subject: string
  body: string
  messageId: string
  references?: string[]
  headers?: Record<string, string>
  seen?: boolean
  starred?: boolean
  html?: string
}

const GITHUB: Address = { name: 'GitHub', address: 'notifications@github.com' }
const github = (name: string): Address => ({ name, address: 'notifications@github.com' })

function fixtures(owner: string): Fixture[] {
  return [
    {
      minutesAgo: 6,
      from: github('Mara Lindqvist'),
      subject: '[acme/api] Add idempotency keys to payment intents (PR #412)',
      body: '@mlindqvist requested changes on this pull request.\n\nThe retry path in `intents/create.ts` still writes twice when the key lookup times out. Can we wrap lookup and insert in one transaction?\n\n> +  const existing = await keys.find(key)\n> +  if (existing) return existing.response',
      messageId: '<acme/api/pull/412/review/2201@github.com>',
      headers: { 'x-github-reason': 'author' }
    },
    {
      minutesAgo: 190,
      from: github('Dev Okafor'),
      subject: '[acme/api] Add idempotency keys to payment intents (PR #412)',
      body: 'Nice. One question on TTL: 24h matches Stripe, but our refund window is 72h. Worth making it configurable?',
      messageId: '<acme/api/pull/412/c1998@github.com>',
      headers: { 'x-github-reason': 'author' },
      seen: true
    },
    {
      minutesAgo: 14,
      from: GITHUB,
      subject: '[acme/api] Run failed: CI - feat/idempotency (a41c9e2)',
      body: 'Run failed for feat/idempotency (a41c9e2)\n\nJobs:\n  test (node 22)  failed in 3m 12s\n  lint           succeeded\n\nView results: https://github.com/acme/api/actions/runs/9912',
      messageId: '<acme/api/check-suites/CS_kw91/9912@github.com>',
      headers: { 'x-github-reason': 'ci_activity' }
    },
    {
      minutesAgo: 47,
      from: GITHUB,
      subject: '[acme/web] Run succeeded: Deploy preview - main (77be013)',
      body: 'Run succeeded for main (77be013)\n\nAll 4 jobs completed.',
      messageId: '<acme/web/check-suites/CS_p22a/8840@github.com>',
      headers: { 'x-github-reason': 'ci_activity' },
      seen: true
    },
    {
      minutesAgo: 95,
      from: GITHUB,
      subject: '[acme/web] Run failed: Deploy preview - main (5d0aa71)',
      body: 'Run failed for main (5d0aa71)\n\nJobs:\n  build  failed in 1m 04s',
      messageId: '<acme/web/check-suites/CS_p22a/8831@github.com>',
      headers: { 'x-github-reason': 'ci_activity' },
      seen: true
    },
    {
      minutesAgo: 33,
      from: github('Priya Raman'),
      subject: '[acme/web] Migrate settings page to server components (PR #1288)',
      body: '@praman requested your review on this pull request.\n\nMoves the settings tree to RSC and drops the client-side fetch waterfall. 41 files, mostly mechanical.',
      messageId: '<acme/web/pull/1288@github.com>',
      headers: { 'x-github-reason': 'review_requested' },
      starred: true
    },
    {
      minutesAgo: 26 * 60,
      from: github('Tomás Reyes'),
      subject: '[acme/infra] Bump terraform-aws-eks to 21.4 (PR #207)',
      body: 'Merged #207 into main.',
      messageId: '<acme/infra/pull/207/merged@github.com>',
      headers: { 'x-github-reason': 'subscribed' },
      seen: true
    },
    {
      minutesAgo: 58,
      from: github('Jun Ito'),
      subject: '[acme/api] Webhook retries stop after first 5xx (Issue #398)',
      body: 'Reproduced on staging. The backoff scheduler drops the job when the response body is empty. Stack trace attached in the linked run.',
      messageId: '<acme/api/issues/398/c4410@github.com>',
      headers: { 'x-github-reason': 'mention' }
    },
    {
      minutesAgo: 4 * 60,
      from: GITHUB,
      subject: '[acme/api] Dependabot alert: prototype pollution in qs',
      body: 'A high severity vulnerability was found in qs < 6.14.1, used by acme/api.\n\nUpgrade qs to 6.14.1 or later.',
      messageId: '<acme/api/security/dependabot/88@github.com>',
      headers: { 'x-github-reason': 'security_alert' }
    },
    {
      minutesAgo: 21,
      from: { name: 'Sentry', address: 'noreply@md.getsentry.com' },
      subject: 'acme-api: TypeError: Cannot read properties of undefined (reading "customer")',
      body: 'New issue in production\n\nTypeError in handlers/invoice.ts:88\nFirst seen 21 minutes ago · 142 events · 37 users',
      messageId: '<sentry-issue-55120@md.getsentry.com>'
    },
    {
      minutesAgo: 75,
      from: { name: 'Vercel', address: 'notifications@vercel.com' },
      subject: 'acme-web: deployment to production is ready',
      body: 'Your deployment 77be013 is live at acme.example.\n\nBuild time 58s.',
      messageId: '<vercel-deploy-77be013@vercel.com>',
      seen: true
    },
    {
      minutesAgo: 40,
      from: { name: 'Jira', address: 'jira@acme.atlassian.net' },
      subject: '[JIRA] (PAY-731) Reconcile duplicate charges from March outage',
      body: 'Hana Sato assigned PAY-731 to you.\n\nPriority: High\nSprint: Payments 24',
      messageId: '<JIRA.10731.1@acme.atlassian.net>',
      headers: { 'x-jira-fingerprint': 'b21f' }
    },
    {
      minutesAgo: 9,
      from: { name: 'Hana Sato', address: 'hana@acme.example' },
      subject: 'Re: Payments post-mortem, Thursday or Friday?',
      body: 'Friday 10:00 works for everyone except Dev. Could you send the draft timeline beforehand so we can spend the hour on fixes instead of reconstruction?\n\nAlso: do you still want to present the idempotency work, or should I fold it into the summary?\n\nHana',
      messageId: '<pm-thread-3@acme.example>',
      references: ['<pm-thread-1@acme.example>']
    },
    {
      minutesAgo: 5 * 60,
      from: { name: 'Hana Sato', address: 'hana@acme.example' },
      subject: 'Payments post-mortem, Thursday or Friday?',
      body: 'We need an hour this week for the March outage post-mortem. Thursday afternoon or Friday morning?\n\nHana',
      messageId: '<pm-thread-1@acme.example>',
      seen: true
    },
    {
      minutesAgo: 3 * 60,
      from: { name: 'Leo Brandt', address: 'leo@northwind.example' },
      subject: 'Contract renewal and the SSO question',
      body: 'Hi,\n\nBefore we sign the renewal: can your API issue scoped tokens per workspace? Our security team will not approve org-wide keys.\n\nIf yes, a short description of how it works is enough for now.\n\nThanks,\nLeo',
      messageId: '<northwind-renewal-1@northwind.example>',
      html: '<div style="font-family:Georgia,serif;font-size:15px;line-height:1.6;color:#222"><p>Hi,</p><p>Before we sign the renewal: can your API issue <b>scoped tokens per workspace</b>? Our security team will not approve org-wide keys.</p><p>If yes, a short description of how it works is enough for now.</p><p>Thanks,<br>Leo</p></div>'
    },
    {
      minutesAgo: 8 * 60,
      from: { name: 'Bytes Weekly', address: 'hello@bytesweekly.example' },
      subject: 'Issue 311: the case against clever caches',
      body: 'This week: cache invalidation war stories, a tiny Raft implementation, and why your p99 lies to you.',
      messageId: '<bw-311@bytesweekly.example>',
      headers: { 'list-unsubscribe': '<https://bytesweekly.example/unsubscribe>', 'list-id': '<weekly.bytesweekly.example>' },
      seen: true
    },
    {
      minutesAgo: 11 * 60,
      from: { name: 'Acme Billing', address: 'no-reply@billing.acme.example' },
      subject: 'Your receipt for October',
      body: 'Thanks for your payment. Receipt #2291 is attached to your account.',
      messageId: '<billing-2291@acme.example>',
      seen: true
    },
    {
      minutesAgo: 2 * 60,
      from: { name: 'Google', address: 'no-reply@accounts.google.com' },
      subject: `Security alert: new sign-in for ${owner}`,
      body: 'A new sign-in on Mac was detected. If this was you, you can ignore this message.',
      messageId: '<g-signin-9912@accounts.google.com>'
    }
  ]
}

/** An account backed by fixtures. It exercises the same ingestion path as a real provider. */
export class DemoProvider implements MailProvider {
  constructor(private readonly email: string) {}

  async verify(): Promise<void> {}

  async sync(context: SyncContext): Promise<void> {
    if (context.getState('inbox')) return
    const now = Date.now()
    const messages: IncomingMessage[] = fixtures(this.email).map((fixture, index) => ({
      folderRole: 'inbox',
      uid: index + 1,
      messageId: fixture.messageId,
      inReplyTo: fixture.references?.at(-1) ?? null,
      references: fixture.references ?? [],
      from: fixture.from,
      to: [{ name: '', address: this.email }],
      cc: [],
      subject: fixture.subject,
      date: now - fixture.minutesAgo * MINUTE - (fixture.minutesAgo > 24 * 60 ? HOUR : 0),
      seen: fixture.seen ?? false,
      starred: fixture.starred ?? false,
      bodyText: fixture.body,
      bodyHtml: fixture.html ?? null,
      attachments: [],
      headers: { 'message-id': fixture.messageId, ...fixture.headers }
    }))
    context.ingest(messages)
    context.setState('inbox', { path: 'INBOX', uidValidity: 'demo', lastUid: messages.length })
  }

  async setFlags(): Promise<void> {}
  async archive(): Promise<void> {}
  async trash(): Promise<void> {}
  async send(): Promise<void> {}
  async fetchAttachment(): Promise<null> {
    return null
  }
  watch(): void {}
  async close(): Promise<void> {}
}
