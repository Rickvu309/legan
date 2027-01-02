import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { available, factoryOn, mayShow, productShown, officeOpen } from './available.ts'

const src = join(import.meta.dirname, '..')
const own = readFileSync(join(import.meta.dirname, 'available.ts'), 'utf8')
const names = (from: string, to: string, name: RegExp): string[] => {
  const start = own.indexOf(from)
  return [...own.slice(start, own.indexOf(to, start)).matchAll(name)].map(m => m[1]!)
}
const known = new Set([...names('const NO_SERVER = {', '\n}', /^ {2}(\w+):/gm), ...names('const NEEDS_SERVER', '\n', /'(\w+)'/g)])

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(path)
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(entry.name)) yield path
  }
}

test('every available(feature) names a feature available.ts knows, so a typo cannot turn a demo branch on for signed-in people', () => {
  assert.ok(known.has('localRunner') && known.has('reviews') && known.has('conversation'))
  const unknown: string[] = []
  for (const file of sources(src)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/\bavailable\(\s*['"`](\w+)['"`]\s*\)/g)) {
      if (!known.has(m[1]!)) unknown.push(`${relative(src, file)}: ${m[1]}`)
    }
  }
  assert.deepEqual(unknown, [])
})

for (const role of ['Owner', 'Admin', 'Member'] as const) {
  test(`${role} access to personal features in a shared workspace`, () => {
    const workspace = { role, isShared: true }
    for (const workspaceInvites of [true, false]) {
      const state = { workspace, workspaceInvites, people: [] }
      assert.equal(available('personalWorkspace', state), role === 'Owner')
      assert.equal(available('conversation', state), role === 'Owner')
      assert.equal(factoryOn({ ...state, settings: {} }), role === 'Owner')
    }
  })
}

test('Factory is on for a person when the workspace switch is on and this person has Factory, whatever their role', () => {
  const on = { features: { factory: { enabled: true } } }
  const off = { features: { factory: { enabled: false } } }
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    const workspace = { role, isShared: true }
    for (const workspaceFactory of [true, false]) {
      assert.equal(factoryOn({ workspace, workspaceInvites: false, workspaceFactory, settings: on }), workspaceFactory, `${role} ${workspaceFactory}`)
      assert.equal(factoryOn({ workspace, workspaceInvites: false, workspaceFactory, settings: off }), false)
    }
  }
  assert.equal(factoryOn({ settings: {} }), true)
})

const OFFICE_PAGES = ['/issues', '/issue/ADV-1', '/documents', '/document/one', '/library', '/projects', '/project/one', '/inbox', '/inbox/one', '/work', '/work/one', '/search?q=one', '/agent', '/workspace', '/views', '/view/one', '/automations', '/automation/new', '/initiatives', '/initiative/one', '/team/one', '/team/one/issues', '/reviews', '/review/one', '/bot', '/bot/email', '/settings/labels', '/settings/templates/one', '/settings/work', '/settings/connections', '/settings/project-statuses']
const OPEN_PAGES = ['/members', '/members?invite=1', '/person/one', '/invitation/one', '/invitations', '/teams', '/settings', '/settings/teams/one', '/settings/preferences', '/settings/workspace/delete', '/settings/billing/plan', '/settings/security', '/settings/audit', '/settings/factory', '/settings/documents', '/settings/agents', '/factory', '/factory/one/documents/two', '/work-order/WO-1/review', '/requirement/REQ-1', '/router', '/router/hub/one']

test('while Office is closed its pages are closed, and the account, Factory and Router stay open', () => {
  for (const path of OFFICE_PAGES) assert.equal(mayShow({ officeClosed: true }, path), false, path)
  for (const path of OPEN_PAGES) assert.equal(mayShow({ officeClosed: true }, path), true, path)
})

test('without a word from the server Office is open', () => {
  for (const state of [{}, { officeClosed: false }]) {
    assert.equal(officeOpen(state), true)
    for (const path of [...OFFICE_PAGES, ...OPEN_PAGES]) assert.equal(mayShow(state, path), true, path)
  }
})

test('while Office is closed its account and workspace pages count as Factory, and the private beta page as Office', () => {
  const named = (path: string, officeClosed: boolean) => productShown({ officeClosed }, path)?.name
  for (const path of ['/members', '/person/one', '/settings', '/settings/teams/one']) assert.deepEqual([named(path, true), named(path, false)], ['Factory', 'Office'], path)
  assert.equal(named('/issues', true), 'Office')
  assert.equal(named('/router', true), 'Router')
  assert.equal(named('/work-order/WO-1', true), 'Factory')
})
