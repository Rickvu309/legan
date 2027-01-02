import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { faults } from './pr-body.mjs'
import { blockOf, lineOf, replaceSection, shownPair } from './proof/body.mjs'
import { AREAS, busyBoxes, compare, decode, describeDifference, encode, groupAreas } from './proof/png.mjs'
import { areaBox, calloutsOf, capture, cardOf, controlsOf, indexForNewStories, markAll, markable, markedName, playStill, reusableStorybook, serve, shootDrives, startAtWords, storyIds } from './proof/shoot.mjs'
import { restoreStorybook } from './proof/restore.mjs'
import { SHEET, arrow, cropOf, place, shapeOf, sheetHtml, sheetPlan } from './proof/sheet.mjs'
import { MAX_MARKS, checkTarget, checkTargets, labelOf, pageOf, parseMark, parseTarget, slugOf, targetsOf } from './proof/targets.mjs'
import { TASKS, checkTask, planOf } from './remote/tasks.mjs'

const REPO = 'rickvu309/legan'
const url = name => `https://github.com/${REPO}/releases/download/proof/${name.replace(/\.png$/, '')}-${createHash('sha256').update(name).digest('hex').slice(0, 10)}.png`
const image = (width, height, paint = () => [255, 255, 255, 255]) => {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4)
  return encode({ width, height, data })
}

const mainPush = base => ({
  id: 42, head_sha: base, head_branch: 'main', event: 'push', path: '.github/workflows/ci.yml',
  repository: { id: 7, full_name: REPO.toUpperCase() }, head_repository: { id: 7 },
})

test('proof accepts the main push artifact only for the exact merge base and a usable build', t => {
  const base = 'a'.repeat(40)
  const scratch = mkdtempSync(join(tmpdir(), 'legan-restore-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const args = { targets: [{ story: 'pages--current' }], repository: REPO, scratch }
  const ci = mainPush(base)
  const calls = []
  const runCommand = (cmd, argv) => {
    calls.push([cmd, ...argv])
    if (cmd === 'git') return base
    if (argv[0] === 'api') return JSON.stringify({ workflow_runs: [ci] })
  }
  const dir = restoreStorybook({ ...args, runCommand })
  assert.equal(dir, join(scratch, base))
  assert.deepEqual(calls, [
    ['git', 'merge-base', 'origin/main', 'HEAD'],
    ['gh', 'api', `repos/${REPO}/actions/workflows/ci.yml/runs?event=push&branch=main&head_sha=${base}&per_page=1`],
    ['gh', 'run', 'download', '42', '--repo', REPO, '--name', 'storybook', '--dir', dir],
  ])
  assert.equal(reusableStorybook(undefined, base), false)
  mkdirSync(dir)
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ v: 5, entries: { x: { id: 'x' } } }))
  assert.equal(reusableStorybook(dir, base), false)
  const frame = join(dir, 'iframe.html')
  writeFileSync(frame, '')
  assert.equal(reusableStorybook(dir, base), false)
  const html = '<html><script type="module" crossorigin src="./assets/iframe-123.js"></script><div id="storybook-root"></div></html>'
  writeFileSync(frame, html)
  assert.equal(reusableStorybook(dir, base), false)
  mkdirSync(join(dir, 'assets'))
  const bundle = join(dir, 'assets/iframe-123.js')
  writeFileSync(bundle, '')
  assert.equal(reusableStorybook(dir, base), false)
  writeFileSync(bundle, 'start()')
  writeFileSync(frame, html.slice(0, -7))
  assert.equal(reusableStorybook(dir, base), false)
  writeFileSync(frame, html)
  assert.equal(reusableStorybook(dir, base), true)
  assert.equal(reusableStorybook(dir, 'b'.repeat(40)), false)
  writeFileSync(join(dir, 'index.json'), '{')
  assert.equal(reusableStorybook(dir, base), false)
})

test('proof falls back for routes, drives, mismatched runs and missing artifacts', () => {
  const base = 'a'.repeat(40)
  const story = { story: 'pages--current' }
  const ci = mainPush(base)
  let calls = 0, downloads = 0
  const restore = (targets, candidate) => restoreStorybook({
    targets, repository: REPO, scratch: tmpdir(),
    runCommand(cmd, args) {
      calls++
      if (cmd === 'git') return base
      if (args[0] === 'api') return JSON.stringify({ workflow_runs: [candidate] })
      downloads++
      throw new Error('expired')
    },
  })
  assert.equal(restore([{ steps: ['shot home'] }], ci), undefined)
  assert.equal(restore([story, { route: '/inbox' }], ci), undefined)
  assert.equal(calls, 0)
  for (const change of [
    { head_sha: 'b'.repeat(40) }, { head_branch: 'other' }, { event: 'pull_request' }, { id: null },
    { path: '.github/workflows/other.yml' }, { repository: { id: 7, full_name: 'other/repo' } },
    { repository: null }, { head_repository: null }, { head_repository: { id: 8 } },
    { repository: { full_name: REPO }, head_repository: {} },
  ]) {
    assert.equal(restore([story], { ...ci, ...change }), undefined)
  }
  assert.equal(restore([story], null), undefined)
  assert.equal(downloads, 0)
  assert.equal(restore([story], ci), undefined)
  assert.equal(downloads, 1)
})

test('only an index that rules out every requested story replaces the base build', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-new-stories-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const app = join(dir, 'app')
  const added = { story: 'pages--new' }
  const old = { story: 'pages--old' }
  const index = { v: 5, entries: { [old.story]: { id: old.story } } }
  const check = (targets, data = index, status = 0) => indexForNewStories(app, targets, dir, (cmd, argv, options) => {
    assert.equal(cmd, 'storybook')
    assert.equal(argv[0], 'index')
    assert.equal(options.cwd, app)
    assert.equal(options.env.LEGAN_CHECK_FLOWS, '1')
    writeFileSync(argv[argv.indexOf('--output-file') + 1], JSON.stringify(data))
    return { status }
  })
  assert.deepEqual(check([added, { story: 'pages--another' }]), new Set([old.story]))
  assert.equal(check([added, old]), null)
  assert.equal(check([added], { ...index, v: 4 }), null)
  assert.equal(check([added], { v: 5, entries: {} }), null)
  assert.equal(check([added], index, 1), null)
  assert.equal(check([added], index, null), null)
  assert.equal(indexForNewStories(app, [added, { route: '/inbox' }], dir, assert.fail), null)
})

test('proof skips a story absent on one side but opens it on the side that has it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-proof-index-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const index = join(dir, 'index.json')
  const target = { story: 'pages--new' }
  const page = { cdp: { send: () => { throw new Error('browser called') } } }
  const visit = ids => capture(page, target, { ids })
  writeFileSync(index, JSON.stringify({ v: 5, entries: { 'pages--old': { id: 'pages--old' } } }))
  const before = storyIds(dir)
  writeFileSync(index, JSON.stringify({ v: 5, entries: { 'pages--new': { id: 'pages--new' } } }))
  await assert.rejects(visit(before), /story pages--new: missing from the Storybook index/)
  await assert.rejects(visit(storyIds(dir)), /browser called/)
  await assert.rejects(capture(page, { route: '/inbox' }, { ids: before }), /browser called/)
})

test('proof falls back to the browser if the built index cannot be trusted', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-proof-index-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(storyIds(dir), null)
  for (const data of ['{', 'null', '{"v":5,"entries":{}}', '{"v":5,"entries":[]}', '{"v":5,"entries":{"x":{"id":"y"}}}', '{"v":6,"entries":{"x":{"id":"x"}}}']) {
    writeFileSync(join(dir, 'index.json'), data)
    assert.equal(storyIds(dir), null)
  }
})

test('a PNG decodes to the pixels it was encoded from', () => {
  const png = image(3, 2, (x, y) => [x * 80, y * 100, 7, 255])
  const { width, height, data } = decode(png)
  assert.equal(width, 3)
  assert.equal(height, 2)
  assert.deepEqual([...data.subarray(4 * 4, 4 * 4 + 4)], [80, 100, 7, 255])
})

test('decode reads a real PNG with every row filter', () => {
  const real = readFileSync(join(import.meta.dirname, '../site/src/og.png'))
  const { width, height, data } = decode(real)
  assert.ok(width > 0 && height > 0)
  assert.equal(data.length, width * height * 4)
})

test('compare says identical for the same pixels in different files, and measures a difference', () => {
  const white = image(10, 10)
  assert.equal(compare(white, Buffer.from(white)).identical, true)
  const dot = image(10, 10, (x, y) => x >= 2 && x <= 3 && y === 5 ? [0, 0, 0, 255] : [255, 255, 255, 255])
  const result = compare(white, dot)
  assert.equal(result.identical, false)
  assert.equal(result.changed, 2)
  assert.deepEqual(result.box, { left: 2, top: 5, right: 3, bottom: 5 })
  assert.equal(describeDifference(result), '2.00% of pixels differ (2 of 10x10), 1 area differs: x 2 to 3, y 5 to 5')
  assert.equal(describeDifference(compare(white, image(10, 12))), 'a different size: 10x10 before, 10x12 after')
  assert.equal(describeDifference(compare(white, white)), 'identical, pixel for pixel')
})

test('a target is a story, a route or drive steps ending in a shot, with theme and width checked', () => {
  assert.deepEqual(checkTarget({ story: 'pages--inbox' }).target, { story: 'pages--inbox', theme: 'light', width: 1440 })
  assert.deepEqual(checkTarget(parseTarget('route', '/team/mkt/issues?view=board:dark:1280')).target, { route: '/team/mkt/issues?view=board', theme: 'dark', width: 1280 })
  assert.match(checkTarget({ story: 'Pages/Inbox' }).problem, /not a Storybook story id/)
  assert.match(checkTarget({ route: 'inbox' }).problem, /not an app route/)
  assert.match(checkTarget({ route: '/x', width: 100 }).problem, /width is a whole number/)
  assert.match(checkTarget({ story: 'a--b', theme: 'blue' }).problem, /theme is light or dark/)
  assert.match(checkTarget({ story: 'a--b', route: '/x' }).problem, /exactly one/)
  assert.match(checkTarget({ steps: ['sign-in', 'go /inbox'] }).problem, /ends in a shot step/)
  assert.match(checkTarget({ steps: ['shot x'], theme: 'dark' }).problem, /takes no theme/)
  assert.deepEqual(parseTarget('steps', '["sign-in","go /inbox","shot inbox"]'), { steps: ['sign-in', 'go /inbox', 'shot inbox'] })
  assert.throws(() => parseTarget('steps', 'sign-in'), /JSON list of steps/)
  assert.throws(() => parseTarget('story', 'a--b:blue'), /not :blue/)
  assert.match(checkTargets([]).problems[0], /1 to 12 targets/)
})

test('the proof task takes only checked targets, and needs the server only for drive targets', () => {
  assert.ok(TASKS.includes('proof'))
  const checked = checkTask({ task: 'proof', options: { targets: [{ story: 'pages--inbox' }, { route: '/inbox', theme: 'dark' }] } })
  assert.deepEqual(checked.problems, [])
  assert.deepEqual(planOf(checked), { browser: true, install: [], label: 'proof 2 targets' })
  assert.deepEqual(planOf(checkTask({ task: 'proof', options: { targets: [{ steps: ['sign-in', 'shot x'] }] } })).install, ['site', 'server'])
  assert.match(checkTask({ task: 'proof', options: { targets: [{ story: 'x' }] } }).problems[0], /not a Storybook story id/)
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/remote.yml'), 'utf8')
  assert.match(workflow, /bench, proof\]/)
  assert.doesNotMatch(workflow, /contents: write|pull-requests: write/)
})

const manifest = pairs => ({ base: 'a'.repeat(40), head: 'b'.repeat(40), pairs })
const changed = { label: 'story pages--inbox, light, 1440px', before: 'before-01-pages--inbox.png', after: 'after-01-pages--inbox.png', identical: false, difference: '3.10% of pixels differ (1 of 1x1), 1 area differs: x 0 to 0, y 0 to 0', marked: 'after-01-pages--inbox-marked.png' }
const same = { label: 'route /inbox, dark, 1440px', before: 'before-02-inbox-dark.png', after: 'after-02-inbox-dark.png', identical: true, difference: 'identical, pixel for pixel' }
const urls = new Map([[changed.before, url('pr-9-before-1.png')], [changed.after, url('pr-9-after-2.png')], [changed.marked, url('pr-9-after-2-marked.png')], [same.before, url('pr-9-before-3.png')], [same.after, url('pr-9-after-4.png')]])

const BODY = `**Now:** The inbox shows unread first.
**Proof:** Ran it.

## Before / after

Look at the first row: it is bold now.

| Before | After |
| --- | --- |
| ![Before](${url('old-1.png')}) | ![After](${url('old-2.png')}) |

## What changed

- \`app/src/pages/inbox/Inbox.jsx\` sorts unread first.
| a table | in another section |

## Verification

Ran node ci/run.mjs changed.
`

test('replacing the section keeps the author\'s sentence and every other section, and drops the old table', () => {
  const block = blockOf(manifest([changed]), urls)
  const next = replaceSection(BODY, block)
  assert.ok(next.includes('Look at the first row: it is bold now.'))
  assert.ok(!next.includes(url('old-1.png')))
  assert.ok(next.includes(block))
  assert.equal(next.split('## What changed')[1], BODY.split('## What changed')[1])
  assert.equal(next.split('## Before / after')[0], BODY.split('## Before / after')[0])
  const again = replaceSection(next, blockOf(manifest([same]), new Map()))
  assert.ok(again.includes('Look at the first row: it is bold now.'))
  assert.ok(!again.includes(url('pr-9-before-1.png')))
  assert.equal(again.match(/<!-- proof:ci -->/g).length, 1)
  assert.equal(replaceSection(again, blockOf(manifest([same]), new Map())), again)
})

test('a body with no section gets one after the Proof line', () => {
  const next = replaceSection('**Now:** x.\n**Proof:** y.\n\n## What changed\n\nz\n', blockOf(manifest([same]), new Map()))
  assert.match(next, /\*\*Proof:\*\* y\.\n\n## Before \/ after\n\n<!-- proof:ci -->\nNo visible change:/)
  assert.ok(next.indexOf('## Before / after') < next.indexOf('## What changed'))
})

test('a filled body passes the pr-body check for a change a person sees', () => {
  const paths = ['app/src/pages/inbox/Inbox.jsx']
  const template = '## Before / after\n'
  assert.deepEqual(faults({ body: replaceSection(BODY, blockOf(manifest([changed]), urls)), paths, repository: REPO, template }), [])
  assert.deepEqual(faults({ body: replaceSection(BODY, blockOf(manifest([same]), new Map())), paths, repository: REPO, template }), [])
  const bare = { ...changed, marked: undefined, markedError: 'no browser to draw it in' }
  assert.match(faults({ body: replaceSection(BODY, blockOf(manifest([bare]), urls)), paths, repository: REPO, template }).join('\n'), /shows a before and an after with no annotated picture of what changed/)
})

const paint = boxes => (x, y) => boxes.some(([l, t, r, b]) => x >= l && x <= r && y >= t && y <= b) ? [0, 0, 0, 255] : [255, 255, 255, 255]

test('a pair that differs in separate places gets one area per place, in reading order, and areas that nearly touch merge', () => {
  const white = image(400, 300)
  const result = compare(white, image(400, 300, paint([[300, 200, 340, 220], [10, 10, 40, 20], [80, 10, 90, 20]])))
  assert.deepEqual(result.areas.map(({ left, top, right, bottom }) => [left, top, right, bottom]), [[10, 10, 40, 20], [80, 10, 90, 20], [300, 200, 340, 220]])
  assert.equal(describeDifference(result), `${(result.share * 100).toFixed(2)}% of pixels differ (${result.changed} of 400x300), 3 areas differ: 1. x 10 to 40, y 10 to 20; 2. x 80 to 90, y 10 to 20; 3. x 300 to 340, y 200 to 220`)
  const row = compare(white, image(400, 300, paint([[300, 12, 320, 30], [10, 20, 30, 24]])))
  assert.deepEqual(row.areas.map(a => a.left), [10, 300], 'areas on one row are numbered left to right')
  const close = compare(white, image(400, 300, paint([[10, 10, 40, 20], [50, 10, 70, 20]])))
  assert.equal(close.areas.length, 1, 'a 9 pixel gap is one change, not two')
  assert.deepEqual(close.areas[0], { left: 10, top: 10, right: 70, bottom: 20, changed: close.changed })
})

test('areas are capped at four by merging the two nearest', () => {
  const spots = [[10, 10], [200, 10], [10, 200], [200, 200], [215 + 60, 200 + 40]].map(([x, y]) => [x, y, x + 8, y + 8])
  const result = compare(image(400, 300), image(400, 300, paint(spots)))
  assert.equal(result.areas.length, AREAS.cap)
  assert.ok(result.areas.some(a => a.left === 200 && a.top === 200 && a.right === 283 && a.bottom === 248), JSON.stringify(result.areas))
  const scattered = new Map(Array.from({ length: 80 }, (_, i) => [i * 100, { col: i * 10, row: 0, left: i * 160, top: 0, right: i * 160 + 2, bottom: 2, changed: 1 }]))
  assert.equal(groupAreas(scattered, { columns: 10_000 }).length, 1, 'noise all over the picture is one area')
})

test('every pair of one size that differs is marked, however much of it differs', () => {
  const white = image(100, 100)
  const most = compare(white, image(100, 100, paint([[0, 0, 99, 80]])))
  assert.ok(most.share > 0.8)
  assert.deepEqual(most.areas.map(({ left, top, right, bottom }) => [left, top, right, bottom]), [[0, 0, 99, 80]])
  assert.equal(markable({ before: 'b.png', after: 'a.png', areas: most.areas }), true)
  assert.equal(markable({ before: 'b.png', after: 'a.png' }), false, 'an identical pair has no areas')
  assert.equal(compare(white, image(100, 120)).areas.length, 0, 'nor does a pair of two sizes')
  assert.equal(markable({ before: 'b.png', after: 'a.png', areas: most.areas, markedError: 'mark button Send: the after picture shows no button named "Send"' }), false, 'a control that could not be found leaves the pair unmarked')
  const send = { role: 'button', name: 'Send', boxes: [null, { x: 1, y: 1, width: 4, height: 2 }] }
  assert.equal(markable({ after: 'a.png', controls: [send] }), true, 'an after picture with no before is marked when it names a control')
  assert.equal(markable({ after: 'a.png' }), false)
})

test('a mark names a control or a numbered area, follows the target it marks, and is checked on the runner too', () => {
  assert.deepEqual(parseMark('button Send reply = Sends the reply at once'), { role: 'button', name: 'Send reply', note: 'Sends the reply at once' })
  assert.deepEqual(parseMark(' area 2 = Sources are links now '), { role: 'area', name: '2', note: 'Sources are links now' })
  assert.throws(() => parseMark('button Send'), /reads as <role> <name> = <note>/)
  const option = (name, value) => ({ kind: 'option', name, value })
  const targets = targetsOf([option('route', '/inbox:dark'), option('mark', 'button Send = Sends at once'), option('story', 'pages--inbox'), option('mark', 'area 1 = Bold now'), option('pr', '9')])
  assert.deepEqual(targets, [{ route: '/inbox', theme: 'dark', marks: [{ role: 'button', name: 'Send', note: 'Sends at once' }] }, { story: 'pages--inbox', marks: [{ role: 'area', name: '1', note: 'Bold now' }] }], 'targets keep the order they were named in')
  assert.throws(() => targetsOf([option('mark', 'button Send = x')]), /comes before any target/)
  assert.deepEqual(checkTargets(targets).targets[0], { route: '/inbox', theme: 'dark', width: 1440, marks: [{ role: 'button', name: 'Send', note: 'Sends at once' }] })
  assert.deepEqual(checkTarget({ steps: ['sign-in', 'shot inbox'], marks: [{ role: 'area', name: '1', note: 'Bold now' }] }).target.marks, [{ role: 'area', name: '1', note: 'Bold now' }])
  assert.match(checkTarget({ steps: ['sign-in', 'shot inbox'], marks: [{ role: 'button', name: 'Send', note: 'x' }] }).problem, /a drive takes only area marks/)
  assert.match(checkTarget({ story: 'a--b', marks: [{ role: 'buton', name: 'Send', note: 'x' }] }).problem, /names no ARIA role and no area/)
  assert.match(checkTarget({ story: 'a--b', marks: [{ role: 'area', name: 'one', note: 'x' }] }).problem, /names no area/)
  assert.match(checkTarget({ story: 'a--b', marks: [{ role: 'button', name: 'Send', note: 'x'.repeat(91) }] }).problem, /shorten it to 90/)
  assert.match(checkTarget({ story: 'a--b', marks: Array.from({ length: MAX_MARKS + 1 }, (_, i) => ({ role: 'area', name: String(i + 1), note: 'x' })) }).problem, /1 to 4 marks/)
  assert.match(checkTarget({ story: 'a--b', marks: [{ role: 'area', name: '1', note: 'x' }, { role: 'area', name: '1', note: 'y' }] }).problem, /marked twice/)
  assert.deepEqual(checkTask({ task: 'proof', options: { targets: [{ story: 'pages--inbox', marks: [{ role: 'button', name: 'Send', note: 'Sends at once' }] }] } }).problems, [])
  assert.match(checkTask({ task: 'proof', options: { targets: [{ story: 'pages--inbox', marks: [{ role: 'button', name: 'Send' }] }] } }).problems[0], /has no note/)
})

test('the annotated picture has its own name next to the untouched pair, and each --mark is one numbered callout in page pixels, in the order written', () => {
  assert.equal(markedName('after-01-pages--inbox.png'), 'after-01-pages--inbox-marked.png', 'the name is the after name and -marked, so the pr-body check finds it from the after picture')
  assert.equal(markedName('/x/board branch.png'), 'board branch-marked.png')
  const area = { left: 20, top: 40, right: 119, bottom: 59 }
  assert.deepEqual(areaBox(area, 2), { x: 10, y: 17, width: 50, height: 16 }, 'a thin area is drawn at least 16 px tall, centred on it, in page pixels')
  const send = { role: 'button', name: 'Send', boxes: [null, { x: 300, y: 200, width: 60, height: 24 }] }
  const pair = { before: 'b.png', after: 'a.png', areas: [area], controls: [send], marks: [{ role: 'button', name: 'Send', note: 'Sends at once' }, { role: 'area', name: '1', note: 'Bold now' }] }
  assert.deepEqual(calloutsOf(pair, 2), [
    { note: 'Sends at once', boxes: [null, { x: 300, y: 200, width: 60, height: 24 }] },
    { note: 'Bold now', boxes: [{ x: 10, y: 17, width: 50, height: 16 }, { x: 10, y: 17, width: 50, height: 16 }] },
  ], 'a control has its own box on each side, null where it is missing, and an area is the same spot on both')
  assert.deepEqual(calloutsOf({ after: 'a.png', controls: [send], marks: pair.marks.slice(0, 1) }, 2), [{ note: 'Sends at once', boxes: [{ x: 300, y: 200, width: 60, height: 24 }] }], 'an after picture alone has one side')
  assert.throws(() => calloutsOf({ ...pair, marks: [{ role: 'area', name: '2', note: 'Bold now' }] }, 2), /mark area 2 = Bold now: the pair has 1 changed area, numbered in its line/)
  assert.throws(() => calloutsOf({ ...pair, marks: undefined }, 2), /^Error: no --mark says what changed, and each number on the annotated picture needs your note\. The run numbers one changed area, in picture pixels: 1\. x 20 to 119, y 40 to 59\. Add --mark 'area <n> = <what changed there>'/, 'a size is never a note: a pair that differs needs one written')
  assert.deepEqual(controlsOf({ width: 1440, marks: [{ role: 'area', name: '1', note: 'x' }, { role: 'button', name: 'Send', note: 'y' }] }, { before: [null], after: [{ x: 1, y: 2, width: 3, height: 4 }] }), [{ role: 'button', name: 'Send', boxes: [null, { x: 1, y: 2, width: 3, height: 4 }] }])
  assert.throws(() => controlsOf({ width: 1440, marks: [{ role: 'button', name: '~Send', note: 'y' }] }, { before: [null], after: [null] }), /mark button ~Send: neither picture shows a button named "Send" inside the 1440x900 window/)
  const busy = busyBoxes(decode(image(64, 32, paint([[3, 3, 5, 5], [40, 20, 60, 22]]))))
  assert.deepEqual(busy, [{ x: 0, y: 0, width: 16, height: 16 }, { x: 32, y: 16, width: 32, height: 16 }])
})

test('the crop holds every callout with room around it, at least a readable size, inside the page', () => {
  const viewport = { width: 1440, height: 900 }
  assert.deepEqual(cropOf([{ x: 300, y: 200, width: 60, height: 24 }], viewport), { x: 130, y: 132, width: 400, height: 160 }, 'a small control gets the least size, centred on it')
  assert.deepEqual(cropOf([{ x: 100, y: 100, width: 300, height: 40 }, { x: 900, y: 500, width: 100, height: 40 }], viewport), { x: 36, y: 36, width: 1028, height: 568 }, 'two callouts share one crop with 64 px around them')
  assert.deepEqual(cropOf([{ x: 1400, y: 880, width: 80, height: 40 }], viewport), { x: 1040, y: 740, width: 400, height: 160 }, 'a callout at the edge keeps the crop inside the page')
  assert.deepEqual(cropOf([null, null], viewport), { x: 0, y: 0, width: 1440, height: 900 })
  assert.deepEqual(cropOf([{ x: 0, y: 0, width: 1440, height: 900 }], viewport), { x: 0, y: 0, width: 1440, height: 900 }, 'a change across the page shows the page')
})

test('a small crop sits beside the other side, a wide one sits under it, and both fit the sheet', () => {
  const small = shapeOf(400, 160)
  assert.equal(small.sideBySide, true)
  assert.ok(small.width * 2 + SHEET.margin * 4 <= SHEET.width - SHEET.gap * 2 - SHEET.pad * 2)
  const wide = shapeOf(1440, 900)
  assert.equal(wide.sideBySide, false)
  assert.ok(wide.width + SHEET.margin * 2 <= SHEET.width - SHEET.gap * 2 - SHEET.pad * 2)
  assert.equal(shapeOf(400, 160, 1).sideBySide, false, 'one side alone is never beside anything')
})

test('each callout has one number at the same spot on both sides, an arrow to its target on each, and none where the target is missing', () => {
  const callouts = [{ note: 'Sends at once', boxes: [null, { x: 300, y: 200, width: 60, height: 24 }] }, { note: 'Bold now', boxes: [{ x: 320, y: 260, width: 50, height: 16 }, { x: 320, y: 260, width: 50, height: 16 }] }]
  const sides = [{ label: 'BEFORE (main)', missing: 'not on main', src: 'data:,' }, { label: 'AFTER (this PR)', missing: 'gone in this PR', src: 'data:,' }]
  const plan = sheetPlan({ viewport: { width: 1440, height: 900 }, sides, callouts })
  assert.equal(plan.circles.length, 2)
  assert.notDeepEqual(plan.circles[0], plan.circles[1], 'two numbers never sit on one spot')
  assert.equal(plan.arrows[0][0], null, 'the before side has no arrow for a control it lacks')
  assert.ok(plan.arrows[1][0] && plan.arrows[0][1] && plan.arrows[1][1])
  for (const circle of plan.circles) assert.ok(circle.x > -SHEET.margin && circle.y > -SHEET.margin && circle.x < plan.shape.width + SHEET.margin && circle.y < plan.shape.height + SHEET.margin, 'a number stays in the frame around the picture')
  const html = sheetHtml({ title: 'story pages--inbox, light, 1440px', sides, callouts, plan })
  assert.match(html, /BEFORE \(main\)[\s\S]*AFTER \(this PR\)/)
  assert.match(html, /<li><span class="number">1<\/span><span>Sends at once <span class="missing">\(not on main\)<\/span><\/span><\/li><li><span class="number">2<\/span><span>Bold now<\/span><\/li>/, 'the notes are numbered under the pictures, and say which side lacks the thing')
  assert.equal((html.match(/data-callout="1"/g) ?? []).length, 2, 'number 1 is drawn on both sides')
  const one = { note: 'x & y', boxes: [callouts[0].boxes[1]] }
  assert.match(sheetHtml({ title: '<b>', badge: 'No picture on main', sides: sides.slice(1), callouts: [one], plan: sheetPlan({ viewport: { width: 1440, height: 900 }, sides: sides.slice(1), callouts: [one] }) }), /<h2>&lt;b&gt;<span class="badge">No picture on main<\/span><\/h2>[\s\S]*x &amp; y/)
})

test('a control that moved gets one number clear of both its boxes, with an arrow to each', () => {
  const after = { x: 200, y: 100, width: 60, height: 24 }
  const area = { width: 600, height: 300 }
  const [alone] = place([after], area)
  const before = { x: alone.x - 20, y: alone.y - 10, width: 40, height: 20 }
  const [shared] = place([after], area, { avoid: [before] })
  const gap = box => Math.hypot(Math.max(box.x - shared.x, 0, shared.x - box.x - box.width), Math.max(box.y - shared.y, 0, shared.y - box.y - box.height))
  assert.ok(gap(before) >= SHEET.radius && gap(after) >= SHEET.radius, JSON.stringify(shared))
  for (const box of [before, after]) {
    const line = arrow(shared, box)
    assert.ok(Math.hypot(line.to.x - line.from.x, line.to.y - line.from.y) > 4, 'each side keeps a visible arrow')
  }
})

test('the block shows the annotated picture above the table', () => {
  const two = { ...changed, difference: '40.00% of pixels differ (40 of 10x10), 2 areas differ: 1. x 1 to 2, y 1 to 2; 2. x 7 to 8, y 7 to 8' }
  const block = blockOf(manifest([two, same]), urls)
  assert.ok(block.includes(`![Annotated before and after: ${two.label}](${url('pr-9-after-2-marked.png')})\n\n| Before | After |`), 'the annotated picture leads, and the pair follows as it was taken')
  assert.ok(block.includes(`| ![Before: ${two.label}](${url('pr-9-before-1.png')}) | ![After: ${two.label}](${url('pr-9-after-2.png')}) |`))
  assert.ok(block.includes(`- ${two.label}: ${two.difference}. The annotated picture above the table numbers each note on both sides.`))
  assert.ok(blockOf(manifest([{ ...two, marked: undefined, markedError: 'mark button Send: neither picture shows a button named "Send"' }]), urls).includes(`. Not marked: mark button Send: neither picture shows a button named "Send".`), 'a pair left unmarked says why')
  assert.deepEqual(faults({ body: `**Now:** x.\n**Proof:** y.\n\n## Before / after\n\n${block}\n`, paths: ['app/src/pages/assist/Inbox.tsx'], repository: REPO }), [])
})

test('markAll draws one annotated card per pair from both pictures, and names what stops a pair before it opens a browser', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-proof-mark-'))
  for (const name of ['before-01-x.png', 'after-01-x.png', 'before-02-y.png', 'after-02-y.png', 'before-03-z.png', 'after-03-z.png']) writeFileSync(join(dir, name), image(20, 10))
  const area = { left: 0, top: 0, right: 3, bottom: 3 }
  const send = { role: 'button', name: 'Send', boxes: [{ x: 1, y: 1, width: 4, height: 2 }, null] }
  const pairs = [
    { label: 'x', before: 'before-01-x.png', after: 'after-01-x.png', areas: [area], marks: [{ role: 'button', name: 'Send', note: 'Sends at once' }, { role: 'area', name: '1', note: 'Bold now' }], controls: [send] },
    { label: 'y', before: 'before-02-y.png', after: 'after-02-y.png', areas: [area], marks: [{ role: 'area', name: '3', note: 'Bold now' }] },
    { label: 'z', before: 'before-03-z.png', after: 'after-03-z.png', areas: [area] },
  ]
  const drawn = []
  let closed = 0
  await markAll(pairs, dir, { open: async () => ({ close: async () => { closed++ } }), draw: async (page, card, file) => { drawn.push({ card, file }) } })
  assert.equal(closed, 1)
  assert.equal(drawn.length, 1)
  assert.equal(drawn[0].file, join(dir, 'after-01-x-marked.png'))
  assert.deepEqual(drawn[0].card.sides.map(side => side.label), ['BEFORE (main)', 'AFTER (this PR)'])
  assert.ok(drawn[0].card.sides.every(side => side.src.startsWith('data:image/png;base64,')))
  assert.deepEqual(drawn[0].card.callouts.map(callout => callout.note), ['Sends at once', 'Bold now'], 'numbered in the order the marks were written')
  assert.deepEqual(drawn[0].card.callouts[1].boxes[0], { x: -7, y: -7, width: 16, height: 16 }, 'a 20x10 picture is shot at scale 2, so a 4 px area is 2 page px, drawn 16 px wide around it')
  assert.equal(drawn[0].card.plan.arrows[1][0], null, 'the after side has no arrow for the control it lost')
  assert.equal(pairs[0].marked, 'after-01-x-marked.png')
  assert.match(pairs[1].markedError, /mark area 3 = Bold now: the pair has 1 changed area/)
  assert.match(pairs[2].markedError, /no --mark says what changed/)
  const none = [{ label: 'z', before: 'before-03-z.png', after: 'after-03-z.png', areas: [area] }]
  await markAll(none, dir, { open: async () => assert.fail('no card, no browser') })
  assert.match(none[0].markedError, /no --mark says what changed/)
  const lost = [{ label: 'x', before: 'before-01-x.png', after: 'after-01-x.png', areas: [area], marks: [{ role: 'area', name: '1', note: 'Bold now' }] }]
  await markAll(lost, dir, { open: async () => { throw new Error('Chrome is not installed\nmore') } })
  assert.equal(lost[0].markedError, 'no browser to draw it in: Chrome is not installed; more', 'every line of the reason stays, such as how to install Chrome')
  const alone = cardOf({ label: 'x', after: 'after-01-x.png', beforeError: 'story x: it did not render in 30 s', controls: [{ role: 'button', name: 'Send', boxes: [null, { x: 1, y: 1, width: 4, height: 2 }] }], marks: [{ role: 'button', name: 'Send', note: 'New' }] }, dir)
  assert.deepEqual([alone.badge, alone.reason, alone.sides.length], ['No picture on main', 'story x: it did not render in 30 s', 1])
})

test('a story is shot at rest unless the target asks for its played state', () => {
  assert.deepEqual(checkTarget(parseTarget('story', 'components-menu--open')).target, { story: 'components-menu--open', theme: 'light', width: 1440 }, 'today\'s targets stay at rest')
  assert.deepEqual(checkTarget(parseTarget('story', 'components-menu--open:played:dark')).target, { story: 'components-menu--open', theme: 'dark', width: 1440, played: true })
  assert.match(checkTarget({ story: 'a--b', played: 'yes' }).problem, /played is true or left out/)
  assert.match(checkTarget({ route: '/inbox', played: true }).problem, /takes no played/)
  assert.throws(() => parseTarget('route', '/inbox:played'), /not :played/)
  assert.equal(labelOf({ story: 'components-menu--open', theme: 'light', width: 1440, played: true }), 'story components-menu--open, light, 1440px, played')
  assert.equal(slugOf({ story: 'components-menu--open', theme: 'dark', width: 1440, played: true }, 1), '02-components-menu--open-dark-played')
})

test('a proof picture name drops a hyphen at the 60-character cut', () => {
  const stem = 'menu--' + 'a'.repeat(53)
  assert.equal(slugOf({ story: stem + '-open' }, 0), '01-' + stem)
})

test('a play that stops on one side keeps that side\'s picture and says where it stopped in the line and the body', () => {
  const stuck = { ...changed, marked: undefined, label: 'story components-menu--open, light, 1440px, played', beforePlay: 'Unable to find role="menu" | name /Sort\\d/' }
  assert.equal(lineOf(stuck), `${stuck.label}: ${changed.difference}; before: the play stopped at Unable to find role="menu" | name /Sort\\d/`)
  const block = blockOf(manifest([stuck]), urls)
  assert.ok(block.includes(`| ![Before: ${stuck.label}](${url('pr-9-before-1.png')}) The play stopped at Unable to find role="menu" \\| name /Sort\\\\d/ | ![After: ${stuck.label}](${url('pr-9-after-2.png')}) |`), 'the table cell under the before picture names the stop, with its pipe and backslash escaped')
  assert.ok(block.includes('Before: the play stopped at Unable to find role="menu" | name /Sort\\d/; the picture shows the page where it stopped.'))
  const same = { ...stuck, identical: true, difference: 'identical, pixel for pixel' }
  assert.doesNotMatch(blockOf(manifest([same]), urls), /No visible change/, 'a stopped play is never reported as no visible change')
  assert.ok(blockOf(manifest([same]), urls).includes(`| ![Before: ${stuck.label}](${url('pr-9-before-1.png')}) The play stopped at`), 'and its pair still shows where the play stopped')
  assert.equal(shownPair(same), true)
  assert.equal(shownPair({ ...same, beforePlay: undefined }), false)
})

test('a story identical at rest is shot again after its play, and the played pair replaces it only when it differs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-proof-test-'))
  const file = (name, pixels) => { writeFileSync(join(dir, name), pixels); return join(dir, name) }
  const white = image(4, 4)
  const dot = image(4, 4, (x, y) => x === 1 && y === 1 ? [0, 0, 0, 255] : [255, 255, 255, 255])
  const story = at => ({ at, target: { story: `pages--s${at}`, theme: 'light', width: 1440 }, before: file(`before-${at}.png`, white), after: file(`after-${at}.png`, white) })
  const rest = [story(0), story(1), { ...story(2), after: file('after-2.png', dot) }, { at: 3, target: { route: '/inbox', theme: 'light', width: 1440 }, before: file('before-3.png', white), after: file('after-3.png', white) }]
  const asked = []
  const shot = await playStill(rest, async targets => {
    asked.push(...targets)
    return targets.map(({ at, target }) => ({ at, target, before: file(`before-${at}-played.png`, white), after: file(`after-${at}-played.png`, at === 1 ? dot : white) }))
  })
  assert.deepEqual(asked.map(({ at, target }) => [at, target.played]), [[0, true], [1, true]], 'only stories identical at rest are played again; a differing pair and a route are not')
  assert.equal(shot[0].alsoPlayed, true)
  assert.equal(shot[0].before, rest[0].before, 'a story identical both ways keeps its resting pair')
  assert.equal(existsSync(join(dir, 'after-0-played.png')), false, 'and its played pictures are not kept')
  assert.equal(shot[1].restIdentical, true)
  assert.equal(shot[1].target.played, true, 'a story that differs after the play is reported played')
  assert.equal(shot[2], rest[2])
  assert.equal(shot[3], rest[3])
})

test('a page of the guide or the site is a target with a heading, a theme and a width, and nothing else is a page', () => {
  const { target } = checkTarget(parseTarget('page', 'docs:/docs/factory/review#two-ways:dark:390'))
  assert.deepEqual(target, { page: 'docs:/docs/factory/review#two-ways', theme: 'dark', width: 390 })
  assert.deepEqual(pageOf(target), { site: 'docs', path: '/docs/factory/review', heading: 'two-ways' })
  assert.equal(labelOf(target), 'page docs:/docs/factory/review#two-ways, dark, 390px')
  assert.match(slugOf(target, 0), /^01-docs-docs-factory-review-two-ways-dark-390$/)
  assert.deepEqual(checkTarget(parseTarget('page', 'site:/')).target, { page: 'site:/', theme: 'light', width: 1440 })
  for (const page of ['docs', 'app:/inbox', 'docs:docs', 'https://example.com/', 'site:/a?b=1', 'site:/#a"b']) assert.match(checkTarget({ page }).problem, /is not a page of the guide or the site/, page)
  assert.match(checkTarget({ page: 'site:/', story: 'a--b' }).problem, /exactly one/)
  assert.deepEqual(planOf(checkTask({ task: 'proof', options: { targets: [target] } })).install, [])
})

test('a page is shot from its own build with its heading at the top, and a side that lacks it says so', async t => {
  const server = createServer((req, res) => res.writeHead(req.url === '/docs/one' ? 200 : 404).end())
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const seen = []
  const page = { cdp: { send: async () => {} }, quiet: async () => {}, go: async url => seen.push(url), js: async code => (seen.push(code), !code.includes('"gone"')), screenshot: async file => seen.push(file) }
  const where = { sites: { docs: `http://127.0.0.1:${server.address().port}` } }
  await capture(page, { page: 'docs:/docs/one#two', theme: 'light', width: 1440 }, where, 'one.png')
  assert.ok(seen.includes(`${where.sites.docs}/docs/one`) && seen.some(code => code.includes('getElementById("two")')))
  assert.equal(seen.at(-1), 'one.png')
  await assert.rejects(capture(page, { page: 'docs:/docs/one#gone', theme: 'light', width: 1440 }, where, 'two.png'), /nothing with the id gone/)
  await assert.rejects(capture(page, { page: 'docs:/docs/none', theme: 'light', width: 1440 }, where, 'two.png'), /the build holds no such page/)
  assert.ok(!seen.includes('two.png'))
})

test('a page target can name words that stand on the page, with a colon in them, and the theme and width still follow', () => {
  const { target } = checkTarget(parseTarget('page', 'docs:/docs/hub#"One step: sign in":dark:390'))
  assert.deepEqual(target, { page: 'docs:/docs/hub#"One step: sign in"', theme: 'dark', width: 390 })
  assert.deepEqual(pageOf(target), { site: 'docs', path: '/docs/hub', heading: undefined, words: 'One step: sign in' })
  assert.equal(slugOf(target, 0), '01-docs-docs-hub-One-step-sign-in-dark-390')
  assert.deepEqual(parseTarget('page', 'site:/#"a b"'), { page: 'site:/#"a b"' })
  assert.deepEqual(checkTask({ task: 'proof', options: { targets: [target] } }).problems, [])
  for (const page of ['site:/#""', 'site:/#" "', 'site:/#"a', 'site:/#"a]b"', 'site:/#"a|b"', 'site:/#"a\nb"', 'site:/#"a"b']) assert.match(checkTarget({ page }).problem, /is not a page of the guide or the site/, page)
  assert.throws(() => parseTarget('page', 'site:/#"a b":big'), /not :big/)
})

test('a page is shot at the words it names, a side without them says so, and words that stand twice are named in the line and the body', async t => {
  const server = createServer((req, res) => res.end())
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const shots = []
  const page = { cdp: { send: async () => {} }, quiet: async () => {}, go: async () => {}, js: async code => code.includes('startAtWords') ? code.endsWith('("a b")') ? 2 : 0 : true, screenshot: async file => shots.push(file) }
  const where = { sites: { docs: `http://127.0.0.1:${server.address().port}` } }
  const at = words => ({ page: `docs:/one#"${words}"`, theme: 'light', width: 1440 })
  assert.deepEqual(await capture(page, at('a b'), where, 'one.png'), { played: null, spots: 2 })
  await assert.rejects(capture(page, at('gone'), where, 'two.png'), /docs:\/one#"gone": the page shows these words nowhere/)
  assert.deepEqual(shots, ['one.png'])
  const pair = { ...changed, label: labelOf(at('a b')), afterSpots: 2 }
  assert.match(lineOf(pair), /; after: the words stand 2 times on the page, shot at the first/)
  assert.match(blockOf({ base: 'a'.repeat(40), head: 'b'.repeat(40), pairs: [pair] }, new Map()), / After: the words stand 2 times on the page, shot at the first\./)
})

const box = (top, height, { left = 0, width = 700 } = {}) => ({ top, left, width, height, right: left + width, bottom: top + height })
const element = (tagName, { text = '', rect = box(0, 20), display = 'block', position = 'static', visible = true } = {}, children = []) => {
  const el = {
    tagName, children, style: { display, position }, scrolled: 0,
    textContent: text + children.map(child => child.textContent).join(''),
    contains: other => other === el || children.some(child => child.contains(other)),
    closest: name => el.tagName.toLowerCase() === name ? el : el.parentElement?.closest(name) ?? null,
    checkVisibility: () => visible,
    getBoundingClientRect: () => rect,
    scrollIntoView: () => { el.scrolled++ },
  }
  for (const child of children) child.parentElement = el
  return el
}
const every = el => [el, ...el.children.flatMap(every)]
const startOn = (t, parts, words) => {
  const moved = []
  const fakes = { document: { querySelectorAll: () => parts.flatMap(every) }, getComputedStyle: el => el.style, innerHeight: 900, scrollBy: ({ top }) => moved.push(top) }
  for (const [name, value] of Object.entries(fakes)) {
    globalThis[name] = value
    t.after(() => delete globalThis[name])
  }
  return { spots: startAtWords(words), moved }
}

test('the start is the smallest visible block that holds the words, just under a header that stays in place', t => {
  const header = element('HEADER', { text: 'Has just started', rect: box(0, 101, { width: 1440 }), position: 'sticky' })
  const sidebar = element('NAV', { rect: box(101, 799, { width: 264 }), position: 'sticky' }, [element('A', { text: 'has just started', display: 'flex' })])
  const hidden = element('P', { text: 'has just started', visible: false })
  const bold = element('STRONG', { text: 'just', display: 'inline' })
  const said = element('P', { rect: box(200, 60, { left: 300 }) }, [element('SPAN', { text: 'A hub has\n  ', display: 'inline' }), bold, element('SPAN', { text: ' started', display: 'inline' })])
  const again = element('P', { text: 'It has just started.', rect: box(500, 20, { left: 300 }) })
  const main = element('MAIN', { rect: box(-900, 3000, { left: 300 }) }, [hidden, said, again])
  assert.deepEqual(startOn(t, [header, sidebar, main], 'has just started'), { spots: 2, moved: [200 - 101 - 16] })
  assert.deepEqual([main, hidden, said, bold, again].map(el => el.scrolled), [0, 0, 1, 0, 0])
  assert.deepEqual(startOn(t, [header, sidebar, main], 'never said'), { spots: 0, moved: [] })
})

test('words in a table start the picture at their whole row', t => {
  const cell = element('TD', { text: 'Stays on all day', rect: box(420, 20), display: 'table-cell' })
  const row = element('TR', { rect: box(400, 60), display: 'table-row' }, [element('TD', { text: 'Hub', rect: box(400, 60), display: 'table-cell' }), cell])
  assert.deepEqual(startOn(t, [element('TABLE', { display: 'table' }, [row])], 'on all day'), { spots: 1, moved: [400 - 16] })
})

test('words far down in a block that is taller than the window start the picture a few lines above them', t => {
  const nodes = [{ data: 'A long text. ' }, { data: '\n  and the new\n words' }]
  const long = element('P', { text: nodes.map(node => node.data).join(''), rect: box(116, 1600) })
  const ranges = []
  const lineAt = lineTop => {
    let at = -1
    document.createTreeWalker = () => ({ nextNode() { return nodes[++at] ?? null }, get currentNode() { return nodes[at] } })
    document.createRange = () => ({ setStart: (node, i) => ranges.push([node, i]), setEnd() {}, getBoundingClientRect: () => box(lineTop, 24) })
  }
  const scrolls = []
  startOn(t, [], 'nothing')
  document.querySelectorAll = () => [long]
  globalThis.scrollBy = ({ top }) => scrolls.push(top)
  lineAt(1300)
  startAtWords('the new words')
  assert.deepEqual(scrolls.splice(0), [1300 - (900 - 16) / 3 - 16])
  assert.deepEqual(ranges.at(-1), [nodes[1], 7])
  lineAt(300)
  startAtWords('the new words')
  assert.deepEqual(scrolls, [116 - 16], 'words near the top of the block keep the start of the block')
})

test('the picture server answers a malformed path with 400 and still serves the next page', { timeout: 10_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-proof-page-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'one.html'), 'One')
  const server = await serve(dir)
  t.after(() => server.close())
  assert.equal((await fetch(server.origin + '/%', { signal: AbortSignal.timeout(5_000) })).status, 400)
  const page = await fetch(server.origin + '/one')
  assert.equal(page.status, 200)
  assert.equal(await page.text(), 'One')
})

test('the picture of a drive starts the kind of stack that its steps need, on both sides, and stops both', async () => {
  for (const [steps, twoAddresses] of [[['sign-in', 'shot home'], false], [['sign-in', 'move on', 'shot home'], true]]) {
    const did = []
    const [entry] = await shootDrives([{ target: { steps }, at: 1 }], 'abc1234', tmpdir(), {
      stackUp: async options => {
        did.push(options)
        return { run: options.ref ? 'v-base01' : 'v-head01' }
      },
      run: async argv => {
        did.push(argv)
        return 0
      },
      stackDown: async run => did.push(run),
    })
    assert.match(entry.afterError, /did not reach shot home on this commit/)
    const needs = { twoAddresses, invitations: false }
    assert.deepEqual(did, [{ build: true, ...needs }, { ref: 'abc1234', ...needs }, ['v-head01', '--base-run', 'v-base01', '--json', ...steps], 'v-base01', 'v-head01'])
  }
})
