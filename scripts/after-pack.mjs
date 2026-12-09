import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Ensures macOS bundles are validly ad-hoc signed with sealed resources and bound Info.plist
 * when no Apple Developer certificate is configured. Without this, setting `identity: null`
 * leaves Electron's linker-signed stub signature broken (`code has no resources but signature
 * indicates they must be present`), which makes macOS Sequoia/Sonoma report the app as damaged.
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  if (process.env.CSC_LINK || process.env.CSC_NAME) return

  const appName = `${context.packager.appInfo.productFilename}.app`
  const appPath = join(context.appOutDir, appName)
  if (!existsSync(appPath)) {
    throw new Error(`afterPack: expected app bundle at ${appPath}`)
  }

  console.log(`  • applying deep ad-hoc codesign  path=${appPath}`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' })
}
