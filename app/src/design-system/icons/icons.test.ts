import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { icons } from './icons.ts'
import { signinIcons } from './signin-icons.ts'

test('the light entry and the full entry draw the same icon under the same name', () => {
  const full: Record<string, string> = icons
  assert.deepEqual(Object.keys(signinIcons).sort(), ['arrowRight', 'checkCircle', 'chevronRight', 'project'])
  for (const [name, svg] of Object.entries(signinIcons)) assert.equal(full[name], svg, name)
})

type Matrix = [number, number, number, number, number, number]
const STILL: Matrix = [1, 0, 0, 1, 0, 0]
const DRAWN: Record<string, Matrix[]> = {
  'people teamOps issues home initiatives automations teamClient': [[1, 0, 0, 1, -0.9, -0.9]],
  'teams sparkle issue shield detailsTop members railHome railInbox railWorkbench railReviews railSearch star calendar agentPanel': [[0.875, 0, 0, 0.875, 0, 0]],
  'selectCaret search16 more compose filter display insights details agent docLink attach send priorityUrgent vessel': [[1, 0, 0, 1, 0, 0]],
  'pencil': [[1, 0, 0, 1, -2, -2.1]],
  'bot': [[1, 0, 0, 1, -2.3, -2.3]],
  'file': [[1, 0, 0, 1, -4, -1.5]],
  'person': [[0.875, 0, 0, 0.875, -0.9375, 0]],
  'docRow': [[0.875, 0, 0, 0.875, -1, 0]],
  'connection': [[1, 0, 0, 1, -2, -2]],
  'checkSel': [[0.875, 0, 0, 0.875, 0, -2]],
  'finance': [[1, 0, 0, 1, -0.9, -2.6]],
  'railSettings': [[12.5, 0, 0, 12.5, 1.75, 1.75], [8.838835, -8.838835, 3.676955, 3.676955, 1.74, 10.58], [1, 0, 0, 1, 0, 0]],
  'documents': [[1, 0, 0, 1, -1.8, -0.9]],
  'caretDown': [[0, 1, -1, 0, 10.71, -6]],
  'projects': [[1, 0, 0, 1, -1.3, -0.9]],
  'views': [[1, 0, 0, 1, -0.9, -1.7]],
  'caretRight': [[1, 0, 0, 1, -5.95, -5.3]],
  'teamMarketing': [[1, 0, 0, 1, -1.8, -1.8]],
  'plus': [[1, 0, 0, 1, -0.05, 0]],
  'draftDoc': [[1, 0, 0, 1, -0.03, 0]],
  'mail': [[1, 0, 0, 1, -2, -3]],
  'plusSmall': [[1, 0, 0, 1, -3.3, -3.3]],
  'priorityNone': [[3, 0, 0, 1.5, 1.5, 7.25], [3, 0, 0, 1.5, 6.5, 7.25], [3, 0, 0, 1.5, 11.5, 7.25]],
  'priorityHigh priorityMedium priorityLow': [[3, 0, 0, 6, 1.5, 8], [3, 0, 0, 9, 6.5, 5], [3, 0, 0, 12, 11.5, 2]],
  'back': [[1, 0, 0, 1, -5.2, -3.2]],
  'alertCircle': [[13, 0, 0, 13, 1.5, 1.5], [1, 0, 0, 1, 0, 0], [1.8, 0, 0, 1.8, 7.1, 10.2]],
  'template': [[1, 0, 0, 1, -1, -1]],
  'project': [[0.875, 0, 0, 0.875, -0.5, 0]],
}
const src = fileURLToPath(new URL('../..', import.meta.url))
const ONE_PAGE = {
  selectCaret: { kept: 'pages/org/icons.ts', drawn: ['pages/org/index.tsx'] },
  addReaction: { kept: 'pages/issue/icons.ts', drawn: ['pages/issue/IssuePage.tsx'] },
  vessel: { kept: 'pages/workspace/draftIcons.ts', drawn: ['pages/workspace/Updates.tsx', 'pages/workspace/documents/Editor.tsx', 'pages/workspace/documents/Doc.tsx'] },
}

const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
]

function matrixOf(transform: string): Matrix {
  let result = STILL
  for (const [, kind, list = ''] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a = NaN, b, c = NaN, d = NaN, e = NaN, f = NaN] = list.split(/[\s,]+/).filter(Boolean).map(Number)
    if (kind === 'matrix') result = times(result, [a, b ?? NaN, c, d, e, f])
    else if (kind === 'scale') result = times(result, [a, 0, 0, b ?? a, 0, 0])
    else if (kind === 'translate') result = times(result, [1, 0, 0, 1, a, b ?? 0])
    else assert.fail('unknown transform ' + kind)
  }
  return result
}

function drawnParts(svg: string) {
  const open: { at: Matrix, depth: number }[] = [{ at: STILL, depth: 0 }]
  const parts: { at: Matrix, depth: number }[] = []
  for (const [, close, tag, attributes = '', alone] of svg.matchAll(/<(\/)?(\w+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/)?>/g)) {
    if (close) { open.pop(); continue }
    const parent = open.at(-1)!
    const transform = attributes.match(/\stransform="([^"]*)"/)?.[1]
    const here = transform === undefined ? parent : { at: times(parent.at, matrixOf(transform)), depth: parent.depth + 1 }
    if (tag !== 'svg' && tag !== 'g') parts.push(here)
    if (!alone) open.push(here)
  }
  assert.equal(open.length, 1, 'every tag is closed')
  assert.ok(parts.length > 0, 'something is drawn')
  return parts
}

const near = (a: Matrix, b: Matrix) => a.every((value, i) => Math.abs(value - b[i]!) < 1e-5)
const inPage = (file: string, name: string) => {
  const path = join(src, file)
  const found = existsSync(path) ? readFileSync(path, 'utf8').match(new RegExp(`^\\s*"?${name}"?: (["'])(<svg.*)\\1,?$`, 'm')) : null
  return found?.[2]?.replaceAll('\\"', '"')
}
const everywhere = (): Record<string, string> => ({
  ...icons,
  ...Object.fromEntries(Object.entries(ONE_PAGE).flatMap(([name, { kept }]) => { const svg = inPage(kept, name); return svg ? [[name, svg]] : [] })),
})

function loads(start: string) {
  const seen = new Set([resolve(src, start)])
  for (const file of seen) {
    for (const [, target = ''] of readFileSync(file, 'utf8').matchAll(/^\s*(?:import|export)\s(?!type\b)(?:[^'"]*?from\s*)?['"](\.[^'"]+)['"]/gm)) {
      const path = resolve(dirname(file), target)
      if (/\.tsx?$/.test(path)) seen.add(path)
    }
  }
  return [...seen].map(file => relative(src, file))
}

test('every part of an icon is drawn at the place and in the size it had', () => {
  const all = everywhere()
  const expected = new Map(Object.entries(DRAWN).flatMap(([names, matrices]) => names.split(' ').map(name => [name, matrices] as const)))
  assert.equal(expected.size, 62)
  for (const name of expected.keys()) assert.ok(all[name], name + ' is still drawn')
  for (const [name, svg] of Object.entries(all)) {
    const matrices = expected.get(name) ?? [STILL]
    const steps = drawnParts(svg).map(({ at }) => at).filter((at, i, all) => i === 0 || !near(at, all[i - 1]!))
    assert.ok(steps.length === matrices.length && steps.every((at, i) => near(matrices[i]!, at)), `${name} is drawn at ${steps.join(' then ')} instead of ${matrices.join(' then ')}`)
  }
})

test('an icon uses at most one transform for each part', () => {
  const nested = Object.entries(everywhere()).filter(([, svg]) => drawnParts(svg).some(({ depth }) => depth > 1)).map(([name]) => name)
  assert.deepEqual(nested, [])
})

test('an icon only one page uses loads with every file that draws it, and not before the first page', () => {
  for (const [name, { kept, drawn }] of Object.entries(ONE_PAGE)) {
    assert.ok(!(name in icons), name + ' is not among the shared icons')
    assert.ok(inPage(kept, name), `${kept} has ${name}`)
    for (const file of drawn) assert.ok(loads(file).includes(kept), `${file} loads ${kept}`)
  }
})
