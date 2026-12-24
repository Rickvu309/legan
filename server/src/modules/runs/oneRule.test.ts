import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const modules = join(import.meta.dirname, '..')

const CHOOSES: [RegExp, string][] = [
  [/\b(?:defaultAgent|defaultComputer|settingFor|agentFor)\(/, 'reads the person’s setting'],
  [/\bsettings\??\.(?:agent|machine|models|routes)\b/, 'reads the person’s setting'],
  [/\.find\([^\n]*\.status === 'online'/, 'takes the first computer that is online'],
]

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

const chooses = (text: string) => CHOOSES.filter(([pattern]) => pattern.test(text)).map(([, what]) => what)

test('only the rule in runs chooses the account and the computer of a job', () => {
  assert.deepEqual(files(modules).flatMap(file => {
    const name = relative(modules, file)
    return name.startsWith('runs/') ? [] : chooses(readFileSync(file, 'utf8')).map(what => `${name} ${what}`)
  }), [])
})

test('the check sees each way a module could choose', () => {
  assert.deepEqual(['agentFor(settings)', 'settings.agent', "list.find(c => c.status === 'online')"].map(way => chooses(way).length), [1, 1, 1])
})
