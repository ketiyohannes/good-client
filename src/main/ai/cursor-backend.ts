import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { AiModelInfo } from '@shared/types'
import { AcpClient } from './acp-client'
import { findExecutable, runCommand, subscriptionEnv, type AgentBackend, type AgentBackendDetection, type AgentRunOptions } from './backend'

/**
 * Finds the standalone Cursor CLI agent (`cursor-agent` or `agent`).
 * Deliberately never runs `/Applications/Cursor.app/.../cursor agent`, because that wrapper
 * downloads and installs the binary from the internet when `cursor-agent` is missing.
 */
function findCursorAgentExecutable(): string | null {
  const extraDirs = [join(homedir(), '.local', 'share', 'cursor-agent'), join(homedir(), '.cursor', 'bin')]
  return findExecutable('cursor-agent', extraDirs) ?? findExecutable('agent', extraDirs)
}

/** Parses lines from `agent --list-models` into model entries. */
export function parseCursorModelList(output: string): AiModelInfo[] {
  const models: AiModelInfo[] = []
  const seen = new Set<string>()
  for (const rawLine of output.split('\n')) {
    const line = rawLine.trim()
    if (!line || /^available models/i.test(line) || /^tip:/i.test(line) || /^[-=]+$/.test(line)) continue
    // Formats seen across Cursor CLI versions:
    //   "claude-4-sonnet - Claude 4 Sonnet (default)"
    //   "gpt-5  GPT-5"
    //   "auto"
    const match = /^([a-zA-Z0-9._:/-]+)(?:\s*(?:[-–—]|\s{2,})\s*(.+))?$/.exec(line)
    if (!match) continue
    const id = match[1]!
    if (seen.has(id) || id.startsWith('http')) continue
    seen.add(id)
    const rawName = (match[2] ?? id).trim()
    const isDefault = /\(default\)|\(current\)/i.test(rawName)
    const name = rawName.replace(/\s*\((default|current)\)\s*/gi, '').trim() || id
    models.push({ id, name, isDefault })
  }
  return models
}

/** Cursor through the Cursor CLI (`cursor-agent` / `agent` ACP server, with print-mode fallback). */
export class CursorBackend implements AgentBackend {
  readonly id = 'cursor' as const
  readonly kind = 'subscription' as const
  readonly label = 'Cursor'
  private executable: string | null = null
  private supportsAcp = true

  async detect(): Promise<AgentBackendDetection> {
    this.executable = findCursorAgentExecutable()
    if (!this.executable) {
      const hasApp = existsSync('/Applications/Cursor.app')
      return {
        available: false,
        detail: hasApp
          ? 'Cursor is installed, but Cursor CLI is missing. Run "cursor agent" in a terminal to install and sign in.'
          : 'Cursor CLI (agent) not found. Install it from cursor.com/cli and sign in.',
        models: [],
        defaultModel: null
      }
    }

    // First try Cursor's native ACP server (`agent acp`).
    const client = new AcpClient({
      executable: this.executable,
      args: ['acp'],
      env: subscriptionEnv(),
      label: this.label
    })
    try {
      const session = await client.startSession(null, 15_000)
      this.supportsAcp = true
      let models = session.models
      let defaultModel = session.defaultModel
      if (models.length === 0) {
        models = await this.listModelsViaCli()
        defaultModel = models.find((m) => m.isDefault)?.id ?? models[0]?.id ?? null
      }
      return {
        available: true,
        detail: `Cursor subscription (ACP${session.agentVersion ? ` v${session.agentVersion}` : ''})`,
        models,
        defaultModel
      }
    } catch (acpError) {
      // Fall back to checking `agent status` + `--list-models` for older CLI builds without ACP.
      try {
        const status = await runCommand(this.executable, ['status'], 10_000, subscriptionEnv())
        if (/not logged in|sign in|login required/i.test(status)) {
          return {
            available: false,
            detail: 'Cursor CLI is installed, but not signed in. Run "agent login" in a terminal.',
            models: [],
            defaultModel: null
          }
        }
        this.supportsAcp = false
        const models = await this.listModelsViaCli()
        const defaultModel = models.find((m) => m.isDefault)?.id ?? models[0]?.id ?? null
        return {
          available: true,
          detail: 'Cursor subscription (CLI)',
          models,
          defaultModel
        }
      } catch {
        const message = acpError instanceof Error ? acpError.message : String(acpError)
        const needsAuth = /auth|login|sign.?in|unauthorized/i.test(message)
        return {
          available: false,
          detail: needsAuth
            ? 'Cursor CLI is not signed in. Run "agent login" in a terminal.'
            : `Cursor CLI could not start (${message}).`,
          models: [],
          defaultModel: null
        }
      }
    } finally {
      client.close()
    }
  }

  private async listModelsViaCli(): Promise<AiModelInfo[]> {
    if (!this.executable) return []
    try {
      const output = await runCommand(this.executable, ['--list-models'], 12_000, subscriptionEnv())
      return parseCursorModelList(output)
    } catch {
      return []
    }
  }

  async run(options: AgentRunOptions): Promise<string> {
    this.executable ??= findCursorAgentExecutable()
    if (!this.executable) throw new Error('Cursor CLI is not installed.')

    if (this.supportsAcp) {
      return AcpClient.runPrompt(
        {
          executable: this.executable,
          args: ['acp'],
          env: subscriptionEnv(),
          label: this.label
        },
        {
          system: options.system,
          prompt: options.prompt,
          model: options.model,
          mailToolsUrl: options.mailToolsUrl,
          onDelta: options.onDelta,
          signal: options.signal
        }
      )
    }

    return this.runHeadlessPrint(options)
  }

  /** Fallback for older Cursor CLI versions without `acp`: headless streaming print mode. */
  private runHeadlessPrint(options: AgentRunOptions): Promise<string> {
    return new Promise((resolve, reject) => {
      const args = ['-p', '--mode', 'ask', '--output-format', 'stream-json', '--stream-partial-output']
      if (options.model) args.push('--model', options.model)
      args.push(`<instructions>\n${options.system}\n</instructions>\n\n${options.prompt}`)

      const child = spawn(this.executable!, args, { env: subscriptionEnv(), cwd: tmpdir() })
      const abort = (): void => {
        child.kill()
      }
      options.signal.addEventListener('abort', abort, { once: true })

      let answer = ''
      let stderr = ''
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
      })
      createInterface({ input: child.stdout }).on('line', (line) => {
        try {
          const event = JSON.parse(line) as {
            type?: string
            subtype?: string
            result?: string
            message?: { content?: { type?: string; text?: string }[] }
            delta?: { text?: string } | string
          }
          if (typeof event.delta === 'string' && event.delta) {
            answer += event.delta
            options.onDelta?.(event.delta)
          } else if (event.delta && typeof event.delta === 'object' && event.delta.text) {
            answer += event.delta.text
            options.onDelta?.(event.delta.text)
          } else if (event.type === 'assistant' && Array.isArray(event.message?.content)) {
            const text = event.message.content.filter((c) => c.type === 'text' && c.text).map((c) => c.text!).join('')
            if (text && text.length > answer.length) {
              const delta = text.slice(answer.length)
              answer = text
              options.onDelta?.(delta)
            }
          } else if (event.type === 'result' && typeof event.result === 'string' && !answer) {
            answer = event.result
          }
        } catch {
          // Ignore non-JSON lines.
        }
      })

      child.on('error', (error) => {
        options.signal.removeEventListener('abort', abort)
        reject(error)
      })
      child.on('exit', (code) => {
        options.signal.removeEventListener('abort', abort)
        if (options.signal.aborted) return reject(new Error('Cancelled.'))
        if (code !== 0) return reject(new Error(stderr.trim() || `Cursor exited with code ${code ?? 'unknown'}.`))
        resolve(answer.trim())
      })
    })
  }
}
