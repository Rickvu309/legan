import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const cli = resolve(import.meta.dirname, '..')
export const repo = resolve(cli, '..')

export function checkoutAt(root) {
  const app = join(root, 'app')
  mkdirSync(app, { recursive: true })
  for (const path of ['src', 'scripts', '.storybook', 'public', 'index.html', 'vite.config.js', 'package.json', 'bun.lock']) {
    cpSync(join(repo, 'app', path), join(app, path), { recursive: true })
  }
  cpSync(join(repo, 'packwerk.yml'), join(root, 'packwerk.yml'))
  cpSync(join(repo, 'shared'), join(root, 'shared'), { recursive: true })
  symlinkSync(join(repo, 'app/node_modules'), join(app, 'node_modules'), 'junction')
  return { root, app, pages: join(app, 'src/pages') }
}

export function checkout(t) {
  const root = mkdtempSync(join(tmpdir(), 'legan-cli-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return checkoutAt(root)
}

function options(cwd) {
  const env = { ...process.env }
  if (env.NO_COLOR) delete env.FORCE_COLOR
  return { cwd, encoding: 'utf8', env }
}

export function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], options(cwd))
  if (result.error) throw result.error
  return result
}

export function json(cwd, ...args) {
  const { status, stdout, stderr } = run(cwd, ...args, '--json')
  assert.equal(status, 0, stderr)
  return JSON.parse(stdout)
}

export function fails(cwd, pattern, ...args) {
  const { status, stdout, stderr } = run(cwd, ...args, '--json')
  assert.equal(status, 1, args.join(' '))
  assert.equal(stdout, '')
  assert.match(JSON.parse(stderr).error, pattern)
}

export function runAsync(cwd, ...args) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [cli, ...args], { ...options(cwd), maxBuffer: 2 ** 26 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error)
      else resolve({ status: child.exitCode, stdout, stderr })
    })
  })
}

export async function jsonAsync(cwd, ...args) {
  const { status, stdout, stderr } = await runAsync(cwd, ...args, '--json')
  assert.equal(status, 0, stderr)
  return JSON.parse(stdout)
}

export async function failsAsync(cwd, pattern, ...args) {
  const { status, stdout, stderr } = await runAsync(cwd, ...args, '--json')
  assert.equal(status, 1, args.join(' '))
  assert.equal(stdout, '')
  assert.match(JSON.parse(stderr).error, pattern)
}
