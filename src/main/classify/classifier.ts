import type { EntityKind, EntityState, MessageKind } from '@shared/types'

/** The provider-independent facts the classifier needs about one message. */
export interface ClassifierInput {
  fromAddress: string
  fromName: string
  subject: string
  bodyText: string
  /** Lower-cased header names mapped to their raw values. */
  headers: Record<string, string>
}

export interface EntityRef {
  kind: EntityKind
  /** Stable identity used to collapse every notification about one PR, issue, or pipeline. */
  key: string
  /** Short human label, for example `acme/api#412`. */
  ref: string
  url: string | null
}

export interface Classification {
  kind: MessageKind
  entity: EntityRef | null
  state: EntityState | null
}

const CI_SENDERS = /circleci|travis-ci|buildkite|jenkins|semaphoreci|drone\.io|appveyor|bitrise|codemagic|teamcity/
const DEPLOY_SENDERS =
  /vercel|netlify|render\.com|fly\.io|heroku|railway|sentry|pagerduty|opsgenie|datadog|grafana|statuspage|newrelic|betterstack|uptimerobot|incident\.io|cloudflare|amazonaws|rollbar|bugsnag|honeycomb/
const ISSUE_SENDERS = /atlassian\.net|jira|linear\.app|shortcut\.com|clubhouse\.io|youtrack|trello|height\.app/
const SECURITY_SENDERS = /snyk|dependabot|1password|bitwarden|socket\.dev/
const SECURITY_SUBJECT =
  /security (alert|advisory|notice)|dependabot alert|vulnerabilit|new sign-?in|verification code|one-time (code|password)|password (reset|changed)|two-factor|2fa|suspicious|secret (scanning|detected)|access token/i
const AUTOMATED_LOCAL_PART = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|alerts?|bot|system|automated)([+.\-_]|$)/

function pipelineStateFromText(text: string): EntityState | null {
  const value = text.toLowerCase()
  if (/\b(failed|failure|failing|broken|errored)\b/.test(value)) return 'failed'
  if (/\b(cancell?ed|aborted|skipped)\b/.test(value)) return 'cancelled'
  if (/\b(succeeded|success|successful|passed|fixed|recovered)\b/.test(value)) return 'passed'
  if (/\b(started|running|queued|in progress)\b/.test(value)) return 'running'
  return null
}

function pullRequestState(body: string): EntityState | null {
  if (/^Merged #\d+/m.test(body) || /\bmerged (this pull request|commit|!\d+)/i.test(body)) return 'merged'
  if (/^Closed #\d+/m.test(body)) return 'closed'
  if (/^Reopened #\d+/m.test(body)) return 'open'
  if (/requested changes on this pull request/i.test(body)) return 'changes_requested'
  if (/approved this pull request/i.test(body)) return 'approved'
  return null
}

function classifyGitHub(input: ClassifierInput): Classification | null {
  const sender = input.fromAddress.toLowerCase()
  if (!sender.endsWith('@github.com') && !input.headers['x-github-reason']) return null

  const reason = (input.headers['x-github-reason'] ?? '').toLowerCase()
  const messageId = input.headers['message-id'] ?? ''
  const repo = /^\[([\w.-]+\/[\w.-]+)\]/.exec(input.subject)?.[1] ?? /<([\w.-]+\/[\w.-]+)\//.exec(messageId)?.[1]

  if (reason === 'security_alert' || SECURITY_SUBJECT.test(input.subject)) {
    return { kind: 'security', entity: null, state: null }
  }

  const run = /Run (failed|cancell?ed|succeeded|skipped)[^:]*:\s*(.+?)\s+-\s+(\S+)/i.exec(input.subject)
  if (run || reason === 'ci_activity' || messageId.includes('/check-suites/')) {
    const workflow = run?.[2] ?? 'workflow'
    const branch = run?.[3] ?? 'unknown'
    const scope = repo ?? 'github'
    return {
      kind: 'ci',
      entity: {
        kind: 'pipeline',
        key: `github:${scope}:ci:${workflow}:${branch}`.toLowerCase(),
        ref: `${scope} · ${workflow} · ${branch}`,
        url: repo ? `https://github.com/${repo}/actions` : null
      },
      state: pipelineStateFromText(run?.[1] ?? input.subject)
    }
  }

  const thread = /<([\w.-]+\/[\w.-]+)\/(pull|issues|discussions)\/(\d+)/.exec(messageId)
  if (thread) {
    const [, repoPath, type, number] = thread
    const isPullRequest = type === 'pull'
    return {
      kind: isPullRequest ? 'pull_request' : 'issue',
      entity: {
        kind: isPullRequest ? 'pr' : 'issue',
        key: `github:${repoPath}:${type}:${number}`.toLowerCase(),
        ref: `${repoPath}#${number}`,
        url: `https://github.com/${repoPath}/${type}/${number}`
      },
      state: isPullRequest ? pullRequestState(input.bodyText) : issueState(input.bodyText)
    }
  }

  const titled = /\((PR|Issue|Discussion) #(\d+)\)\s*$/.exec(input.subject)
  if (titled && repo) {
    const isPullRequest = titled[1] === 'PR'
    const type = isPullRequest ? 'pull' : 'issues'
    return {
      kind: isPullRequest ? 'pull_request' : 'issue',
      entity: {
        kind: isPullRequest ? 'pr' : 'issue',
        key: `github:${repo}:${type}:${titled[2]}`.toLowerCase(),
        ref: `${repo}#${titled[2]}`,
        url: `https://github.com/${repo}/${type}/${titled[2]}`
      },
      state: isPullRequest ? pullRequestState(input.bodyText) : issueState(input.bodyText)
    }
  }

  if (messageId.includes('/releases/') || /deployment/i.test(input.subject)) {
    return { kind: 'deploy', entity: null, state: null }
  }
  return { kind: 'automated', entity: null, state: null }
}

function issueState(body: string): EntityState | null {
  if (/^Closed #\d+/m.test(body)) return 'closed'
  if (/^Reopened #\d+/m.test(body)) return 'open'
  return null
}

function classifyGitLab(input: ClassifierInput): Classification | null {
  const headers = input.headers
  const project = headers['x-gitlab-project-path']
  if (!project && !input.fromAddress.toLowerCase().includes('gitlab')) return null
  const scope = project ?? 'gitlab'
  const base = project ? `https://gitlab.com/${project}` : null

  if (headers['x-gitlab-pipeline-id']) {
    const branch = headers['x-gitlab-pipeline-ref'] ?? 'unknown'
    return {
      kind: 'ci',
      entity: {
        kind: 'pipeline',
        key: `gitlab:${scope}:ci:${branch}`.toLowerCase(),
        ref: `${scope} · ${branch}`,
        url: base ? `${base}/-/pipelines/${headers['x-gitlab-pipeline-id']}` : null
      },
      state: pipelineStateFromText(headers['x-gitlab-pipeline-status'] ?? input.subject)
    }
  }
  const mergeRequest = headers['x-gitlab-mergerequest-iid']
  if (mergeRequest) {
    return {
      kind: 'pull_request',
      entity: {
        kind: 'pr',
        key: `gitlab:${scope}:mr:${mergeRequest}`.toLowerCase(),
        ref: `${scope}!${mergeRequest}`,
        url: base ? `${base}/-/merge_requests/${mergeRequest}` : null
      },
      state: pullRequestState(input.bodyText)
    }
  }
  const issue = headers['x-gitlab-issue-iid']
  if (issue) {
    return {
      kind: 'issue',
      entity: {
        kind: 'issue',
        key: `gitlab:${scope}:issue:${issue}`.toLowerCase(),
        ref: `${scope}#${issue}`,
        url: base ? `${base}/-/issues/${issue}` : null
      },
      state: null
    }
  }
  return project ? { kind: 'automated', entity: null, state: null } : null
}

/**
 * Deterministic detection of what a message is, from headers, sender, and subject.
 * Returns `automated` for machine mail it cannot place and `person` for everything else.
 * The result is a fact that filters test; it does not decide where the message is shown.
 */
export function classify(input: ClassifierInput): Classification {
  const forge = classifyGitHub(input) ?? classifyGitLab(input)
  if (forge) return forge

  const sender = input.fromAddress.toLowerCase()
  const identity = `${sender} ${input.fromName.toLowerCase()}`
  const subject = input.subject
  const plain = (kind: MessageKind): Classification => ({ kind, entity: null, state: null })

  if (SECURITY_SENDERS.test(identity) || SECURITY_SUBJECT.test(subject)) return plain('security')

  if (/bitbucket/.test(identity) && /pull request #?\d+/i.test(subject)) return plain('pull_request')

  const looksLikeBuild = /\b(build|pipeline|workflow|job|test run)\b.*\b(failed|passed|succeeded|fixed|broken|cancell?ed)\b/i
  if (CI_SENDERS.test(identity) || looksLikeBuild.test(subject)) {
    return { kind: 'ci', entity: null, state: pipelineStateFromText(subject) }
  }
  if (DEPLOY_SENDERS.test(identity)) return plain('deploy')
  if (ISSUE_SENDERS.test(identity) || input.headers['x-jira-fingerprint']) return plain('issue')

  const precedence = (input.headers['precedence'] ?? '').toLowerCase()
  if (input.headers['list-unsubscribe'] || input.headers['list-id'] || precedence === 'bulk' || precedence === 'list') {
    return plain('newsletter')
  }

  const autoSubmitted = (input.headers['auto-submitted'] ?? 'no').toLowerCase()
  const localPart = sender.split('@')[0] ?? ''
  if (autoSubmitted !== 'no' || AUTOMATED_LOCAL_PART.test(localPart)) return plain('automated')

  return plain('person')
}

/** Headers kept with each stored message. Everything else is dropped at ingestion. */
export const RETAINED_HEADERS = [
  'message-id',
  'reply-to',
  'list-id',
  'list-unsubscribe',
  'precedence',
  'auto-submitted',
  'x-github-reason',
  'x-github-sender',
  'x-gitlab-project-path',
  'x-gitlab-pipeline-id',
  'x-gitlab-pipeline-ref',
  'x-gitlab-pipeline-status',
  'x-gitlab-mergerequest-iid',
  'x-gitlab-issue-iid',
  'x-jira-fingerprint'
] as const
