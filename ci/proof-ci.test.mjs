import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { faults } from './pr-body.mjs'
import { END, START, blockOf, lineOf, replaceSection, shownPair } from './proof/body.mjs'
import { AREAS, busyBoxes, compare, decode, describeDifference, encode, groupAreas } from './proof/png.mjs'
import { areaItems, markAll, markable, markedName, playStill } from './proof/shoot.mjs'
import { MAX_MARKS, checkTarget, checkTargets, labelOf, parseMark, parseTarget, slugOf, targetsOf } from './proof/targets.mjs'
import { TASKS, checkTask, planOf } from './remote/tasks.mjs'

const REPO = 'rickvu309/legan'
const url = name => `https://github.com/${REPO}/releases/download/proof/${name.replace(/\.png$/, '')}-${createHash('sha256').update(name).digest('hex').slice(0, 10)}.png`
const image = (width, height, paint = () => [255, 255, 255, 255]) => {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4)
  return encode({ width, height, data })
}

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

test('labels and file names say what was captured', () => {
  assert.equal(labelOf({ story: 'pages--inbox', theme: 'dark', width: 1280 }), 'story pages--inbox, dark, 1280px')
  assert.equal(labelOf({ steps: ['sign-in', 'shot inbox of main'] }), 'drive, inbox')
  assert.equal(slugOf({ route: '/team/mkt/issues?view=board', theme: 'dark', width: 1440 }, 0), '01-team-mkt-issues-view-board-dark')
})

test('the proof task takes only checked targets, and needs the server only for drive targets', () => {
  assert.ok(TASKS.includes('proof'))
  const checked = checkTask({ task: 'proof', options: { targets: [{ story: 'pages--inbox' }, { route: '/inbox', theme: 'dark' }] } })
  assert.deepEqual(checked.problems, [])
  assert.deepEqual(planOf(checked), { browser: true, install: [], label: 'proof 2 targets' })
  assert.deepEqual(planOf(checkTask({ task: 'proof', options: { targets: [{ steps: ['sign-in', 'shot x'] }] } })).install, ['server'])
  assert.match(checkTask({ task: 'proof', options: { targets: [{ story: 'x' }] } }).problems[0], /not a Storybook story id/)
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/remote.yml'), 'utf8')
  assert.match(workflow, /bench, proof\]/)
  assert.doesNotMatch(workflow, /contents: write|pull-requests: write/)
})

const manifest = pairs => ({ base: 'a'.repeat(40), head: 'b'.repeat(40), pairs })
const changed = { label: 'story pages--inbox, light, 1440px', before: 'before-01-pages--inbox.png', after: 'after-01-pages--inbox.png', identical: false, difference: '3.10% of pixels differ (1 of 1x1), 1 area differs: x 0 to 0, y 0 to 0', marked: 'after-01-pages--inbox-marked.png', notes: ['1. Changed, 1x1 picture px (ring on area 1)'] }
const same = { label: 'route /inbox, dark, 1440px', before: 'before-02-inbox-dark.png', after: 'after-02-inbox-dark.png', identical: true, difference: 'identical, pixel for pixel' }
const urls = new Map([[changed.before, url('pr-9-before-1.png')], [changed.after, url('pr-9-after-2.png')], [changed.marked, url('pr-9-after-2-marked.png')], [same.before, url('pr-9-before-3.png')], [same.after, url('pr-9-after-4.png')]])

test('the block is a Before | After table with one measured line per pair', () => {
  const block = blockOf(manifest([changed, same]), urls)
  assert.equal(block.split('\n')[0], START)
  assert.equal(block.split('\n').at(-1), END)
  assert.ok(block.includes(`| ![Before: ${changed.label}](${url('pr-9-before-1.png')}) | ![After: ${changed.label}](${url('pr-9-after-2.png')}) |`))
  assert.ok(block.includes(`- ${same.label}: identical, pixel for pixel.`))
  assert.ok(!block.includes(url('pr-9-after-4.png')), 'an identical pair is only its line, with no pictures')
  assert.ok(block.includes('on `main` at aaaaaaa and this branch at bbbbbbb'))
})

test('when every pair is identical the block is the No visible change line with the measured reason', () => {
  const block = blockOf(manifest([same]), new Map())
  assert.match(block, /^<!-- proof:ci -->\nNo visible change: CI captured route \/inbox, dark, 1440px on `main` at aaaaaaa and this branch at bbbbbbb, at the same viewport and theme, and every pair is identical, pixel for pixel\.\n<!-- \/proof:ci -->$/)
})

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
  assert.match(faults({ body: replaceSection(BODY, blockOf(manifest([bare]), urls)), paths, repository: REPO, template }).join('\n'), /shows a before and an after with no marked picture of where they differ/)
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
  assert.equal(AREAS.small, undefined)
  const white = image(100, 100)
  const most = compare(white, image(100, 100, paint([[0, 0, 99, 80]])))
  assert.ok(most.share > 0.8)
  assert.deepEqual(most.areas.map(({ left, top, right, bottom }) => [left, top, right, bottom]), [[0, 0, 99, 80]])
  assert.equal(markable({ before: 'b.png', after: 'a.png', areas: most.areas }), true)
  assert.equal(markable({ before: 'b.png', after: 'a.png' }), false, 'an identical pair has no areas')
  assert.equal(compare(white, image(100, 120)).areas.length, 0, 'nor does a pair of two sizes')
  assert.equal(markable({ before: 'b.png', after: 'a.png', areas: most.areas, markedError: 'mark button Send: the after picture shows no button named "Send"' }), false, 'a control that could not be found leaves the pair unmarked')
  const send = { kind: 'mark', box: { x: 1, y: 1, width: 4, height: 2 }, target: { role: 'button', name: 'Send' }, note: 'Sends at once' }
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

test('the marked picture has its own name next to the untouched pair, and each area becomes a numbered mark in page pixels', () => {
  assert.equal(markedName('after-01-pages--inbox.png'), 'after-01-pages--inbox-marked.png', 'the marked name is the after name and -marked, so the pr-body check finds it from the after picture')
  assert.equal(markedName('/x/board branch.png'), 'board branch-marked.png')
  assert.equal(areaItems([{ left: 20, top: 40, right: 119, bottom: 59 }], 2, [{ role: 'area', name: '1', note: 'Bold now' }, { role: 'button', name: 'Send', note: 'x' }])[0].note, 'Bold now', 'an area mark gives the area its note in place of its size')
  assert.throws(() => areaItems([{ left: 20, top: 40, right: 119, bottom: 59 }], 2, [{ role: 'area', name: '2', note: 'Bold now' }]), /mark area 2 = Bold now: the pair has 1 changed area, numbered in its line/)
  assert.deepEqual(areaItems([{ left: 20, top: 40, right: 119, bottom: 59 }], 2), [{ kind: 'mark', box: { x: 10, y: 17, width: 50, height: 16 }, target: { role: 'area', name: '1' }, note: 'Changed, 100x20 picture px' }], 'a thin area is drawn at least 16 px tall, centred on it, and its note gives the measured size in picture pixels like the printed line')
  const busy = busyBoxes(decode(image(64, 32, paint([[3, 3, 5, 5], [40, 20, 60, 22]]))))
  assert.deepEqual(busy, [{ x: 0, y: 0, width: 16, height: 16 }, { x: 32, y: 16, width: 32, height: 16 }])
})

test('the block shows the marked picture under the table with its numbered notes', () => {
  const two = { ...changed, difference: '40.00% of pixels differ (40 of 10x10), 2 areas differ: 1. x 1 to 2, y 1 to 2; 2. x 7 to 8, y 7 to 8', notes: ['1. Sources are links now (ring on area 1)', '2. Changed, 2x2 picture px (ring on area 2)', '3. Sends at once (ring on button Send)'] }
  const block = blockOf(manifest([two, same]), urls)
  assert.ok(block.includes(`| ![Before: ${two.label}](${url('pr-9-before-1.png')}) | ![After: ${two.label}](${url('pr-9-after-2.png')}) |`), 'the pair stays as it was taken')
  assert.ok(block.includes(`Marked on the after picture of ${two.label}, numbered as listed under it:\n\n![Marked: ${two.label}](${url('pr-9-after-2-marked.png')})\n\n1. Sources are links now (ring on area 1)\n2. Changed, 2x2 picture px (ring on area 2)\n3. Sends at once (ring on button Send)`))
  assert.ok(block.indexOf('after-2-marked') > block.indexOf(url('pr-9-after-2.png')), 'the marked picture comes after the pair')
  assert.ok(block.includes(`- ${two.label}: ${two.difference}. The marked picture under the table rings and numbers what to look at on the after picture.`))
  assert.ok(blockOf(manifest([{ ...two, marked: undefined, markedError: 'mark button Send: the after picture shows no button named "Send"' }]), urls).includes(`. Not marked: mark button Send: the after picture shows no button named "Send".`), 'a pair left unmarked says why')
  assert.deepEqual(faults({ body: `**Now:** x.\n**Proof:** y.\n\n## Before / after\n\n${block}\n`, paths: ['app/src/pages/assist/Inbox.tsx'], repository: REPO }), [])
})

test('markAll numbers the areas first, then the named controls, and keeps the notes beside the marked picture', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-proof-mark-'))
  writeFileSync(join(dir, 'after-01-x.png'), image(20, 10))
  writeFileSync(join(dir, 'after-02-y.png'), image(20, 10))
  const send = { kind: 'mark', box: { x: 1, y: 1, width: 4, height: 2 }, target: { role: 'button', name: 'Send' }, note: 'Sends at once' }
  const area = { left: 0, top: 0, right: 3, bottom: 3 }
  const pairs = [
    { before: 'before-01-x.png', after: 'after-01-x.png', areas: [area], marks: [{ role: 'area', name: '1', note: 'Bold now' }, { role: 'button', name: 'Send', note: 'Sends at once' }], controls: [send] },
    { before: 'before-02-y.png', after: 'after-02-y.png', areas: [area], marks: [{ role: 'area', name: '3', note: 'Bold now' }] },
  ]
  const drawn = []
  let closed = 0
  await markAll(pairs, dir, { open: async () => ({ close: async () => { closed++ } }), draw: async (page, after, items, file) => { drawn.push({ after, items, file }) } })
  assert.equal(closed, 1)
  assert.deepEqual(drawn.map(d => [d.after, d.file, d.items.map(i => `${i.target.role} ${i.target.name}`)]), [[join(dir, 'after-01-x.png'), join(dir, 'after-01-x-marked.png'), ['area 1', 'button Send']]])
  assert.deepEqual(drawn[0].items[0].box, { x: -7, y: -7, width: 16, height: 16 }, 'a 20x10 picture is shot at scale 2, so a 4 px area is 2 page px, drawn 16 px wide around it')
  assert.equal(pairs[0].marked, 'after-01-x-marked.png')
  assert.deepEqual(pairs[0].notes, ['1. Bold now (ring on area 1)', '2. Sends at once (ring on button Send)'])
  assert.equal(pairs[1].marked, undefined)
  assert.match(pairs[1].markedError, /mark area 3 = Bold now: the pair has 1 changed area/)
  const lost = [{ before: 'before-01-x.png', after: 'after-01-x.png', areas: [area] }]
  await markAll(lost, dir, { open: async () => { throw new Error('Chrome is not installed\nmore') } })
  assert.equal(lost[0].markedError, 'no browser to draw it in: Chrome is not installed; more', 'every line of the reason stays, such as how to install Chrome')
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

test('the line and the body say when a story was compared at rest and after its play', () => {
  const played = { ...changed, marked: undefined, label: 'story pages--inbox, light, 1440px, played', restIdentical: true }
  assert.equal(lineOf(played), `${played.label}: identical at rest; after the play, ${changed.difference}`)
  assert.ok(blockOf(manifest([played]), urls).includes(`- ${played.label}: identical at rest, so CI compared it after the play: ${changed.difference}.`))
  const both = { ...same, label: 'story pages--inbox, light, 1440px', alsoPlayed: true, difference: 'identical at rest and after the play, pixel for pixel' }
  assert.equal(lineOf(both), `${both.label}: identical at rest and after the play, pixel for pixel`)
  assert.match(blockOf(manifest([both]), new Map()), /every pair is identical, pixel for pixel, each story at rest and after its play\./)
})
