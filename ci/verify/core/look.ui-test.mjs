import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decode } from '../../proof/png.mjs'
import { openBrowser } from './browser.mjs'
import { createLook } from './look.mjs'

const PAGE = `<!doctype html><html data-theme="light"><head><title>Look</title><style>
:root { --space-1-5: 6px; --space-2: 8px; --text-xs: 12px; --weight-medium: 500; --r-pill: 9999px; --r-md: 8px; --muted: #5c5c5e; --panel: lch(97.94 0.5 282); --accent: #288164; --control-md: 28px }
[data-theme="dark"] { --muted: #959597; --panel: #121213 }
body { margin: 0; font-family: system-ui; background: var(--panel) }
.bar { display: flex; gap: var(--space-1-5); padding: 8px; align-items: center; width: 400px }
.bar button { height: var(--control-md); border-radius: var(--r-pill); border: 0; background: transparent; color: var(--muted); font-size: var(--text-xs); font-weight: var(--weight-medium); padding: 0 10px 0 8px }
.bar .late { margin-left: 2px }
.bar .low { position: relative; top: 1px }
.cut { width: 60px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: inline-block; color: #5d5c60 }
.cover { position: fixed; left: 0; top: 60px; width: 300px; height: 40px; background: #fff }
input:focus { outline: 1px solid var(--accent); outline-offset: 0 }
.dark { background: var(--panel); padding: 8px }
</style></head><body>
<div role="toolbar" aria-label="View" class="bar">
<button>Filter</button><button>Display options</button><button class="late">Group</button><button class="low">More</button>
</div>
<div><span role="note" aria-label="Long label" class="cut">A label far too long to fit</span></div>
<button style="position: fixed; left: 20px; top: 70px">Hidden</button>
<div class="cover"></div>
<label style="position: fixed; top: 120px; left: 8px">Title <input aria-label="Title"></label>
<section data-theme="dark" class="dark" style="position: fixed; top: 160px; left: 0"><button style="color: var(--muted); background: transparent; border: 0">Dark</button></section>
<div role="group" aria-label="Wrapped" style="position: fixed; top: 300px; left: 600px; display: flex; gap: 6px; padding: 8px"><span style="display: contents"><button>Inside</button></span><button><span style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0)">Icon only</span><svg width="14" height="14" aria-hidden="true"></svg></button></div>
<div style="height: 3000px"></div>
<button style="margin: 8px">Far below</button>
</body></html>`

let server
let page
const dir = mkdtempSync(join(tmpdir(), 'verify-look-ui-'))
test.before(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(PAGE)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  page = await openBrowser({ width: 1440, height: 900, scale: 2 })
  await page.go(`http://127.0.0.1:${server.address().port}/`)
  await page.onNode(await page.find('textbox', 'Title', 2000), 'function () { this.focus() }')
})
test.after(async () => {
  await page?.close()
  server?.close()
  rmSync(dir, { recursive: true, force: true })
})

let n = 0
const lookAt = async (role, name) => {
  const look = createLook({ page, dir, nextBase: label => `${String(++n).padStart(2, '0')}-${label.replace(/[^a-z0-9-]+/gi, '-')}` })
  const id = await page.find(role, name, 2000)
  assert.ok(id, `${role} ${name} on the page`)
  return look.record({ said: `look ${role} ${name}`, role, name }, id)
}

const STATE = `JSON.stringify({ html: document.documentElement.outerHTML, x: scrollX, y: scrollY, active: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName, selection: String(getSelection()) })`

test('look leaves the page exactly as it found it: markup, scroll, focus and selection', async () => {
  const before = await page.js(STATE)
  for (const [role, name] of [['toolbar', 'View'], ['button', 'Display options'], ['note', 'Long label'], ['button', 'Hidden'], ['textbox', 'Title'], ['button', 'Far below']]) await lookAt(role, name)
  assert.equal(await page.js(STATE), before)
})

test('a real control reads with its tokens, its neighbours and a 1x picture of its own size', async () => {
  const { picked, look } = await lookAt('button', 'Display options')
  assert.match(picked, /^font {6}\S.*12 --text-xs, weight 500 --weight-medium/m)
  assert.match(picked, /^colour {4}text #5c5c5e --muted on #f9f9fa --panel; contrast 6\.34:1 AA$/m)
  assert.match(picked, /^radius {4}9999 --r-pill$/m)
  assert.match(picked, /^gaps {6}before button "Filter" 6 --space-1-5; after button "Group" 8 --space-2$/m)
  assert.match(picked, /^padding {3}0, 10 raw, 0, 8 --space-2$/m)
  assert.match(picked, /^align {5}top button "More" \+1, the rest same; centre y button "More" \+1, the rest same; bottom button "More" \+1, the rest same; baseline button "More" \+1, the rest same$/m)
  const json = JSON.parse(readFileSync(join(dir, look.replace(/\.txt$/, '.json')), 'utf8'))
  const png = decode(readFileSync(join(dir, look.replace(/\.txt$/, '.png'))))
  assert.equal(png.width, json.picture.width)
  assert.equal(png.height, json.picture.height)
  assert.equal(png.width, Math.ceil(json.target.box.x + json.target.box.width + 8) - Math.floor(json.target.box.x - 8))
})

test('a region lists its children and names the uneven gap', async () => {
  const { picked } = await lookAt('toolbar', 'View')
  assert.match(picked, /^children  4, left to right$/m)
  assert.match(picked, /^rhythm {4}gaps 6, 8, 6: uneven, 2 to 3 is 8 where most are 6$/m)
  assert.match(picked, /^ {10}top spreads 1px$/m)
})

test('cut text, a covered control, an off-screen control, an existing focus ring and a dark section each say so', async () => {
  assert.match((await lookAt('note', 'Long label')).picked, /^text {6}1 line, it is cut by \d+px with an ellipsis$/m)
  assert.match((await lookAt('note', 'Long label')).picked, /^colour {4}text #5d5c60 raw, near --muted \(\d off\)/m)
  assert.match((await lookAt('button', 'Hidden')).picked, /^covered {3}covered at its centre by div\.cover$/m)
  const far = await lookAt('button', 'Far below')
  assert.match(far.picked, /^covered {3}off screen \(below\); look never scrolls$/m)
  assert.doesNotMatch(far.picked, /^picture/m)
  assert.match((await lookAt('textbox', 'Title')).picked, /^focus {5}focused, focus-visible; outline 1 solid #288164 --accent; background #ffffff raw, near --panel \(6 off\)$/m)
  assert.match((await lookAt('textbox', 'Title')).picked, /^font {6}\S.*, line normal$/m)
  assert.match((await lookAt('button', 'Dark')).picked, /^view {6}1440×900 dark$/m)
  assert.match((await lookAt('button', 'Dark')).picked, /^colour {4}text #959597 --muted on #121213 --panel; contrast 6\.\d+:1 AA$/m)
})

test('a wrapper with display contents is not the container, and a visually hidden label is not the text', async () => {
  assert.match((await lookAt('button', 'Inside')).picked, /^container div \d+(\.\d)?×\d+(\.\d)?, flex row, padding 8 --space-2, gap 6 --space-1-5$/m)
  const icon = (await lookAt('button', 'Icon only')).picked
  assert.match(icon, /^font {6}no text$/m)
  assert.doesNotMatch(icon, /^colour /m)
})
