import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { createEdits, type EditStore, type Fields } from '../kit/edits.ts'
import type { Item } from './model.ts'

type Field = { value: string; onChange: (event: { target: { value: string } }) => void; onKeyDown: (event: object) => void }
const page = { edits: null as EditStore | null, from: null as Field | null }
Object.assign(globalThis, { feedbackPage: page })

const RECORD = new URL('./FeedbackRecord.tsx', import.meta.url).href
const written = readFileSync(new URL(RECORD), 'utf8')
const { code } = await transformWithOxc(written, new URL(RECORD).pathname, { jsx: { runtime: 'automatic', development: false } })
const REAL = ['./model.ts', './words.ts', '../kit/clock.ts']
const OWN: Record<string, string> = {
  Input: 'props => { globalThis.feedbackPage.from = props; return null }',
  useTime: '() => text => text',
  useUploads: '() => ({ files: [] })',
  useEdits: '(collection, record) => ({ value: globalThis.feedbackPage.edits.view(collection, record.id).mine, edit: fields => globalThis.feedbackPage.edits.edit(collection, record.id, fields) })',
}
const standIns = new Map([...written.matchAll(/^import \{([^}]+)\} from '(\.[^']+)'/gm)].filter(([, , from]) => !REAL.includes(from!)).map(([, names, from]) => [
  from!,
  names!.split(',').map(name => name.trim()).filter(name => !name.startsWith('type ')).map(name => `export const ${name} = ${OWN[name] ?? '(props => props?.children ?? null)'}`).join('\n'),
]))
registerHooks({
  resolve: (specifier, context, nextResolve) => context.parentURL === RECORD && standIns.has(specifier) ? { url: `stand-in:${specifier}`, shortCircuit: true } : nextResolve(specifier, context),
  load(url, context, nextLoad) {
    const source = url === RECORD ? code : standIns.get(url.replace(/^stand-in:/, ''))
    return source === undefined ? nextLoad(url, context) : { format: 'module', shortCircuit: true, source }
  },
})
const { FeedbackRecord } = await import('./FeedbackRecord.tsx')

const KEY = 'factory:edit:feedback:f-1'

function browser() {
  const server: Fields = { from: 'Mai' }
  const kept: Record<string, string> = {}
  const sent: Fields[] = []
  const wait = () => new Promise(resolve => setTimeout(resolve, 0))
  const open = () => {
    let next: (() => void) | null = null
    page.edits = createEdits({
      server: () => ({ ...server }),
      write: (_collection, _id, fields) => {
        sent.push(fields)
        Object.assign(server, fields)
      },
      settled: wait,
      reachable: () => true,
      keep: (key, text) => {
        if (text) kept[key] = text
        else delete kept[key]
      },
      kept: () => kept,
      problem: () => null,
      later: fn => {
        next = fn
        return () => { next = null }
      },
    })
    page.edits.resume()
    return { rest: async () => { next?.(); await wait(); await wait() } }
  }
  const field = () => {
    const item = { id: 'f-1', key: 'FB-1', project: 'p', title: 'Slow export', body: [], place: 'planned', of: null, archivedAt: null, files: [], labels: [], source: '', receivedAt: '2026-12-29T08:00:00.000Z', createdAt: '2026-12-29T08:00:00.000Z', ...server } as unknown as Item
    renderToStaticMarkup(createElement(FeedbackRecord, { item, themes: [], sources: [], onTheme: () => {}, onDismiss: () => {} }))
    return page.from!
  }
  const type = (value: string) => field().onChange({ target: { value } })
  return { server, kept, sent, wait, open, field, type }
}

test('a name typed in From is there after the page fails, and is saved once', async () => {
  const { server, kept, sent, wait, open, field, type } = browser()
  open()
  type('Lan')
  type('Lan Tran')
  assert.ok(kept[KEY], 'the name is kept before the field is left')
  assert.deepEqual(sent, [])
  const again = open()
  assert.equal(field().value, 'Lan Tran')
  await wait()
  await again.rest()
  assert.deepEqual([sent, server['from'], kept], [[{ from: 'Lan Tran' }], 'Lan Tran', {}])
  open()
  await wait()
  assert.equal(sent.length, 1)
})

test('a name changed somewhere else while the page was away is not overwritten', async () => {
  const { server, sent, wait, open, type } = browser()
  open()
  type('Lan')
  server['from'] = 'Hoa'
  open()
  await wait()
  assert.deepEqual([sent, server['from'], page.edits!.view('feedback', 'f-1').state], [[], 'Hoa', 'clash'])
})

test('From is saved on one line, cut to 320 characters, and can be empty', async () => {
  const { sent, open, type } = browser()
  const { rest } = open()
  type(`  Lan \n Tran ${'x'.repeat(400)}`)
  await rest()
  type('')
  await rest()
  assert.deepEqual(sent, [{ from: `Lan Tran ${'x'.repeat(311)}` }, { from: '' }])
})
