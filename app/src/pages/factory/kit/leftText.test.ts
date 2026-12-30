import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'

type Left = { words: string; remove: () => () => void }
const page = { left: null as Left | null, arriving: false, buttons: {} as Record<string, () => void>, visits: [] as string[], copied: [] as string[], toasts: [] as { action?: string; onAction?: () => void }[] }
Object.assign(globalThis, { leftPage: page })

const OWN: Record<string, string> = {
  Button: 'props => { globalThis.leftPage.buttons[props.children] = props.onClick; return props.children }',
  Callout: 'props => [props.title, props.children]',
  EmptyState: 'props => [props.title, props.text, props.children]',
  FACTORY_START: '"/factory"',
  navigate: 'path => { globalThis.leftPage.visits.push(path) }',
  copyWithToast: 'text => { globalThis.leftPage.copied.push(text) }',
  toast: '(message, more) => { globalThis.leftPage.toasts.push(more) }',
  useArriving: '() => globalThis.leftPage.arriving',
  useLeftText: '() => globalThis.leftPage.left',
  KINDS: '{ feedback: { collection: "feedback", name: "Feedback" } }',
}
const written = new Map<string, string>()
const standIns = new Map<string, string>()
for (const name of ['./RecordPage.tsx', './LeftText.tsx']) {
  const url = new URL(name, import.meta.url)
  const source = readFileSync(url, 'utf8')
  written.set(url.href, (await transformWithOxc(source, url.pathname, { jsx: { runtime: 'automatic', development: false } })).code)
  for (const [, names, from] of source.matchAll(/^import (?:\{([^}]+)\} from )?'(\.[^']+)'/gm)) {
    if (from === './LeftText.tsx') continue
    const values = (names ?? '').split(',').map(one => one.trim()).filter(one => one && !one.startsWith('type '))
    standIns.set(`${url.href} ${from}`, values.map(one => `export const ${one} = ${OWN[one] ?? '(props => props?.children ?? null)'}`).join('\n'))
  }
}
registerHooks({
  resolve: (specifier, context, nextResolve) => standIns.has(`${context.parentURL} ${specifier}`) ? { url: `stand-in:${context.parentURL} ${specifier}`, shortCircuit: true } : nextResolve(specifier, context),
  load(url, context, nextLoad) {
    const source = written.get(url) ?? standIns.get(decodeURI(url.replace(/^stand-in:/, '')))
    return source === undefined ? nextLoad(url, context) : { format: 'module', shortCircuit: true, source }
  },
})
const { RecordNotFound } = await import('./RecordPage.tsx')

const shown = () => renderToStaticMarkup(createElement(RecordNotFound, { kind: 'feedback', id: 'FB-12' }))

test('a record that can’t be opened shows the text typed there, to copy or delete, and claims nothing else', () => {
  let state = 'there'
  page.left = { words: 'Slow export\nIt takes a minute', remove: () => { state = 'deleted'; return () => { state = 'back' } } }
  const html = shown()
  assert.match(html, /FB-12 can’t be opened/)
  assert.match(html, /<p dir="auto">Slow export<\/p><p dir="auto">It takes a minute<\/p>/)
  assert.doesNotMatch(html, /not found|archived|deleted|never existed/)
  page.buttons['Copy text']!()
  assert.deepEqual(page.copied, ['Slow export\nIt takes a minute'])
  page.buttons['Delete text']!()
  assert.equal(state, 'deleted')
  assert.equal(page.toasts[0]?.action, 'Undo')
  page.toasts[0]?.onAction?.()
  assert.equal(state, 'back')
})

test('a record that has not loaded yet shows no left text', () => {
  page.left = { words: 'Slow export', remove: () => () => {} }
  page.arriving = true
  assert.doesNotMatch(shown(), /Slow export/)
  page.arriving = false
})

test('without saved text a missing record offers a way back to Factory', () => {
  page.left = null
  page.buttons = {}
  const html = shown()
  assert.match(html, /Feedback not found/)
  assert.doesNotMatch(html, /can’t be opened|Copy text|Delete text/)
  const buttons = Object.values(page.buttons)
  assert.equal(buttons.length, 1)
  buttons[0]!()
  assert.deepEqual(page.visits, ['/factory'])
})
