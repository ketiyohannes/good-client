import { matchesConditions, type MessageFacts } from '@shared/conditions'
import type { Message, Rule, RuleAction } from '@shared/types'
import type { Store } from '../db/store'
import { messageFacts } from '../filters/facts'

/** Side effects the engine may request. The mail service and agent provide them. */
export interface AutomationEffects {
  archive(threadKey: string): void
  markRead(threadKey: string): void
  star(threadKey: string): void
  snooze(threadKey: string, until: number): void
  /** Files the message under a filter. Unknown filter ids are ignored by the provider of this effect. */
  move(messageId: string, filterId: string): void
  notify(message: Message): void
  /** Asks the agent for a reply draft. Must never send mail. */
  aiDraft(message: Message, instruction: string): void
}

/** Mail older than this is treated as backfill: it is filed, but never notified or drafted for. */
const FRESH_WINDOW_MS = 15 * 60_000

export class AutomationEngine {
  constructor(
    private readonly store: Store,
    private readonly effects: AutomationEffects
  ) {}

  private facts(message: Message): MessageFacts {
    const accountEmail = this.store.getAccount(message.accountId)?.email ?? ''
    return messageFacts({ ...message, headers: this.store.getMessageHeaders(message.id) }, accountEmail)
  }

  /** Applies user rules, then the built-in automations, to one newly stored inbox message. */
  onMessage(messageId: string): void {
    let message = this.store.getMessage(messageId)
    if (!message || message.folderRole !== 'inbox') return

    for (const rule of this.store.listRules()) {
      if (!rule.enabled || !matchesConditions(rule, this.facts(message))) continue
      this.apply(rule, message)
      // A rule may have changed the filter that later rules test.
      message = this.store.getMessage(messageId) ?? message
    }
    this.builtIns(message)
  }

  /** Runs one rule over recent inbox mail. Returns how many messages matched. */
  runRule(ruleId: string, scanLimit = 500): number {
    const rule = this.store.getRule(ruleId)
    if (!rule) return 0
    let matched = 0
    for (const message of this.store.listInboxMessages(scanLimit)) {
      if (!matchesConditions(rule, this.facts(message))) continue
      this.apply(rule, message, { backfill: true })
      matched += 1
    }
    return matched
  }

  private apply(rule: Rule, message: Message, options: { backfill?: boolean } = {}): void {
    const fresh = !options.backfill && Date.now() - message.date < FRESH_WINDOW_MS
    for (const action of rule.actions) this.act(action, message, fresh)
    this.store.recordRuleRun(rule.id)
  }

  private act(action: RuleAction, message: Message, fresh: boolean): void {
    switch (action.type) {
      case 'move':
        this.effects.move(message.id, action.filterId)
        break
      case 'archive':
        this.effects.archive(message.threadKey)
        break
      case 'mark_read':
        this.effects.markRead(message.threadKey)
        break
      case 'star':
        this.effects.star(message.threadKey)
        break
      case 'snooze':
        this.effects.snooze(message.threadKey, Date.now() + action.hours * 3_600_000)
        break
      case 'notify':
        if (fresh) this.effects.notify(message)
        break
      case 'ai_draft':
        if (fresh) this.effects.aiDraft(message, action.instruction)
        break
    }
  }

  private builtIns(message: Message): void {
    const settings = this.store.getSettings()
    if (
      settings.autoArchiveMergedPrs &&
      message.entityKind === 'pr' &&
      (message.entityState === 'merged' || message.entityState === 'closed')
    ) {
      this.effects.archive(message.threadKey)
      return
    }
    // A passing run makes the earlier failure of the same workflow and branch irrelevant.
    if (
      settings.autoArchiveSupersededCi &&
      message.entityKind === 'pipeline' &&
      message.entityState === 'passed' &&
      this.store.hasOlderState(message.threadKey, 'failed', message.date)
    ) {
      this.effects.archive(message.threadKey)
    }
  }
}
