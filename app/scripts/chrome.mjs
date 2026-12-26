import { existsSync, rmSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { basename, join } from 'node:path'
import { heavySlot } from './heavy-slot.mjs'

const PLAYWRIGHT = '1.65.0'
const REVISION = 1254

export const CHROME_ARGS = ['--no-sandbox', '--remote-debugging-port=0', '--font-render-hinting=none']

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

export async function withDeadline(work, ms, message) {
  let timer
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => message ? reject(new Error(message)) : resolve(), ms)
  })
  try {
    return await Promise.race([work, deadline])
  } finally {
    clearTimeout(timer)
  }
}

export function chromeStopper(child, profile) {
  const closed = new Promise(resolve => child.once('close', resolve))
  return async function stop({ wait = 5000 } = {}) {
    child.kill('SIGKILL')
    await new Promise(resolve => {
      setTimeout(resolve, wait).unref()
      closed.then(resolve)
    })
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

export async function chromeForCheck() {
  await heavySlot(basename(process.argv[1] ?? 'chrome check'))
  return findChrome()
}

export const defaultTabs = String(Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2))))
