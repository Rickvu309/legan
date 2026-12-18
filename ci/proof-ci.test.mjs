import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { faults } from './pr-body.mjs'
import { END, START, blockOf, replaceSection } from './proof/body.mjs'
import { compare, decode, describeDifference, encode } from './proof/png.mjs'
import { checkTarget, checkTargets, labelOf, parseTarget, slugOf } from './proof/targets.mjs'
import { TASKS, checkTask, planOf } from './remote/tasks.mjs'

const REPO = 'rickvu309/legan'
const url = name => `https://github.com/${REPO}/releases/download/proof/${name}`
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
  assert.equal(describeDifference(result), '2.00% of pixels differ (2 of 10x10), inside x 2 to 3, y 5 to 5')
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
const changed = { label: 'story pages--inbox, light, 1440px', before: 'before-01-pages--inbox.png', after: 'after-01-pages--inbox.png', identical: false, difference: '3.10% of pixels differ (1 of 1x1), inside x 0 to 0, y 0 to 0' }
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
  assert.ok(!again.includes('pr-9-before-1.png'))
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
