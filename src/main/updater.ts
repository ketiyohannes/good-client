import { execFile, spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { UpdateStatus } from '@shared/types'

const REPO_OWNER = 'ketiyohannes'
const REPO_NAME = 'good-client'
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
const INITIAL_CHECK_DELAY_MS = 6_000

export interface ReleaseAsset {
  name: string
  browser_download_url: string
  size: number
}

export interface GitHubRelease {
  tag_name: string
  name?: string
  body?: string
  html_url: string
  draft?: boolean
  prerelease?: boolean
  assets?: ReleaseAsset[]
}

/** Compares two semver strings (with optional leading `v`). Returns >0 if `a > b`, <0 if `a < b`, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const parse = (raw: string): { nums: number[]; pre: string | null } => {
    const cleaned = raw.trim().replace(/^v/i, '')
    const [core, pre] = cleaned.split('-', 2)
    const nums = (core ?? '0').split('.').map((part) => {
      const n = Number.parseInt(part, 10)
      return Number.isFinite(n) ? n : 0
    })
    while (nums.length < 3) nums.push(0)
    return { nums, pre: pre ?? null }
  }

  const va = parse(a)
  const vb = parse(b)
  for (let i = 0; i < Math.max(va.nums.length, vb.nums.length); i++) {
    const diff = (va.nums[i] ?? 0) - (vb.nums[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (va.pre === vb.pre) return 0
  if (va.pre === null) return 1
  if (vb.pre === null) return -1
  return va.pre.localeCompare(vb.pre)
}

/** Picks the best downloadable release asset for the current OS and CPU architecture. */
export function pickReleaseAsset(
  assets: readonly ReleaseAsset[],
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): ReleaseAsset | null {
  if (assets.length === 0) return null
  const lower = assets.map((asset) => ({ asset, name: asset.name.toLowerCase() }))

  if (platform === 'darwin') {
    const archTag = arch === 'arm64' ? 'arm64' : 'x64'
    const candidates = [
      // Prefer .zip for fast in-app extraction via ditto without mounting a DMG.
      lower.find((entry) => entry.name.endsWith('.zip') && entry.name.includes(archTag)),
      lower.find((entry) => entry.name.endsWith('.dmg') && entry.name.includes(archTag)),
      lower.find((entry) => entry.name.endsWith('.zip') && entry.name.includes('universal')),
      lower.find((entry) => entry.name.endsWith('.dmg') && entry.name.includes('universal')),
      lower.find((entry) => entry.name.endsWith('.zip') && !entry.name.includes('win') && !entry.name.includes('linux')),
      lower.find((entry) => entry.name.endsWith('.dmg'))
    ]
    return candidates.find(Boolean)?.asset ?? null
  }
  if (platform === 'win32') {
    const archTag = arch === 'arm64' ? 'arm64' : 'x64'
    return (
      lower.find((entry) => entry.name.endsWith('.exe') && entry.name.includes(archTag))?.asset ??
      lower.find((entry) => entry.name.endsWith('.exe'))?.asset ??
      null
    )
  }
  const archTag = arch === 'arm64' ? 'arm64' : 'x64'
  return (
    lower.find((entry) => entry.name.endsWith('.appimage') && entry.name.includes(archTag))?.asset ??
    lower.find((entry) => entry.name.endsWith('.appimage'))?.asset ??
    lower.find((entry) => entry.name.endsWith('.deb') && entry.name.includes(archTag))?.asset ??
    lower.find((entry) => entry.name.endsWith('.deb'))?.asset ??
    null
  )
}

/**
 * Given `process.execPath` inside a packaged macOS `.app` bundle (e.g.
 * `/Applications/Good Client.app/Contents/MacOS/Good Client`), returns `/Applications/Good Client.app`.
 * Returns null when running unpackaged (e.g. `pnpm dev`).
 */
export function resolveInstalledAppBundle(execPath: string): string | null {
  const normalized = posix.normalize(execPath.replaceAll('\\', '/'))
  const marker = '.app/Contents/MacOS/'
  const index = normalized.indexOf(marker)
  if (index === -1) return null
  const bundlePath = normalized.slice(0, index + 4)
  // Ignore Electron's own dev binary inside node_modules/electron/dist/Electron.app.
  if (bundlePath.endsWith('/Electron.app')) return null
  return bundlePath
}

function execFileAsync(file: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(file, args, { maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message))
      else resolvePromise(`${stdout}${stderr}`)
    })
  })
}

async function findAppBundle(dir: string): Promise<string | null> {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.endsWith('.app')) {
      return join(dir, entry.name)
    }
  }
  return null
}

export interface UpdaterHost {
  currentVersion: string
  isPackaged: boolean
  execPath: string
  platform?: NodeJS.Platform
  arch?: string
  tempDir?: string
  repoOwner?: string
  repoName?: string
  apiBaseUrl?: string
  onStatus: (status: UpdateStatus) => void
  openExternal: (url: string) => void
  quitApp: () => void
}

/**
 * Checks GitHub Releases for newer versions, downloads the release archive with progress,
 * and swaps + relaunches the installed macOS `.app` bundle cleanly (works with ad-hoc signed builds).
 */
export class UpdaterService {
  private readonly bundlePath: string | null
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly repoOwner: string
  private readonly repoName: string
  private readonly apiBaseUrl: string
  private readonly baseTempDir: string
  private timers: NodeJS.Timeout[] = []
  private latestAsset: ReleaseAsset | null = null
  private downloadedFile: string | null = null
  private checking: Promise<UpdateStatus> | null = null
  private downloading: Promise<UpdateStatus> | null = null
  private state: UpdateStatus

  constructor(private readonly host: UpdaterHost) {
    this.platform = host.platform ?? process.platform
    this.arch = host.arch ?? process.arch
    this.repoOwner = host.repoOwner ?? REPO_OWNER
    this.repoName = host.repoName ?? REPO_NAME
    this.apiBaseUrl = (host.apiBaseUrl ?? 'https://api.github.com').replace(/\/+$/, '')
    this.baseTempDir = host.tempDir ?? join(tmpdir(), 'good-client-updates')
    this.bundlePath = host.isPackaged && this.platform === 'darwin' ? resolveInstalledAppBundle(host.execPath) : null
    this.state = {
      phase: 'idle',
      currentVersion: host.currentVersion,
      latestVersion: null,
      releaseNotes: null,
      releaseUrl: null,
      assetName: null,
      progress: null,
      canAutoInstall: this.bundlePath !== null,
      error: null,
      checkedAt: null
    }
  }

  status(): UpdateStatus {
    return { ...this.state }
  }

  start(): void {
    if (!this.host.isPackaged) return
    this.timers.push(setTimeout(() => void this.check(), INITIAL_CHECK_DELAY_MS))
    this.timers.push(setInterval(() => void this.check(), CHECK_INTERVAL_MS))
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = []
  }

  private update(patch: Partial<UpdateStatus>): UpdateStatus {
    this.state = { ...this.state, ...patch }
    this.host.onStatus(this.status())
    return this.status()
  }

  check(): Promise<UpdateStatus> {
    if (this.checking) return this.checking
    if (this.state.phase === 'downloading' || this.state.phase === 'installing') {
      return Promise.resolve(this.status())
    }
    this.checking = this.runCheck().finally(() => {
      this.checking = null
    })
    return this.checking
  }

  private async runCheck(): Promise<UpdateStatus> {
    this.update({ phase: 'checking', error: null, progress: null })
    try {
      const response = await fetch(`${this.apiBaseUrl}/repos/${this.repoOwner}/${this.repoName}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `good-client/${this.host.currentVersion}`
        }
      })
      if (response.status === 404) {
        return this.update({ phase: 'up_to_date', latestVersion: this.host.currentVersion, checkedAt: Date.now() })
      }
      if (!response.ok) {
        throw new Error(`GitHub returned HTTP ${response.status}`)
      }
      const release = (await response.json()) as GitHubRelease
      const latestVersion = release.tag_name.replace(/^v/i, '')
      const isNewer = compareVersions(latestVersion, this.host.currentVersion) > 0
      const asset = pickReleaseAsset(release.assets ?? [], this.platform, this.arch)

      if (!isNewer) {
        this.latestAsset = null
        return this.update({
          phase: 'up_to_date',
          latestVersion,
          releaseNotes: release.body ?? null,
          releaseUrl: release.html_url,
          assetName: null,
          checkedAt: Date.now()
        })
      }

      // If we already downloaded this exact version earlier in the session, keep it ready.
      if (
        this.state.latestVersion === latestVersion &&
        this.downloadedFile &&
        existsSync(this.downloadedFile)
      ) {
        return this.update({
          phase: 'downloaded',
          latestVersion,
          releaseNotes: release.body ?? null,
          releaseUrl: release.html_url,
          assetName: asset?.name ?? this.state.assetName,
          progress: 100,
          checkedAt: Date.now()
        })
      }

      this.latestAsset = asset
      this.downloadedFile = null
      return this.update({
        phase: 'available',
        latestVersion,
        releaseNotes: release.body ?? null,
        releaseUrl: release.html_url,
        assetName: asset?.name ?? null,
        progress: null,
        checkedAt: Date.now()
      })
    } catch (error) {
      return this.update({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        checkedAt: Date.now()
      })
    }
  }

  download(): Promise<UpdateStatus> {
    if (this.downloading) return this.downloading
    this.downloading = this.runDownload().finally(() => {
      this.downloading = null
    })
    return this.downloading
  }

  private async runDownload(): Promise<UpdateStatus> {
    if (!this.latestAsset) {
      await this.check()
    }
    const asset = this.latestAsset
    if (!asset) {
      if (this.state.releaseUrl) {
        this.host.openExternal(this.state.releaseUrl)
        return this.status()
      }
      return this.update({ phase: 'error', error: 'No downloadable installer was found for this platform.' })
    }

    this.update({ phase: 'downloading', progress: 0, error: null })
    try {
      const versionDir = join(this.baseTempDir, this.state.latestVersion ?? 'latest')
      await rm(versionDir, { recursive: true, force: true })
      await mkdir(versionDir, { recursive: true })
      const destPath = join(versionDir, asset.name)

      const response = await fetch(asset.browser_download_url, {
        headers: { 'User-Agent': `good-client/${this.host.currentVersion}` }
      })
      if (!response.ok || !response.body) {
        throw new Error(`Download failed (HTTP ${response.status})`)
      }

      const totalBytes = Number(response.headers.get('content-length') ?? asset.size ?? 0)
      let receivedBytes = 0
      let lastReported = -1

      const bodyStream = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
      bodyStream.on('data', (chunk: Buffer) => {
        receivedBytes += chunk.length
        if (totalBytes > 0) {
          const pct = Math.min(99, Math.floor((receivedBytes / totalBytes) * 100))
          if (pct !== lastReported) {
            lastReported = pct
            this.update({ phase: 'downloading', progress: pct })
          }
        }
      })

      await pipeline(bodyStream, createWriteStream(destPath))
      this.downloadedFile = destPath
      return this.update({ phase: 'downloaded', progress: 100, error: null })
    } catch (error) {
      return this.update({
        phase: 'error',
        progress: null,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  async install(): Promise<void> {
    if (!this.bundlePath || !this.downloadedFile || !existsSync(this.downloadedFile)) {
      if (this.state.releaseUrl) this.host.openExternal(this.state.releaseUrl)
      return
    }

    this.update({ phase: 'installing', error: null })
    const workDir = join(dirname(this.downloadedFile), 'staged')
    await rm(workDir, { recursive: true, force: true })
    await mkdir(workDir, { recursive: true })

    try {
      let stagedApp: string | null = null
      if (this.downloadedFile.toLowerCase().endsWith('.zip')) {
        await execFileAsync('ditto', ['-xk', this.downloadedFile, workDir])
        stagedApp = await findAppBundle(workDir)
      } else if (this.downloadedFile.toLowerCase().endsWith('.dmg')) {
        const mountDir = join(workDir, 'mnt')
        await mkdir(mountDir, { recursive: true })
        await execFileAsync('hdiutil', ['attach', this.downloadedFile, '-mountpoint', mountDir, '-nobrowse', '-quiet'])
        try {
          const mountedApp = await findAppBundle(mountDir)
          if (mountedApp) {
            stagedApp = join(workDir, 'Good Client.app')
            await execFileAsync('ditto', [mountedApp, stagedApp])
          }
        } finally {
          await execFileAsync('hdiutil', ['detach', mountDir, '-quiet']).catch(() => undefined)
        }
      }

      if (!stagedApp || !existsSync(join(stagedApp, 'Contents', 'MacOS'))) {
        throw new Error('The downloaded update did not contain a valid Good Client.app bundle.')
      }

      const scriptPath = join(dirname(this.downloadedFile), 'apply-update.sh')
      const backupPath = `${this.bundlePath}.backup-${Date.now()}`
      const cleanupRoot = dirname(this.downloadedFile)
      const q = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`

      const script = [
        '#!/bin/sh',
        'set -e',
        `PID=${process.pid}`,
        'i=0',
        'while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 150 ]; do',
        '  sleep 0.2',
        '  i=$((i + 1))',
        'done',
        `TARGET=${q(this.bundlePath)}`,
        `STAGED=${q(stagedApp)}`,
        `BACKUP=${q(backupPath)}`,
        'if [ -d "$TARGET" ]; then',
        '  mv "$TARGET" "$BACKUP"',
        'fi',
        'if mv "$STAGED" "$TARGET"; then',
        '  rm -rf "$BACKUP"',
        'else',
        '  [ -d "$BACKUP" ] && mv "$BACKUP" "$TARGET"',
        '  exit 1',
        'fi',
        'xattr -cr "$TARGET" 2>/dev/null || true',
        'open "$TARGET"',
        `rm -rf ${q(cleanupRoot)} 2>/dev/null || true`
      ].join('\n')

      await writeFile(scriptPath, script, { mode: 0o755 })
      const child = spawn('/bin/sh', [scriptPath], {
        detached: true,
        stdio: 'ignore'
      })
      child.unref()
      this.host.quitApp()
    } catch (error) {
      this.update({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
