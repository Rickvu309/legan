import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { READ_ONLY_CALLS, axFamily, createLook, loadReferences, pictureClip } from './look.mjs'
import { checkEvidence } from './evidence-check.mjs'
import { MEASURE } from './look-page.mjs'
import { LOOK_FORMAT } from './look-text.mjs'
import { item, whole } from '../fixtures/look.mjs'

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const ax = (nodeId, role, name, backendDOMNodeId, childIds = [], parentId, extra = {}) => ({ nodeId, role: { value: role }, name: { value: name }, backendDOMNodeId, childIds, parentId, ignored: false, ...extra })

const TREE = [
  ax('1', 'RootWebArea', 'Legan', 1, ['2']),
  ax('2', 'toolbar', 'View', 10, ['3'], '1'),
  ax('3', 'generic', '', 20, ['4', '5', '6', '7'], '2'),
  ax('4', 'button', 'Filter', 11, ['8'], '3'),
  ax('5', 'button', 'Display options', 12, [], '3'),
  ax('6', 'button', 'Group', 13, [], '3'),
  ax('7', 'none', '', 21, [], '3', { ignored: true }),
  ax('8', 'StaticText', 'Filter', 30, [], '4'),
]

function fakePage(measured) {
  const calls = []
  const page = {
    cdp: {
      send: async (method, params = {}) => {
        calls.push({ method, params })
        if (method === 'Accessibility.getFullAXTree') return { nodes: TREE }
        if (method === 'DOM.resolveNode') return { object: { objectId: `node-${params.backendNodeId}` } }
        if (method === 'Runtime.callFunctionOn') return { result: { value: measured[params.objectId.slice(5)](params.arguments[0].value) } }
        if (method === 'Page.captureScreenshot') return { data: PNG_1X1 }
        throw new Error(`look called ${method}`)
      },
    },
  }
  return { page, calls }
}

const MEASURED = {
  10: () => item({ x: 1200, y: 16, width: 96, lines: 0 }),
  11: () => item({ x: 1200, y: 16 }),
  12: options => (options.whole ? { ...whole({ x: 1234, y: 16 }), matches: ['.btn'] } : item({ x: 1234, y: 16 })),
  13: () => item({ x: 1268, y: 16 }),
}

const references = async () => ({
  roles: [{ selector: '.btn', part: 'Header icon button', label: 'header.iconButton.size', check: 'height', expected: 28 }, { selector: '.row', part: 'Row', label: 'list.row.height', check: 'height', expected: 44 }],
  selectors: ['.btn', '.row'],
  colours: { light: { '--muted': '#5C5C5E' }, dark: {} },
})

test('the AX family of a control skips generic wrappers and ignored nodes', () => {
  const family = axFamily(TREE, 12)
  assert.equal(family.target.name.value, 'Display options')
  assert.deepEqual(family.before.map(n => n.name.value), ['Filter'])
  assert.deepEqual(family.after.map(n => n.name.value), ['Group'])
  assert.deepEqual(axFamily(TREE, 10).children.map(n => n.name.value), ['Filter', 'Display options', 'Group'])
  assert.equal(axFamily(TREE, 999).target, null)
})

test('look only reads the page: one AX tree, one measuring call per control, one 1x picture, and nothing that clicks, scrolls, focuses or styles', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-test-'))
  const { page, calls } = fakePage(MEASURED)
  let n = 3
  const look = createLook({ page, dir, nextBase: name => `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9-]+/gi, '-')}`, references })
  const out = await look.record({ said: 'look button Display options', role: 'button', name: 'Display options' }, 12)
  assert.deepEqual(calls.map(c => c.method), [
    'Accessibility.getFullAXTree',
    'DOM.resolveNode', 'Runtime.callFunctionOn',
    'DOM.resolveNode', 'Runtime.callFunctionOn',
    'DOM.resolveNode', 'Runtime.callFunctionOn',
    'Page.captureScreenshot',
  ])
  assert.ok(calls.every(c => READ_ONLY_CALLS.includes(c.method)))
  assert.deepEqual(calls.filter(c => c.method === 'DOM.resolveNode').map(c => c.params.backendNodeId), [12, 11, 13])
  assert.deepEqual(calls[2].params.arguments[0].value, { whole: true, selectors: ['.btn', '.row'] })
  assert.equal(calls[2].params.functionDeclaration, MEASURE)
  assert.deepEqual(calls.at(-1).params, { format: 'png', captureBeyondViewport: false, clip: { x: 1226, y: 8, width: 44, height: 44, scale: 0.5 } })
  assert.equal(out.look, '04-look-button-Display-options.look.txt')
  assert.match(out.picked, /^04-look-button-Display-options\.look\.txt\nlook button "Display options"\n/)
  assert.match(out.picked, /^reference Header icon button \(header\.iconButton\.size\): same height 28$/m)
  assert.match(out.picked, /^ {10}text --muted #5c5c5e, reference #5c5c5e, same$/m)
  assert.match(out.picked, /^picture {3}04-look-button-Display-options\.look\.png, 1x 44×44, about 3 tokens to read/m)
  assert.deepEqual(readdirSync(dir).sort(), ['04-look-button-Display-options.look.json', '04-look-button-Display-options.look.png', '04-look-button-Display-options.look.txt'])
  const saved = JSON.parse(readFileSync(join(dir, '04-look-button-Display-options.look.json'), 'utf8'))
  assert.equal(saved.format, LOOK_FORMAT)
  assert.deepEqual(saved.neighbours.map(x => [x.role, x.name, x.side]), [['button', 'Filter', 'before'], ['button', 'Group', 'after']])
})

test('the measuring function never changes the page it reads', () => {
  const forbidden = [/\.focus\(/, /\.blur\(/, /\.click\(/, /scroll(Into|To|By)|scrollTop\s*=|scrollLeft\s*=/, /\.style\./, /setAttribute|removeAttribute|toggleAttribute/, /classList\.(add|remove|toggle)/, /\.(append|prepend|remove|replaceWith|insertBefore|appendChild|removeChild)\(/, /innerHTML|outerHTML|textContent\s*=|innerText\s*=/, /dispatchEvent|new (Mouse|Keyboard|Pointer|Focus)Event/, /document\.(write|open)/, /\.(select|setSelectionRange)\(/, /getSelection/]
  for (const pattern of forbidden) assert.doesNotMatch(MEASURE, pattern, String(pattern))
})

test('a second look at the same control in one drive prints what changed since the first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-test-'))
  let width = 28
  const measured = { ...MEASURED, 12: options => (options.whole ? whole({ x: 1234, y: 16, width }) : item({ x: 1234, y: 16, width })) }
  const { page } = fakePage(measured)
  let n = 0
  const look = createLook({ page, dir, nextBase: name => `${String(++n).padStart(2, '0')}-${name.replace(/[^a-z0-9-]+/gi, '-')}`, references })
  const step = { said: 'look button Display options', role: 'button', name: 'Display options' }
  const first = await look.record(step, 12)
  assert.doesNotMatch(first.picked, /^compare /m)
  width = 24
  const second = await look.record(step, 12)
  assert.match(second.picked, /^compare button "Display options": A 01-look-button-Display-options\.look, B 02-look-button-Display-options\.look$/m)
  assert.match(second.picked, /^box\n {2}A 28×28 at 1234,16 \(\.btn\)\n {2}B 24×28 at 1234,16 \(\.btn\)$/m)
})

test('an off-screen control gets no picture, because look never scrolls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-test-'))
  const { page, calls } = fakePage({ ...MEASURED, 12: options => ({ ...(options.whole ? whole({ x: 1234, y: 1200 }) : item({ x: 1234, y: 1200 })), offscreen: 'below' }) })
  const out = await createLook({ page, dir, nextBase: name => `01-${name}`, references }).record({ said: 'look button Display options' }, 12)
  assert.ok(!calls.some(c => c.method === 'Page.captureScreenshot'))
  assert.match(out.picked, /^covered {3}off screen \(below\); look never scrolls$/m)
  assert.doesNotMatch(out.picked, /^picture/m)
})

test('the crop is padded and kept inside the window', () => {
  const viewport = { width: 1440, height: 900 }
  assert.deepEqual(pictureClip({ x: 2, y: 890, width: 20, height: 20 }, viewport), { x: 0, y: 882, width: 30, height: 18 })
  assert.equal(pictureClip({ x: 1500, y: 10, width: 20, height: 20 }, viewport), null)
})

test('the parity references load every selector once, with the reference colours of both themes', async () => {
  const refs = await loadReferences()
  assert.ok(refs.selectors.includes('.panel-title'))
  assert.equal(new Set(refs.selectors).size, refs.selectors.length)
  assert.equal(refs.colours.light['--muted'], '#5C5C5E')
  assert.ok(refs.roles.some(r => r.selector === '.row' && r.check === 'height' && r.expected === 44))
})

test('evidence --check reads the look files like every other evidence file, and refuses a name that holds an address', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-test-'))
  const { page } = fakePage(MEASURED)
  await createLook({ page, dir, nextBase: name => `01-${name}`, references }).record({ said: 'look button Display options' }, 12)
  const lookProblems = () => checkEvidence(dir).problems.filter(p => p.file.includes('.look.'))
  assert.deepEqual(lookProblems(), [])
  const leaky = [...TREE]
  leaky[5] = { ...leaky[5], name: { value: 'Mail someone@legan-customer.com' } }
  TREE.splice(0, TREE.length, ...leaky)
  try {
    await createLook({ page, dir, nextBase: name => `02-${name}`, references }).record({ said: 'look button Display options' }, 12)
  } finally {
    TREE[5] = { ...TREE[5], name: { value: 'Group' } }
  }
  assert.ok(lookProblems().some(p => /an email address/.test(p.what) && p.file.endsWith('.look.json')))
  assert.ok(lookProblems().some(p => /an email address/.test(p.what) && p.file.endsWith('.look.txt')))
})
