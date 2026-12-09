import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compareVersions, pickReleaseAsset, resolveInstalledAppBundle, UpdaterService } from '../src/main/updater'

describe('updater helpers', () => {
  it('compares semantic versions with or without a leading v', () => {
    expect(compareVersions('v0.2.0', '0.1.0')).toBeGreaterThan(0)
    expect(compareVersions('0.1.0', 'v0.1.0')).toBe(0)
    expect(compareVersions('0.1.9', '0.1.10')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBeGreaterThan(0)
  })

  it('picks the right installer across macOS, Windows, and Linux', () => {
    const assets = [
      { name: 'Good-Client-0.3.1-mac-arm64.dmg', browser_download_url: 'https://example/arm.dmg', size: 100 },
      { name: 'Good-Client-0.3.1-mac-arm64.zip', browser_download_url: 'https://example/arm.zip', size: 95 },
      { name: 'Good-Client-0.3.1-mac-x64.zip', browser_download_url: 'https://example/x64.zip', size: 96 },
      { name: 'Good-Client-0.3.1-win-x64.exe', browser_download_url: 'https://example/win.exe', size: 90 },
      { name: 'Good-Client-0.3.1-linux-x64.AppImage', browser_download_url: 'https://example/linux.AppImage', size: 105 },
      { name: 'Good-Client-0.3.1-linux-x64.deb', browser_download_url: 'https://example/linux.deb', size: 80 }
    ]
    expect(pickReleaseAsset(assets, 'darwin', 'arm64')?.name).toBe('Good-Client-0.3.1-mac-arm64.zip')
    expect(pickReleaseAsset(assets, 'darwin', 'x64')?.name).toBe('Good-Client-0.3.1-mac-x64.zip')
    expect(pickReleaseAsset(assets, 'win32', 'x64')?.name).toBe('Good-Client-0.3.1-win-x64.exe')
    expect(pickReleaseAsset(assets, 'linux', 'x64')?.name).toBe('Good-Client-0.3.1-linux-x64.AppImage')
  })

  it('detects packaged macOS app bundles and ignores dev Electron.app', () => {
    expect(resolveInstalledAppBundle('/Applications/Good Client.app/Contents/MacOS/Good Client')).toBe('/Applications/Good Client.app')
    expect(resolveInstalledAppBundle('/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')).toBeNull()
    expect(resolveInstalledAppBundle('/usr/local/bin/node')).toBeNull()
  })
})

describe('UpdaterService', () => {
  const servers: Server[] = []
  const tempDirs: string[] = []

  afterEach(() => {
    for (const s of servers.splice(0)) s.close()
    for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  it('checks GitHub Releases, detects a newer version, and downloads the archive with progress', async () => {
    const payload = Buffer.from('fake-zip-archive-contents-0.2.0')
    let baseUrl = ''
    const server = createServer((req, res) => {
      if (req.url === '/repos/ketiyohannes/good-client/releases/latest') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            tag_name: 'v0.2.0',
            name: 'Good Client v0.2.0',
            body: 'In-app updates!',
            html_url: 'https://github.com/ketiyohannes/good-client/releases/tag/v0.2.0',
            assets: [
              {
                name: 'Good-Client-0.2.0-arm64.zip',
                browser_download_url: `${baseUrl}/downloads/Good-Client-0.2.0-arm64.zip`,
                size: payload.length
              }
            ]
          })
        )
        return
      }
      if (req.url === '/downloads/Good-Client-0.2.0-arm64.zip') {
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(payload.length) })
        res.end(payload)
        return
      }
      res.writeHead(404).end()
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    const tempDir = mkdtempSync(join(tmpdir(), 'good-client-updater-test-'))
    tempDirs.push(tempDir)
    const phases: string[] = []

    const updater = new UpdaterService({
      currentVersion: '0.1.0',
      isPackaged: true,
      execPath: '/Applications/Good Client.app/Contents/MacOS/Good Client',
      platform: 'darwin',
      arch: 'arm64',
      tempDir,
      apiBaseUrl: baseUrl,
      onStatus: (status) => phases.push(status.phase),
      openExternal: () => undefined,
      quitApp: () => undefined
    })

    const checked = await updater.check()
    expect(checked.phase).toBe('available')
    expect(checked.latestVersion).toBe('0.2.0')
    expect(checked.canAutoInstall).toBe(true)
    expect(checked.assetName).toBe('Good-Client-0.2.0-arm64.zip')

    const downloaded = await updater.download()
    expect(downloaded.phase).toBe('downloaded')
    expect(downloaded.progress).toBe(100)
    expect(readFileSync(join(tempDir, '0.2.0', 'Good-Client-0.2.0-arm64.zip')).toString('utf8')).toBe(payload.toString('utf8'))
    expect(phases).toContain('checking')
    expect(phases).toContain('available')
    expect(phases).toContain('downloading')
    expect(phases).toContain('downloaded')
  })

  it('reports up_to_date when current version matches latest release', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ tag_name: 'v0.2.0', html_url: 'https://example/v0.2.0', assets: [] }))
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    const updater = new UpdaterService({
      currentVersion: '0.2.0',
      isPackaged: true,
      execPath: '/Applications/Good Client.app/Contents/MacOS/Good Client',
      apiBaseUrl: baseUrl,
      onStatus: () => undefined,
      openExternal: () => undefined,
      quitApp: () => undefined
    })

    const status = await updater.check()
    expect(status.phase).toBe('up_to_date')
  })
})
