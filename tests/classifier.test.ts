import { describe, expect, it } from 'vitest'
import { classify, type ClassifierInput } from '../src/main/classify/classifier'

function mail(overrides: Partial<ClassifierInput>): ClassifierInput {
  return { fromAddress: 'someone@example.com', fromName: 'Someone', subject: 'Hello', bodyText: '', headers: {}, ...overrides }
}

const github = { fromAddress: 'notifications@github.com', fromName: 'GitHub' }

describe('classify', () => {
  it('files mail from a person in the inbox', () => {
    expect(classify(mail({})).kind).toBe('person')
  })

  it('identifies a GitHub pull request and its review state', () => {
    const result = classify(
      mail({
        ...github,
        subject: '[acme/api] Add idempotency keys (PR #412)',
        bodyText: '@mara requested changes on this pull request.',
        headers: { 'message-id': '<acme/api/pull/412/review/22@github.com>', 'x-github-reason': 'author' }
      })
    )
    expect(result.kind).toBe('pull_request')
    expect(result.entity).toMatchObject({ kind: 'pr', ref: 'acme/api#412', url: 'https://github.com/acme/api/pull/412' })
    expect(result.state).toBe('changes_requested')
  })

  it('detects a merged pull request', () => {
    const result = classify(
      mail({ ...github, subject: '[acme/infra] Bump eks (PR #207)', bodyText: 'Merged #207 into main.', headers: { 'message-id': '<acme/infra/pull/207/merged@github.com>' } })
    )
    expect(result.state).toBe('merged')
  })

  it('gives failed and passing runs of one workflow and branch the same entity key', () => {
    const failed = classify(mail({ ...github, subject: '[acme/web] Run failed: Deploy preview - main (5d0aa71)', headers: { 'x-github-reason': 'ci_activity' } }))
    const passed = classify(mail({ ...github, subject: '[acme/web] Run succeeded: Deploy preview - main (77be013)', headers: { 'x-github-reason': 'ci_activity' } }))
    expect(failed.kind).toBe('ci')
    expect(failed.state).toBe('failed')
    expect(passed.state).toBe('passed')
    expect(failed.entity?.key).toBe(passed.entity?.key)
  })

  it('separates GitHub issues from pull requests', () => {
    const result = classify(mail({ ...github, subject: '[acme/api] Webhook retries stop (Issue #398)', headers: { 'message-id': '<acme/api/issues/398/c1@github.com>' } }))
    expect(result.kind).toBe('issue')
    expect(result.entity?.kind).toBe('issue')
  })

  it('routes GitHub security alerts to security', () => {
    expect(classify(mail({ ...github, subject: '[acme/api] Dependabot alert: qs', headers: { 'x-github-reason': 'security_alert' } })).kind).toBe('security')
  })

  it('reads GitLab pipeline headers', () => {
    const result = classify(
      mail({
        fromAddress: 'gitlab@mg.gitlab.com',
        subject: 'acme | Failed pipeline for main',
        headers: { 'x-gitlab-project-path': 'acme/core', 'x-gitlab-pipeline-id': '77', 'x-gitlab-pipeline-ref': 'main', 'x-gitlab-pipeline-status': 'failed' }
      })
    )
    expect(result).toMatchObject({ kind: 'ci', state: 'failed' })
    expect(result.entity?.kind).toBe('pipeline')
  })

  it('recognizes monitoring, trackers, newsletters, and other automated mail', () => {
    expect(classify(mail({ fromAddress: 'noreply@md.getsentry.com', fromName: 'Sentry' })).kind).toBe('deploy')
    expect(classify(mail({ fromAddress: 'jira@acme.atlassian.net' })).kind).toBe('issue')
    expect(classify(mail({ headers: { 'list-unsubscribe': '<https://x.example/u>' } })).kind).toBe('newsletter')
    expect(classify(mail({ fromAddress: 'no-reply@billing.example.com' })).kind).toBe('automated')
    expect(classify(mail({ subject: 'Security alert: new sign-in' })).kind).toBe('security')
  })
})
