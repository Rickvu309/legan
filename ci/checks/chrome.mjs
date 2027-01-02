import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'a script that starts Chrome with its own profile closes it with chromeStopper from app/scripts/chrome.mjs'
export const fix = 'call chromeStopper(child, profile) from app/scripts/chrome.mjs right after spawn and await its stop() on close. It kills Chrome, waits for every helper process, then removes the profile. Do not kill Chrome or remove the profile by hand.'

const OWNER = 'app/scripts/chrome.mjs'
const READS_ONLY = new Set(['app/scripts/heavy-slot.mjs'])
const SHIPPED_WITHOUT_APP = new Set(['runner/camera.mjs', 'runner/pictures.mjs'])

export const startsChrome = text => text.includes('--user-data-dir')
export const usesStopper = text => /\bchromeStopper\s*\(/.test(text)

export const launchers = root => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '*.mjs', '*.js', '*.ts'], { cwd: root, encoding: 'utf8' }).split('\0')
  .filter(f => f && !/(^|\/)node_modules\//.test(f) && !/\.(ui-)?test\.m?[jt]s$/.test(f) && f !== OWNER && !f.startsWith('ci/checks/') && !READS_ONLY.has(f) && !SHIPPED_WITHOUT_APP.has(f) && existsSync(join(root, f)))
  .map(file => ({ file, text: readFileSync(join(root, file), 'utf8') }))
  .filter(({ text }) => startsChrome(text))

export function check({ root }) {
  return launchers(root)
    .filter(({ text }) => !usesStopper(text))
    .map(({ file }) => `${file} starts Chrome with --user-data-dir and does not close it with chromeStopper.`)
}
