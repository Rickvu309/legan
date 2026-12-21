import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { faults } from './pr-body.mjs'
import { END, START, blockOf, lineOf, replaceSection } from './proof/body.mjs'
import { AREAS, busyBoxes, compare, decode, describeDifference, encode, groupAreas } from './proof/png.mjs'
import { areaItems, markedName, playStill } from './proof/shoot.mjs'
import { checkTarget, checkTargets, labelOf, parseTarget, slugOf } from './proof/targets.mjs'
import { TASKS, checkTask, planOf } from './remote/tasks.mjs'

const REPO = 'rickvu309/legan'
const url = name => `https://github.com/${REPO}/releases/download/proof/${name.replace(/\.png$/, '-0123456789.png')}`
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
const changed = { label: 'story pages--inbox, light, 1440px', before: 'before-01-pages--inbox.png', after: 'after-01-pages--inbox.png', identical: false, difference: '3.10% of pixels differ (1 of 1x1), 1 area differs: x 0 to 0, y 0 to 0' }
const same = { label: 'route /inbox, dark, 1440px', before: 'before-02-inbox-dark.png', after: 'after-02-inbox-dark.png', identical: true, difference: 'identical, pixel for pixel' }
const urls = new Map([[changed.before, url('pr-9-before-1.png')], [changed.after, url('pr-9-after-2.png')], [same.before, url('pr-9-before-3.png')], [same.after, url('pr-9-after-4.png')]])

test('the block is a Before | After table with one measured line per pair', () => {
  const block = blockOf(manifest([changed, same]), urls)
  assert.equal(block.split('\n')[0], START)
  assert.equal(block.split('\n').at(-1), END)
  assert.ok(block.includes(`| ![Before: ${changed.label}](${url('pr-9-before-1.png')}) | ![After: ${changed.label}](${url('pr-9-after-2.png')}) |`))
  assert.ok(block.includes(`- ${same.label}: identical, pixel for pixel.`))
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
  assert.ok(!next.includes('old-1.png'))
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

test('only a pair that differs a little, 3% of pixels or less, is small enough to mark', () => {
  assert.equal(AREAS.small, 0.03)
  const white = image(100, 100)
  assert.equal(compare(white, image(100, 100, paint([[0, 0, 9, 29]]))).small, true)
  assert.equal(compare(white, image(100, 100, paint([[0, 0, 9, 30]]))).small, false)
  assert.equal(compare(white, Buffer.from(white)).small, false)
  assert.equal(compare(white, image(100, 120)).areas.length, 0)
})

test('the marked picture has its own name next to the untouched pair, and each area becomes a numbered mark in page pixels', () => {
  assert.equal(markedName('after-01-pages--inbox.png'), 'marked-01-pages--inbox.png')
  assert.deepEqual(areaItems([{ left: 20, top: 40, right: 119, bottom: 59 }], 2), [{ kind: 'mark', box: { x: 10, y: 17, width: 50, height: 16 }, target: { role: 'area', name: '1' }, note: 'Changed, 100x20 picture px' }], 'a thin area is drawn at least 16 px tall, centred on it, and its note gives the measured size in picture pixels like the printed line')
  const busy = busyBoxes(decode(image(64, 32, paint([[3, 3, 5, 5], [40, 20, 60, 22]]))))
  assert.deepEqual(busy, [{ x: 0, y: 0, width: 16, height: 16 }, { x: 32, y: 16, width: 32, height: 16 }])
})

test('the block shows the marked picture under the pair, and the notes name its numbered areas', () => {
  const small = { ...changed, difference: '0.40% of pixels differ (5 of 10x10), 2 areas differ: 1. x 1 to 2, y 1 to 2; 2. x 7 to 8, y 7 to 8', marked: 'marked-01-pages--inbox.png' }
  const block = blockOf(manifest([small, same]), new Map([...urls, [small.marked, url('pr-9-marked-5.png')]]))
  assert.ok(block.includes(`| ![Before: ${small.label}](${url('pr-9-before-1.png')}) | ![After: ${small.label}](${url('pr-9-after-2.png')}) |`), 'the pair stays as it was taken')
  assert.ok(block.includes(`![Where it differs: ${small.label}](${url('pr-9-marked-5.png')})`))
  assert.ok(block.indexOf('marked-5') > block.indexOf('after-2'), 'the marked picture comes after the pair')
  assert.ok(block.includes(`- ${small.label}: 0.40% of pixels differ (5 of 10x10), 2 areas differ: 1. x 1 to 2, y 1 to 2; 2. x 7 to 8, y 7 to 8. The marked picture boxes and numbers each area on the after picture.`))
  assert.deepEqual(faults({ body: `**Now:** x.\n**Proof:** y.\n\n## Before / after\n\n${block}\n`, paths: ['app/src/pages/assist/Inbox.tsx'], repository: REPO }), [])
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
  const stuck = { ...changed, label: 'story components-menu--open, light, 1440px, played', beforePlay: 'Unable to find role="menu" | name /Sort\\d/' }
  assert.equal(lineOf(stuck), `${stuck.label}: ${changed.difference}; before: the play stopped at Unable to find role="menu" | name /Sort\\d/`)
  const block = blockOf(manifest([stuck]), urls)
  assert.ok(block.includes(`| ![Before: ${stuck.label}](${url('pr-9-before-1.png')}) The play stopped at Unable to find role="menu" \\| name /Sort\\\\d/ | ![After: ${stuck.label}](${url('pr-9-after-2.png')}) |`), 'the table cell under the before picture names the stop, with its pipe and backslash escaped')
  assert.ok(block.includes('Before: the play stopped at Unable to find role="menu" | name /Sort\\d/; the picture shows the page where it stopped.'))
  const same = { ...stuck, identical: true, difference: 'identical, pixel for pixel' }
  assert.doesNotMatch(blockOf(manifest([same]), urls), /No visible change/, 'a stopped play is never reported as no visible change')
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
  const played = { ...changed, label: 'story pages--inbox, light, 1440px, played', restIdentical: true }
  assert.equal(lineOf(played), `${played.label}: identical at rest; after the play, ${changed.difference}`)
  assert.ok(blockOf(manifest([played]), urls).includes(`- ${played.label}: identical at rest, so CI compared it after the play: ${changed.difference}.`))
  const both = { ...same, label: 'story pages--inbox, light, 1440px', alsoPlayed: true, difference: 'identical at rest and after the play, pixel for pixel' }
  assert.equal(lineOf(both), `${both.label}: identical at rest and after the play, pixel for pixel`)
  assert.match(blockOf(manifest([both]), new Map()), /every pair is identical, pixel for pixel, each story at rest and after its play\./)
})
