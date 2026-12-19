import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDriver } from './driver.mjs'
import { GRAMMAR, parseStep, StepError } from './steps.mjs'
import { item, whole } from '../fixtures/look.mjs'

test('look takes a role and a name, and no step word changes meaning', () => {
  assert.deepEqual(parseStep('look button Display options'), { verb: 'look', role: 'button', name: 'Display options', said: 'look button Display options' })
  assert.equal(parseStep('look toolbar ~View').name, '~View')
  assert.throws(() => parseStep('look'), error => error instanceof StepError && /names no ARIA role/.test(error.message))
  assert.throws(() => parseStep('look button'), /names a role but no name; write look button <name>/)
  assert.throws(() => parseStep('look Save'), /names no ARIA role/)
  assert.equal(GRAMMAR.filter(([form]) => form.split(' ')[0] === 'look').length, 1)
  assert.equal(parseStep('shot toolbar of toolbar View').verb, 'shot')
  assert.equal(parseStep('in toolbar View: click button Filter').verb, 'click')
  assert.throws(() => parseStep('in toolbar View: look button Filter'), /scopes click, find, find-no, fill, value, mark, point, arrow steps, not look/)
})

test('a look step finds the control as other steps do, then only reads the page, and writes inside the drive folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-step-'))
  const calls = []
  const tree = [
    { nodeId: '1', role: { value: 'toolbar' }, name: { value: 'View' }, backendDOMNodeId: 10, childIds: ['2', '3'], ignored: false },
    { nodeId: '2', role: { value: 'button' }, name: { value: 'Filter' }, backendDOMNodeId: 11, childIds: [], parentId: '1', ignored: false },
    { nodeId: '3', role: { value: 'button' }, name: { value: 'Display options' }, backendDOMNodeId: 12, childIds: [], parentId: '1', ignored: false },
  ]
  const measured = { 11: () => item({ x: 1200, y: 16 }), 12: options => (options.whole ? whole({ x: 1234, y: 16 }) : item({ x: 1234, y: 16 })) }
  const page = {
    nodesNamed: async (role, name) => {
      calls.push(`nodesNamed ${role} ${name}`)
      return [{ backendDOMNodeId: 12 }]
    },
    onNode: async () => {
      calls.push('onNode place')
      return { modal: null }
    },
    sleep: async () => {},
    cdp: {
      send: async (method, params = {}) => {
        calls.push(method)
        if (method === 'Accessibility.getFullAXTree') return { nodes: tree }
        if (method === 'DOM.resolveNode') return { object: { objectId: `node-${params.backendNodeId}` } }
        if (method === 'Runtime.callFunctionOn') return { result: { value: measured[params.objectId.slice(5)](params.arguments[0].value) } }
        if (method === 'Page.captureScreenshot') return { data: 'iVBORw0KGgo=' }
        throw new Error(`look called ${method}`)
      },
    },
  }
  const driver = createDriver({ page, site: 'http://localhost', dir, account: {}, control: null, live: false, timeout: 300 })
  const out = await driver.run(parseStep('look button Display options'))
  assert.deepEqual(calls, [
    'nodesNamed button Display options', 'onNode place',
    'Accessibility.getFullAXTree',
    'DOM.resolveNode', 'Runtime.callFunctionOn',
    'DOM.resolveNode', 'Runtime.callFunctionOn',
    'Page.captureScreenshot',
  ])
  assert.equal(out.look, '01-look-button-Display-options.look.txt')
  assert.match(out.picked, /^01-look-button-Display-options\.look\.txt\nlook button "Display options"\n/)
  assert.deepEqual(readdirSync(dir).sort(), ['01-look-button-Display-options.look.json', '01-look-button-Display-options.look.png', '01-look-button-Display-options.look.txt'])
  const again = await driver.run(parseStep('look button Display options'))
  assert.match(again.picked, /^compare button "Display options": A 01-look-button-Display-options\.look, B 02-look-button-Display-options\.look\nno difference in \d+ facts$/m)
  const other = createDriver({ page, site: 'http://localhost', dir: mkdtempSync(join(tmpdir(), 'legan-look-step-')), account: {}, control: null, live: false, timeout: 300 })
  assert.doesNotMatch((await other.run(parseStep('look button Display options'))).picked, /^compare /m)
})
