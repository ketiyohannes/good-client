import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AcpClient } from './acp-client'
import { findExecutable, isExecutable, subscriptionEnv, type AgentBackend, type AgentBackendDetection, type AgentRunOptions } from './backend'

/** Finds an installed Antigravity binary capable of running `antigravity acp`. */
export function findAntigravityExecutable(): string | null {
  const fromPath = findExecutable('antigravity') ?? findExecutable('agy')
  if (fromPath) return fromPath

  const home = homedir()
  const directCandidates = [
    join(home, '.antigravity', 'antigravity', 'bin', 'antigravity'),
    join(home, '.antigravity', 'antigravity', 'bin', 'agy')
  ]
  for (const candidate of directCandidates) {
    if (isExecutable(candidate)) return candidate
  }

  // Also check managed Antigravity ACP binaries installed by T3 Code or similar hosts.
  const toolsBase = join(home, '.t3', 'tools', 'antigravity-acp')
  try {
    const platforms = readdirSync(toolsBase)
    const found: { path: string; mtime: number }[] = []
    for (const platform of platforms) {
      const versionsDir = join(toolsBase, platform, 'versions')
      try {
        for (const version of readdirSync(versionsDir)) {
          const bin = join(versionsDir, version, 'antigravity')
          if (isExecutable(bin)) {
            found.push({ path: bin, mtime: statSync(bin).mtimeMs })
          }
        }
      } catch {
        // Ignore missing versions directory.
      }
    }
    found.sort((a, b) => b.mtime - a.mtime)
    if (found[0]) return found[0].path
  } catch {
    // No managed ACP installation.
  }

  return null
}

/** Antigravity through `antigravity acp`, authenticated by the user's Google/Antigravity subscription login. */
export class AntigravityBackend implements AgentBackend {
  readonly id = 'antigravity' as const
  readonly kind = 'subscription' as const
  readonly label = 'Antigravity'
  private executable: string | null = null

  async detect(): Promise<AgentBackendDetection> {
    this.executable = findAntigravityExecutable()
    if (!this.executable) {
      return {
        available: false,
        detail: 'Antigravity CLI not found. Install Antigravity and sign in to use your subscription.',
        models: [],
        defaultModel: null
      }
    }

    const client = new AcpClient({
      executable: this.executable,
      args: ['acp'],
      env: subscriptionEnv(),
      label: this.label
    })
    try {
      const session = await client.startSession(null, 20_000)
      if (session.models.length === 0) {
        return {
          available: false,
          detail: 'Antigravity is installed, but not signed in. Run "antigravity acp --login" to sign in.',
          models: [],
          defaultModel: null
        }
      }
      return {
        available: true,
        detail: `Antigravity subscription${session.agentVersion ? ` (v${session.agentVersion})` : ''}`,
        models: session.models,
        defaultModel: session.defaultModel
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const needsAuth = /auth|login|sign.?in|unauthenticated/i.test(message)
      return {
        available: false,
        detail: needsAuth
          ? 'Antigravity is not signed in. Run "antigravity acp --login" in a terminal.'
          : `Antigravity could not start (${message}).`,
        models: [],
        defaultModel: null
      }
    } finally {
      client.close()
    }
  }

  async run(options: AgentRunOptions): Promise<string> {
    this.executable ??= findAntigravityExecutable()
    if (!this.executable) throw new Error('Antigravity CLI is not installed.')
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
}
