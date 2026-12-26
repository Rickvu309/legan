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
    writeFileSync(join(root, 'src', 'lib', 'triage.ts'), 'export const SOURCES = { email: { label: "Email", icon: "mail", noun: "email", via: "by email" } }\n')
    writeFileSync(join(root, 'src', 'pages', 'demo', 'Demo.jsx'), code)
    let out
    try {
      out = execFileSync(process.execPath, [join(APP, 'scripts', 'check-harness.mjs'), '--root', root, ...[ruleId].flat().map(id => `--rule=${id}`), '--json'], { encoding: 'utf8' })
    } catch (e) {
      out = e.stdout
    }
    return JSON.parse(out)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('store/no-allocating-selector rejects direct, chained, optional-chained, and block-return allocations and allows primitive chains and nested callbacks', () => {
  const bad = runRule('store/no-allocating-selector', `
    export function Bad() {
      const a = useStore(s => s.issues.filter(i => i.open))
      const b = useStore(s => ({ a: s.a, b: s.b }))
      const c = useStore(s => [s.a, s.b])
      const d = useStore(s => s.items.filter(x => x.open).map(x => x.id))
      const e = useStore(s => { return [] })
      const f = useStore(s => s.items?.filter(x => x.open))
      return [a, b, c, d, e, f]
    }
  `)
  assert.equal(bad.errors, 6)

  const good = runRule('store/no-allocating-selector', `
    export function Good() {
      const a = useStore(s => s.issues)
      const b = useStore(s => s.documents.filter(d => d.kind === 'deck').map(d => d.id).join(' '))
      const c = useStore(s => s.issues.filter(i => i.open).length)
      const d = useStore(s => {
        const idx = s.items.findIndex(x => { const wrap = () => ({ id: x.id }); return wrap().id === 'a' })
        return idx
      })
      return [a, b, c, d]
    }
  `)
  assert.equal(good.errors, 0)
})

test('ds/select-no-null-value catches value={null} after arrow props and ignores data-value={null}', () => {
  const bad = runRule('ds/select-no-null-value', `
    export function Bad() {
      return <>
        <Select value={null} options={[{ value: 'all', label: 'All' }]} />
        <Select onChange={v => set(v)} value={null} options={[{ value: 'all', label: 'All' }]} />
      </>
    }
  `)
  assert.equal(bad.errors, 2)

  const good = runRule('ds/select-no-null-value', `
    export function Good() {
      return <Select data-value={null} value="all" options={[{ value: 'all', label: 'All' }]} />
    }
  `)
  assert.equal(good.errors, 0)
})

test('selector and Select checks keep the lines of both findings when the file is shared', () => {
  const selector = 'store/no-allocating-selector', select = 'ds/select-no-null-value'
  const both = runRule([selector, select], `const rows = useStore(() => [])
const control = <Select
  value={undefined}
/>`)
  assert.deepEqual(both.findings.map(({ line, rule }) => [line, rule]), [[1, selector], [3, select]])
  const escaped = runRule(selector, String.raw`const rows = use\u0053tore(() => [])`)
  assert.equal(escaped.errors, 1)
})
