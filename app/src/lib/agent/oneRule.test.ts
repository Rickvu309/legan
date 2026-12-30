import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const src = join(import.meta.dirname, '../..')
const SHOWS_THE_SETTING = new Set(['lib/agent/computer.ts', 'pages/assist/workTarget.ts', 'pages/settings/computers.tsx', 'pages/settings/oneComputer.tsx', 'pages/settings/workRoutes.ts'])

const CHOOSES: [RegExp, string][] = [
  [/\b(chosen|saved)Computer\b/, 'reads the default computer'],
  [/\bworkTarget\(/, 'works out the computer without the server’s answer'],
  [/\.find\([^\n]*\.status === 'online'/, 'takes the first computer that is online'],
  [/\.computer\??\.machine\b/, 'reads the default computer'],
]

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : /\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name) ? [path] : []
  })
}

const chooses = (text: string) => CHOOSES.filter(([pattern]) => pattern.test(text)).map(([, what]) => what)

test('no page chooses a computer or an account by itself: it asks the server’s rule through useWorkTarget', () => {
  assert.deepEqual(files(src).flatMap(file => {
    const name = relative(src, file)
    return SHOWS_THE_SETTING.has(name) ? [] : chooses(readFileSync(file, 'utf8')).map(what => `${name} ${what}`)
  }), [])
})

test('the check sees each way a page could choose', () => {
  const ways = ['chosenComputer(setting, list)', 'workTarget(setting, list)', "computers.find(c => c.status === 'online')", 'useStore(s => s.computer.machine)']
  assert.deepEqual(ways.map(way => chooses(way).length), [1, 1, 1, 1])
  assert.deepEqual(chooses("useWorkTarget({ kind: 'chat' })"), [])
})
