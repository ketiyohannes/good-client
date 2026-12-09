import { execFile } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { AgentBackendId, AiModelInfo } from '@shared/types'

export interface MailToolDefinition {
  name: string
  description: string
  /** JSON Schema for the tool input object (used by direct API-key backends). */
  parameters: Record<string, unknown>
  execute(args: Record<string, unknown>): Promise<string>
}

export interface AgentRunOptions {
  system: string
  prompt: string
  /** Explicit model ID selected by the user, or null/undefined to use the backend's default. */
  model?: string | null
  /** URL of the mail-tools MCP server, or null to run without tools. */
  mailToolsUrl: string | null
  /** Direct in-process mail tool definitions (used by API-key backends when tools are enabled). */
  mailTools?: MailToolDefinition[] | null
  onDelta?: (text: string) => void
  signal: AbortSignal
}

export interface AgentBackendDetection {
  available: boolean
  detail: string
  models: AiModelInfo[]
  defaultModel: string | null
  baseUrl?: string
  keyHint?: string
  customModel?: string
}

/** One way of reaching a model — either through a local subscription CLI/SDK or an API key. */
export interface AgentBackend {
  readonly id: AgentBackendId
  readonly kind: 'subscription' | 'api_key'
  readonly label: string
  /** Probes whether this backend is signed in / configured and lists its available models. */
  detect(): Promise<AgentBackendDetection>
  /** Runs one request to completion and returns the final answer. */
  run(options: AgentRunOptions): Promise<string>
}

/** Apps started from the Finder do not inherit the shell PATH, so common install locations are added. */
export function searchPath(): string[] {
  const home = homedir()
  return [
    ...(process.env.PATH ?? '').split(delimiter),
    join(home, '.local', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.antigravity', 'antigravity', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ].filter(Boolean)
}

export function isExecutable(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) return false
    accessSync(candidate, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findExecutable(name: string, extraDirs: string[] = []): string | null {
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
  for (const directory of [...searchPath(), ...extraDirs]) {
    for (const ext of extensions) {
      const candidate = join(directory, `${name}${ext}`)
      if (isExecutable(candidate)) return candidate
    }
  }
  return null
}

export function runCommand(
  file: string,
  args: string[],
  timeoutMs = 15_000,
  env: Record<string, string | undefined> = { ...process.env, PATH: searchPath().join(delimiter) }
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, env, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(error)
      else resolve(`${stdout}${stderr}`)
    })
  })
}

/** The environment for subscription agent subprocesses, without shell API keys, so only the subscription login is used. */
export function subscriptionEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, PATH: searchPath().join(delimiter) }
  for (const key of [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'OPENAI_API_KEY',
    'CODEX_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'CURSOR_API_KEY',
    'OPENROUTER_API_KEY'
  ]) {
    delete env[key]
  }
  return env
}
