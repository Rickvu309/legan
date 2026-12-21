import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const APP = resolve(import.meta.dirname, '..')

function runRule(ruleId, code) {
  const root = mkdtempSync(join(tmpdir(), 'legan-store-selector-'))
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true })
    writeFileSync(join(root, 'scripts', 'motion-todo.txt'), '')
    for (const sub of ['components', 'layout', 'overlays', 'templates']) {
      mkdirSync(join(root, 'src', 'design-system', sub), { recursive: true })
    }
    mkdirSync(join(root, 'src', 'pages', 'demo'), { recursive: true })
    cpSync(join(APP, 'src', 'design-system', 'tokens'), join(root, 'src', 'design-system', 'tokens'), { recursive: true })
    mkdirSync(join(root, 'src', 'design-system', 'icons'), { recursive: true })
    writeFileSync(join(root, 'src', 'design-system', 'icons', 'icons.js'), 'export const ICONS = {}\n')
    mkdirSync(join(root, 'src', 'lib'), { recursive: true })
    writeFileSync(join(root, 'src', 'lib', 'triage.js'), 'export const SOURCES = { email: { label: "Email", icon: "mail", noun: "email", via: "by email" } }\n')
    writeFileSync(join(root, 'src', 'pages', 'demo', 'Demo.jsx'), code)
    let out
    try {
      out = execFileSync(process.execPath, [join(APP, 'scripts', 'check-harness.mjs'), '--root', root, '--rule', ruleId, '--json'], { encoding: 'utf8' })
    } catch (e) {
      out = e.stdout
    }
    return JSON.parse(out)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('store/no-allocating-selector rejects allocating useStore selectors and allows raw slices', () => {
  const bad = runRule('store/no-allocating-selector', `
    export function Bad() {
      const a = useStore(s => s.issues.filter(i => i.open))
      const b = useStore(s => ({ a: s.a, b: s.b }))
      const c = useStore(s => [s.a, s.b])
      return [a, b, c]
    }
  `)
  assert.equal(bad.errors, 3)

  const good = runRule('store/no-allocating-selector', `
    export function Good() {
      const a = useStore(s => s.issues)
      const b = useStore(s => s.documents.filter(d => d.kind === 'deck').map(d => d.id).join(' '))
      return [a, b]
    }
  `)
  assert.equal(good.errors, 0)
})

test('ds/select-no-null-value rejects null/undefined Select values and allows string sentinels', () => {
  const bad = runRule('ds/select-no-null-value', `
    export function Bad() {
      return <Select value={null} options={[{ value: 'all', label: 'All' }]} />
    }
  `)
  assert.equal(bad.errors, 1)

  const good = runRule('ds/select-no-null-value', `
    export function Good() {
      return <Select value="all" options={[{ value: 'all', label: 'All' }]} />
    }
  `)
  assert.equal(good.errors, 0)
})
