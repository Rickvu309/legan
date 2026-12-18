import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { declarationProblems, readEasings, readTodo, settleTodo, TODO_FILE, todoKey } from './motion-rules.mjs'

const APP = fileURLToPath(new URL('..', import.meta.url))
const easings = readEasings(readFileSync(join(APP, 'src', 'design-system', 'tokens', 'tokens.css'), 'utf8'))
const rulesOf = input => declarationProblems({ easings, ...input }).map(p => p.rule)

const GONE = 'css/motion-token-only | src/pages/gone.css | .gone { transition: opacity .2s }'
const harness = (root, ...flags) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [join(APP, 'scripts', 'check-harness.mjs'), '--root', root, ...flags], { encoding: 'utf8' }) }
  } catch (error) {
    return { code: error.status, out: error.stdout }
  }
}

const CEILING = {
  'css/enter-needs-exit': 3,
  'css/entrance-on-arrival': 5,
  'css/highlight-in-zero': 61,
  'css/motion-explicit-easing': 55,
  'css/motion-token-only': 75,
  'css/no-duplicate-keyframes': 2,
  'css/no-layout-transition': 6,
  'css/no-unused-keyframes': 4,
  'css/shimmer-owner': 3,
  'js/keys-use-mod': 1,
  'js/motion-token-only': 14,
  'js/thread-scroll-owner': 1,
}

test('a declaration on tokens passes, and a raw time, a hand curve, a missing easing, all, layout or a slow highlight each fail', () => {
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'opacity var(--duration-base) var(--ease-out), transform var(--duration-shift) var(--ease-out)' }), [])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'opacity .16s var(--ease-out)' }), ['css/motion-token-only'])
  assert.deepEqual(rulesOf({ prop: 'animation', value: 'pop var(--duration-base) cubic-bezier(.2, 0, 0, 1)' }), ['css/motion-token-only'])
  assert.deepEqual(rulesOf({ prop: 'animation', value: 'spin 1s linear infinite' }), [])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'opacity 0s var(--ease-out)' }), [])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'opacity var(--duration-base)' }), ['css/motion-explicit-easing'])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'opacity var(--duration-base) ease' }), ['css/motion-explicit-easing'])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'all var(--duration-base) var(--ease-out)' }), ['css/no-transition-all'])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'var(--duration-base) var(--ease-out)' }), ['css/no-transition-all'])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'height var(--duration-base) var(--ease-out)' }), ['css/no-layout-transition'])
  assert.deepEqual(rulesOf({ prop: 'height', value: '0', inKeyframes: true }), ['css/no-layout-transition'])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'background var(--duration-base) var(--ease-quad-out)' }), ['css/highlight-in-zero'])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'background var(--duration-base) var(--ease-quad-out)', hovered: false }), [])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'background var(--speed-highlight-out) var(--ease-quad-out)' }), [])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'transform var(--duration-base) var(--ease-out)', inReduce: true }), ['css/reduced-motion-opacity-only'])
  assert.deepEqual(rulesOf({ prop: 'transition', value: 'opacity var(--duration-base) var(--ease-out)', inReduce: true }), [])
  assert.deepEqual(rulesOf({ prop: 'animation', value: 'pop var(--duration-base) var(--ease-out)', inReduce: true, keyframeProps: new Map([['pop', new Set(['opacity', 'transform'])]]) }), ['css/reduced-motion-opacity-only'])
  assert.deepEqual(rulesOf({ prop: 'animation', value: 'text-fade linear infinite both', body: 'animation-timeline: scroll(self inline)', inReduce: true, keyframeProps: new Map([['text-fade', new Set(['mask-image'])]]) }), [])
  assert.deepEqual(rulesOf({ prop: 'transition-duration', value: '.12s' }), ['css/motion-token-only'])
  assert.deepEqual(rulesOf({ prop: 'transition-timing-function', value: 'ease' }), ['css/motion-explicit-easing'])
})

test('the list lets through each hit it holds once, and names a listed hit that is gone', () => {
  const hit = { rule: 'css/motion-token-only', file: 'src/a.css', subject: '.a { transition: opacity .2s }' }
  const key = todoKey(hit)
  assert.deepEqual(settleTodo([hit, hit], [key, key]), { fresh: [], stale: [] })
  assert.deepEqual(settleTodo([hit, hit], [key]), { fresh: [hit], stale: [] })
  assert.deepEqual(settleTodo([hit], [key, key]), { fresh: [], stale: [key] })
})

test('the list is sorted, one entry per line, and can only shrink', () => {
  const lines = readTodo(APP)
  assert.ok(lines.length > 0)
  assert.deepEqual(lines, [...lines].sort(), `${TODO_FILE} is sorted`)
  const counts = {}
  for (const line of lines) {
    const [rule, file, subject] = line.split(' | ')
    assert.ok(rule in CEILING && file?.startsWith('src/') && subject, `${line} reads as <rule> | <file> | <what>`)
    counts[rule] = (counts[rule] ?? 0) + 1
  }
  for (const [rule, ceiling] of Object.entries(CEILING)) assert.ok((counts[rule] ?? 0) <= ceiling, `${rule} has ${counts[rule]} listed hits, more than the ${ceiling} it started with; fix the new hit instead of listing it`)
})

test('every motion rule fails on a planted line that is not listed, and passes its good twin', () => {
  const root = mkdtempSync(join(tmpdir(), 'legan-motion-'))
  try {
    cpSync(join(APP, 'src'), join(root, 'src'), { recursive: true })
    mkdirSync(join(root, 'scripts'))
    cpSync(join(APP, TODO_FILE), join(root, TODO_FILE))
    appendFileSync(join(root, TODO_FILE), `${GONE}\n`)
    writeFileSync(join(root, 'src', 'pages', 'planted-motion.css'), [
      '.pm-a { transition: opacity .2s var(--ease-out) }',
      '.pm-b { transition: opacity var(--duration-base) }',
      '.pm-c { transition: background var(--duration-base) var(--ease-quad-out) }',
      '.pm-c:hover { background: var(--hover-row) }',
      '.pm-d { transition: height var(--duration-base) var(--ease-out) }',
      '.pm-e { transition: all var(--duration-base) var(--ease-out) }',
      '@keyframes pm-never { from { opacity: .5 } }',
      '@keyframes pm-twin { from { opacity: 0 } }',
      '.pm-f.arrived { animation: pm-twin var(--duration-base) var(--ease-out) }',
      '@media (prefers-reduced-motion: reduce) { .pm-g { transition: transform var(--duration-base) var(--ease-out) } }',
      '.pm-h { animation: rise var(--duration-base) var(--ease-out) }',
      '.pm-i { background-clip: text; animation: shimmer 1.6s linear infinite }',
      '.pm-ok { transition: opacity var(--duration-base) var(--ease-out), transform var(--duration-shift, 220ms) var(--ease-out) }',
      '.pm-ok2 { transition: background var(--speed-highlight-out) var(--ease-quad-out) }',
      '.pm-ok2:hover { background: var(--hover-row); transition-duration: var(--speed-highlight-in) }',
      '.pm-ok3.arrived { animation: rise var(--duration-base) var(--ease-out) }',
    ].join('\n'))
    mkdirSync(join(root, 'src', 'pages', 'planted-bar'))
    writeFileSync(join(root, 'src', 'pages', 'planted-bar', 'Bar.css'), '.selbar { animation: rise var(--duration-base) var(--ease-out) }\n')
    writeFileSync(join(root, 'src', 'pages', 'planted-bar', 'Bar.jsx'), 'export const Bar = () => <div className="selbar" />\n')
    mkdirSync(join(root, 'src', 'pages', 'planted-card'))
    writeFileSync(join(root, 'src', 'pages', 'planted-card', 'Card.css'), '.hcard { animation: pop var(--duration-base) var(--ease-out) }\n')
    writeFileSync(join(root, 'src', 'pages', 'planted-card', 'Card.jsx'), "import { useExit } from '../../design-system'\nexport const Card = ({ parts }) => { useExit(parts); return <div className=\"hcard\" /> }\n")
    writeFileSync(join(root, 'src', 'pages', 'assist', 'PlantedMotion.jsx'), [
      "import { Kbd } from '../../design-system'",
      'export const A = ({ el }) => el.animate([], { duration: 200 })',
      "export const B = ({ parts }) => { exitGhost(parts, null, 140); return null }",
      "export const C = () => <span style={{ transitionTimingFunction: 'cubic-bezier(.2, 0, 0, 1)' }} />",
      'export const D = () => <Kbd keys="Ctrl K" />',
      'export const E = ({ t }) => <p role="status" key={t}>{t}</p>',
      'export const F = ({ t }) => <p role="status">{t}</p>',
      'export const G = ({ el, d }) => el.animate([], { duration: d })',
      'export const H = () => <Kbd keys="Mod K" />',
    ].join('\n'))
    const chat = join(root, 'src', 'pages', 'assist', 'chat.jsx')
    const chatLines = readFileSync(chat, 'utf8').split('\n').length
    appendFileSync(chat, 'export const plantedScroll = el => { el.scrollTop = 0 }\n')
    let out = ''
    try { out = execFileSync(process.execPath, [join(APP, 'scripts', 'check-harness.mjs'), '--root', root, '--json'], { encoding: 'utf8' }) } catch (e) { out = e.stdout }
    const findings = JSON.parse(out).findings
    const found = findings.map(f => `${f.file}:${f.line} ${f.rule}`)
    const css = 'src/pages/planted-motion.css'
    const jsx = 'src/pages/assist/PlantedMotion.jsx'
    const expected = [
      `${css}:1 css/motion-token-only`,
      `${css}:2 css/motion-explicit-easing`,
      `${css}:3 css/highlight-in-zero`,
      `${css}:4 css/highlight-in-zero`,
      `${css}:5 css/no-layout-transition`,
      `${css}:6 css/no-transition-all`,
      `${css}:7 css/no-unused-keyframes`,
      `${css}:8 css/no-duplicate-keyframes`,
      `${css}:10 css/reduced-motion-opacity-only`,
      `${css}:11 css/entrance-on-arrival`,
      `${css}:12 css/shimmer-owner`,
      'src/pages/planted-bar/Bar.css:1 css/enter-needs-exit',
      `${jsx}:2 js/motion-token-only`,
      `${jsx}:3 js/motion-token-only`,
      `${jsx}:4 js/motion-token-only`,
      `${jsx}:5 js/keys-use-mod`,
      `${jsx}:6 js/status-stable-key`,
      `src/pages/assist/chat.jsx:${chatLines} js/thread-scroll-owner`,
    ]
    for (const want of expected) assert.ok(found.includes(want), `${want} not reported; got ${found.filter(f => f.includes('planted') || f.includes('Planted') || f.includes('chat.jsx')).join(', ')}`)
    const planted = found.filter(f => /planted-motion\.css|PlantedMotion\.jsx|planted-bar|planted-card/.test(f) || f.startsWith('src/pages/assist/chat.jsx'))
    assert.deepEqual(planted.filter(f => !expected.includes(f)), [], 'the good twins pass')
    assert.equal(findings.filter(f => f.file === TODO_FILE).length, 0, 'a stale entry is never a finding')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a fixed hit still listed passes with a notice, and --prune removes it from the list', () => {
  const root = mkdtempSync(join(tmpdir(), 'legan-motion-stale-'))
  try {
    cpSync(join(APP, 'src'), join(root, 'src'), { recursive: true })
    mkdirSync(join(root, 'scripts'))
    const listed = readFileSync(join(APP, TODO_FILE), 'utf8')
    writeFileSync(join(root, TODO_FILE), [...listed.split('\n').filter(Boolean), GONE].sort().join('\n') + '\n')
    const notice = harness(root)
    assert.equal(notice.code, 0, notice.out)
    assert.match(notice.out, /scripts\/motion-todo\.txt {2}stale {4}css\/motion-token-only \| src\/pages\/gone\.css/)
    assert.match(notice.out, /1 motion hit\(s\) in scripts\/motion-todo\.txt are fixed but still listed\. This does not fail\. Remove them with: npm --prefix app run check:harness -- --prune/)
    const json = JSON.parse(harness(root, '--json').out)
    assert.deepEqual(json.motionStale, [GONE])
    const pruned = harness(root, '--prune')
    assert.equal(pruned.code, 0, pruned.out)
    assert.match(pruned.out, /1 fixed motion hit\(s\) removed from scripts\/motion-todo\.txt/)
    assert.equal(readFileSync(join(root, TODO_FILE), 'utf8'), listed)
    assert.doesNotMatch(harness(root).out, /stale/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('renaming a label or a selector next to a listed hit neither frees its entry nor flags it again', () => {
  const root = mkdtempSync(join(tmpdir(), 'legan-motion-rename-'))
  try {
    cpSync(join(APP, 'src'), join(root, 'src'), { recursive: true })
    mkdirSync(join(root, 'scripts'))
    cpSync(join(APP, TODO_FILE), join(root, TODO_FILE))
    const sidebar = join(root, 'src', 'pages', 'assist', 'work', 'WorkSidebar.jsx')
    const before = readFileSync(sidebar, 'utf8')
    assert.match(before, /label="Find chat" keys="Ctrl F"/)
    writeFileSync(sidebar, before.replace('label="Find chat" keys="Ctrl F"', 'label="Search chats" keys="Ctrl F"'))
    const chip = join(root, 'src', 'design-system', 'components', 'data-display', 'MentionChip', 'MentionChip.css')
    writeFileSync(chip, readFileSync(chip, 'utf8').replaceAll('.mchip', '.mention-chip'))
    const run = harness(root, '--json')
    const json = JSON.parse(run.out)
    assert.deepEqual(json.findings.filter(f => f.rule.startsWith('js/') || /motion|highlight|easing/.test(f.rule)), [])
    assert.deepEqual(json.motionStale, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
