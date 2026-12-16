// The one Chromium every browser check uses, so local runs and CI render with the same build.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Playwright 1.65.0 installs chrome-headless-shell revision 1254. Change both together.
const PLAYWRIGHT = '1.65.0'
const REVISION = 1254

export function findChrome() {
  const override = process.env.CHROME
  if (override) {
    if (existsSync(override)) return override
    throw new Error('CHROME points to a missing file: ' + override)
  }
  const pinned = join(homedir(), '.cache/ms-playwright', `chromium_headless_shell-${REVISION}`, 'chrome-headless-shell-linux64/chrome-headless-shell')
  if (existsSync(pinned)) return pinned
  throw new Error(`Missing ${pinned}\nInstall it with: npx --yes playwright@${PLAYWRIGHT} install --only-shell chromium\nor set CHROME=/path/to/chrome-headless-shell`)
}
