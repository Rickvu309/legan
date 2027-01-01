import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { onlineOf, pressSays } from './onlineChecks.ts'

const passed: WorkCheck = { name: 'Lint', command: 'npm run lint', status: 'passed', exitCode: 0, durationMs: 9, log: null }
const waiting: WorkCheck = { ...passed, name: 'Links', command: 'npm run links', status: 'not_run', exitCode: null, online: true, waits: true }
const evidence = (more: Partial<WorkEvidence> = {}): WorkEvidence => ({ repository: 'r', base: 'a', head: 'b', branch: 'c', files: [], patch: null, patchTruncated: false, redacted: false, checks: [passed, waiting], ...more })
const computer = (install?: string) => ({ repos: [{ key: 'r', name: 'r', defaultBranch: 'main', host: 'github' as const, checks: [], ...(install && { install }) }] })
const of = (more?: Partial<WorkEvidence>, held = computer()) => onlineOf({ evidence: evidence(more), repository: 'r' }, held)

test('a build without an online check or a changed list of packages has nothing to press', () => {
  assert.equal(of({ checks: [passed] }), null)
  assert.equal(onlineOf({ evidence: null, repository: 'r' }, computer()), null)
  assert.equal(of({ checks: [], packages: { changed: ['package.json'] } }, computer('npm ci')), null, 'there is no check to run after the install')
  assert.equal(of({ checks: [passed], packages: { changed: ['package.json'] } }), null, 'the computer has no install command any more')
})

test('the page names the commands, the files that decide and whether the install can move', () => {
  const found = of({ touched: [{ path: 'package.json', how: 'decides' }, { path: 'a.test.ts', how: 'added' }] })
  assert.deepEqual(found, { commands: ['npm run links'], decides: ['package.json'], cut: false, waits: true, offers: true, install: null, reinstalls: false, movable: true })
  assert.equal(of({ checks: [passed, { ...waiting, waits: undefined }] })?.waits, true, 'one that did not run for another reason also waits for a press')
  const both = of({ packages: { changed: ['package.json'] }, again: { at: 'x', install: passed } }, computer('npm ci'))
  assert.deepEqual([both?.install, both?.reinstalls, both?.movable], ['npm ci', true, false])
  assert.equal(onlineOf({ evidence: evidence(), repository: 'r' }, undefined)?.movable, false)
})

test('the page names every changed file that stands in a command it runs, tests and the install too', () => {
  const changed = ['test/links.test.mjs', 'scripts/links.mjs', '.npmrc', 'package-lock.json', 'setup.sh', 'src/other.js']
  const files = changed.map(path => ({ path, change: 'modified' as const, added: 1, removed: 0 }))
  const checks = [{ ...passed, command: 'node src/other.js' }, { ...waiting, command: 'node test/links.test.mjs' }, waiting]
  const more = { files, checks, packages: { changed: ['package-lock.json'] }, touched: [{ path: 'test/links.test.mjs', how: 'changed' as const }] }
  assert.deepEqual(of(more, computer('sh ./setup.sh'))?.decides, ['test/links.test.mjs', 'setup.sh', 'src/other.js', 'package-lock.json', '.npmrc'])
  assert.deepEqual(of(more)?.decides, ['test/links.test.mjs'], 'without an install only the online checks and the ones after them run')
})

test('before an online check, a renamed file is listed once, at its new name', () => {
  const moved = (from: string, path: string) => ({ path, from, change: 'renamed' as const, added: 0, removed: 0 })
  const files = [moved('links.mjs', 'scripts/links.mjs'), moved('src/b.js', 'src/a.js'), moved('.npmrc', 'npmrc.txt'), moved('pom.xml', 'old/pom.xml')]
  const checks = [{ ...waiting, command: 'node links.mjs' }]
  assert.deepEqual(of({ files, checks })?.decides, ['scripts/links.mjs'])
  assert.deepEqual(of({ files, checks, touched: [{ path: 'scripts/links.mjs', how: 'decides' }] })?.decides, ['scripts/links.mjs'])
  assert.deepEqual(of({ files, checks, packages: { changed: ['pom.xml', 'old/pom.xml'] } }, computer('npm ci'))?.decides, ['scripts/links.mjs', 'old/pom.xml', 'npmrc.txt'])
})

test('a list of files that was cut says so, also when no file that decides is left in it', () => {
  const touched = [{ path: 'package.json', how: 'decides' as const }]
  const cutOf = (more: Partial<WorkEvidence>) => { const found = of(more); return [found?.decides, found?.cut] }
  assert.deepEqual([{ left: { touched: 3 }, touched }, { left: { files: 1 } }, { left: { unseen: 1, packages: 2 }, touched }, { touched }].map(cutOf), [[['package.json'], true], [[], true], [['package.json'], false], [['package.json'], false]])
})

test('a press says what it does, and why it did not finish', () => {
  const says = (state: 'running' | 'done' | 'failed', reason: string | null = null, waits: { reason: string | null } | null = null, error: string | null = null) => pressSays({ evidence: evidence(), press: { run: 'r', at: 'x', state, install: false, reason, error } }, 'Mac', waits)
  assert.equal(says('running')?.says, 'Running on Mac')
  assert.deepEqual(says('running', null, { reason: 'Another job runs there.' }), { look: 'busy', says: 'Waiting for Mac', why: 'Another job runs there.' })
  assert.deepEqual(says('failed', 'stopped', null, 'The checks were stopped.'), { look: 'open', says: 'You stopped the checks' })
  assert.deepEqual(says('failed', 'install_failed', null, 'It ended with code 7.'), { look: 'open', says: 'The install failed', why: 'It ended with code 7.' })
  assert.equal(pressSays({ evidence: evidence({ checks: [passed] }) }, 'Mac'), null)
})
