import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const heavySlotScript = join(import.meta.dirname, 'heavy-slot.mjs')
const GUARD = /\bheavySlot\(|\bchromeForCheck\(/

export const isGuarded = file => /(^|\/)heavy-slot\.mjs$/.test(file) || (existsSync(file) && GUARD.test(readFileSync(file, 'utf8')))

const fakeBun = `
const { spawnSync } = require('node:child_process')
const { appendFileSync, readFileSync } = require('node:fs')
const { resolve } = require('node:path')
let args = process.argv.slice(2).filter(a => a !== '-s' && a !== '--silent')
let cwd = process.cwd()
const at = args.indexOf('--cwd')
if (at === 0) {
  console.log('Usage: bun run [flags] <file or script>')
  process.exit(0)
}
if (at > 0) {
  cwd = resolve(cwd, args[at + 1])
  args.splice(at, 2)
}
appendFileSync(process.env.NPM_WALK_LOG, JSON.stringify({ tool: 'bun', args, cwd }) + '\\n')
const name = args[0] === 'run' ? args[1] : null
if (!name) process.exit(0)
const script = JSON.parse(readFileSync(resolve(cwd, 'package.json'), 'utf8')).scripts?.[name]
if (!script) {
  console.error('npm-walk: no script ' + name + ' in ' + cwd)
  process.exit(1)
}
process.exit(spawnSync('sh', ['-c', script], { cwd, stdio: 'inherit', env: process.env }).status ?? 1)
`

const fakeNpm = `
const { spawnSync } = require('node:child_process')
const { appendFileSync, readFileSync } = require('node:fs')
const { resolve } = require('node:path')
let args = process.argv.slice(2).filter(a => a !== '-s' && a !== '--silent')
let cwd = process.cwd()
const at = args.indexOf('--prefix')
if (at >= 0) {
  cwd = resolve(cwd, args[at + 1])
  args.splice(at, 2)
}
appendFileSync(process.env.NPM_WALK_LOG, JSON.stringify({ tool: 'npm', args, cwd }) + '\\n')
const name = args[0] === 'run' || args[0] === 'run-script' ? args[1] : args[0] === 'test' ? 'test' : null
if (!name) process.exit(0)
const script = JSON.parse(readFileSync(resolve(cwd, 'package.json'), 'utf8')).scripts?.[name]
if (!script) {
  console.error('npm-walk: no script ' + name + ' in ' + cwd)
  process.exit(1)
}
process.exit(spawnSync('sh', ['-c', script], { cwd, stdio: 'inherit', env: process.env }).status ?? 1)
`

const fakeNode = `
const { spawnSync } = require('node:child_process')
const { appendFileSync, existsSync, readFileSync } = require('node:fs')
const { basename, resolve } = require('node:path')
const args = process.argv.slice(2)
const file = args[0] && !args[0].startsWith('-') ? resolve(args[0]) : null
const text = file && existsSync(file) ? readFileSync(file, 'utf8') : ''
const wrapper = file && basename(file) === 'heavy-slot.mjs'
const guarded = wrapper || /\\bheavySlot\\(|\\bchromeForCheck\\(/.test(text)
const record = { tool: 'node', args, cwd: process.cwd(), guarded }
if (guarded) {
  const label = wrapper ? args[1] : basename(file)
  const decision = spawnSync(process.env.NPM_WALK_NODE, [process.env.NPM_WALK_SLOT, label, '--', 'true'], { env: process.env, encoding: 'utf8' })
  Object.assign(record, { label, status: decision.status, stderr: decision.stderr, reason: process.env.LEGAN_LOCAL ?? null, wait: process.env.LEGAN_HEAVY_WAIT ?? null })
}
appendFileSync(process.env.NPM_WALK_LOG, JSON.stringify(record) + '\\n')
process.exit(guarded ? record.status ?? 1 : 0)
`

function tool(dir, name, body) {
  const path = join(dir, name)
  writeFileSync(path, `#!${process.execPath}\n${body}`)
  chmodSync(path, 0o755)
}

export function walkNpm(args, { cwd, env = {} }) {
  const scratch = mkdtempSync(join(tmpdir(), 'npm-walk-'))
  try {
    const bin = join(scratch, 'bin')
    mkdirSync(bin)
    tool(bin, 'bun', fakeBun)
    tool(bin, 'npm', fakeNpm)
    tool(bin, 'node', fakeNode)
    tool(bin, 'npx', `require('node:fs').appendFileSync(process.env.NPM_WALK_LOG, JSON.stringify({ tool: 'npx', args: process.argv.slice(2) }) + '\\n')`)
    const log = join(scratch, 'walk.jsonl')
    const slots = join(scratch, 'slots')
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CI|GITHUB_|LEGAN_)/.test(name)))
    const runner = args.includes('--prefix') ? 'npm' : 'bun'
    const run = spawnSync(join(bin, runner), args, {
      cwd,
      encoding: 'utf8',
      env: { ...inherited, TMPDIR: scratch, LEGAN_HEAVY_DIR: slots, LEGAN_HEAVY_SLOTS: '1', ...env, PATH: bin + delimiter + process.env.PATH, NPM_WALK_LOG: log, NPM_WALK_NODE: process.execPath, NPM_WALK_SLOT: heavySlotScript },
    })
    const steps = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
    const logged = join(env.LEGAN_HEAVY_DIR ?? slots, 'runs.jsonl')
    const granted = existsSync(logged) ? readFileSync(logged, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
    return { status: run.status, output: run.stdout + run.stderr, steps, guarded: steps.filter(step => step.guarded), granted }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
