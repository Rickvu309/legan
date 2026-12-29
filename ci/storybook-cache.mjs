import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { publishedVersion } from '../app/.storybook/identity.mjs'

const root = resolve(import.meta.dirname, '..')
export const INPUTS = ['app', 'shared', '.node-version', '.bun-version', 'ci/run.mjs', 'ci/storybook-cache.mjs']
export const BUILD_ENV = { LEGAN_CHECK_FLOWS: '1' }

export function storybookInputHash(cwd = root) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const trees = INPUTS.map(path => `${path}=${git('rev-parse', `HEAD:${path}`)}`)
  const env = Object.entries(BUILD_ENV).map(([name, value]) => `${name}=${value}`)
  return createHash('sha256').update([...trees, ...env, ''].join('\n')).digest('hex')
}

export function storybookReady(dir = join(root, 'app/storybook-static')) {
  return existsSync(join(dir, 'index.json'))
}

export function stampStorybook(dir = join(root, 'app/storybook-static'), cwd = join(root, 'app/.storybook')) {
  if (!storybookReady(dir)) throw new Error('No Storybook build at app/storybook-static')
  writeFileSync(join(dir, 'version.json'), JSON.stringify(publishedVersion(cwd)) + '\n')
}

export function clearStorybook(dir = join(root, 'app/storybook-static')) {
  rmSync(dir, { recursive: true, force: true })
}

const cmd = process.argv[2]
if (import.meta.main) {
  if (cmd === 'hash') {
    const hash = storybookInputHash()
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `hash=${hash}\n`)
    else console.log(hash)
  } else if (cmd === 'ready') {
    process.exit(storybookReady() ? 0 : 1)
  } else if (cmd === 'stamp') {
    stampStorybook()
  } else if (cmd === 'clear') {
    clearStorybook()
  } else {
    process.exit(2)
  }
}
