import { existsSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { basename, join } from 'node:path'
import { heavySlot } from './heavy-slot.mjs'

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

export async function chromeForCheck() {
  await heavySlot(basename(process.argv[1] ?? 'chrome check'))
  return findChrome()
}

export const defaultTabs = String(Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2))))
