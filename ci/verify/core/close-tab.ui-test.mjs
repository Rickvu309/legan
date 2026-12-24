import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { openBrowser } from './browser.mjs'

const app = resolve(import.meta.dirname, '../../../app')
const PORT = 6377
const sleep = ms => new Promise(done => setTimeout(done, ms))
const FIELD = 'document.querySelector(\'textarea[aria-label="Slide title"]\')'

test('closing a tab with an unsaved slide edit asks first', { timeout: 240_000 }, async t => {
  if (!existsSync(app + '/node_modules/.bin/storybook')) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', app], { stdio: 'inherit' })
  const book = spawn('./node_modules/.bin/storybook', ['dev', '-p', String(PORT), '--ci', '--no-open'], { cwd: app, stdio: 'ignore' })
  t.after(() => book.kill())
  const address = `http://127.0.0.1:${PORT}/iframe.html`
  for (let i = 0; i < 90 && !(await fetch(address).then(r => r.ok, () => false)); i++) await sleep(1000)
  const page = await openBrowser({ width: 1280, height: 860, scale: 1 })
  t.after(() => page.close().catch(() => {}))
  const until = async (js, what) => {
    for (let i = 0; i < 600; i++) {
      if (await page.js(js).catch(() => false)) return
      await sleep(100)
    }
    throw new Error('never came: ' + what)
  }
  const asked = []
  page.cdp.on('Page.javascriptDialogOpening', dialog => {
    asked.push(dialog.type)
    void page.cdp.send('Page.handleJavaScriptDialog', { accept: false })
  })
  const closeTab = async () => {
    void page.cdp.send('Page.close').catch(() => {})
    await sleep(3000)
  }
  await page.go(address + '?id=pages-slide-editing--title-open&viewMode=story')
  await until(`!!${FIELD}`, 'the open title')
  await page.js(`(window.real = fetch, window.down = true, window.fetch = (u, i) => window.down && String(u).endsWith('/slides/edit') ? Promise.resolve(new Response('{}', { status: 503 })) : window.real(u, i), 1)`)
  const at = await page.js(`(() => { const r = ${FIELD}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await page.cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await page.cdp.send('Input.insertText', { text: ' NEW' })
  await page.press('Enter')
  await until(`!!document.querySelector('.se-notice')`, 'the failed save')
  await closeTab()
  console.log('PROOF save failed, tab closed: the browser showed', asked)
  assert.deepEqual(asked, ['beforeunload'])
  console.log('PROOF after choosing to stay, the text is', await page.js(`${FIELD}.value`))
  await page.js(`window.down = false; [...document.querySelectorAll('.se-notice button')].find(b => b.textContent === 'Try again').click(); 1`)
  await until(`!document.querySelector('.se-box')`, 'the saved text')
  await closeTab()
  console.log('PROOF everything saved, tab closed: dialogs in all', asked.length)
  assert.equal(asked.length, 1)
})
