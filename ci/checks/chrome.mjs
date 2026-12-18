import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'a script that starts Chrome with its own profile closes it with chromeStopper from app/scripts/chrome.mjs'
export const fix = 'call chromeStopper(child, profile) from app/scripts/chrome.mjs right after spawn and await its stop() on close. It kills Chrome, waits for every helper process, then removes the profile. Do not kill Chrome or remove the profile by hand.'

const OWNER = 'app/scripts/chrome.mjs'
const READS_ONLY = new Set(['app/scripts/heavy-slot.mjs'])
export const KNOWN = new Set(['app/worker/live-check.mjs', 'site/scripts/check-browser.mjs'])

export const startsChrome = text => text.includes('--user-data-dir')
export const usesStopper = text => /\bchromeStopper\s*\(/.test(text)

export function check({ root, known = KNOWN }) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '*.mjs', '*.js', '*.ts'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(f => f && !/(^|\/)node_modules\//.test(f) && !/\.(ui-)?test\.m?[jt]s$/.test(f) && f !== OWNER && !READS_ONLY.has(f) && existsSync(join(root, f)))
  const problems = []
  const starters = new Set()
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    if (!startsChrome(text)) continue
    starters.add(file)
    if (usesStopper(text) && known.has(file)) problems.push(`${file} now uses chromeStopper. Take it off KNOWN in ci/checks/chrome.mjs.`)
    if (!usesStopper(text) && !known.has(file)) problems.push(`${file} starts Chrome with --user-data-dir and does not close it with chromeStopper.`)
  }
  for (const file of known) if (!starters.has(file)) problems.push(`${file} is on KNOWN in ci/checks/chrome.mjs but is gone or no longer starts Chrome. Take it off.`)
  return problems
}
