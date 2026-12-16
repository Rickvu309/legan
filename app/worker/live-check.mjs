// Drives an issue delegated to Legan against the real local worker and Claude Code, and saves screenshots.
//   LEGAN_CLAUDE_MODEL=haiku npx vite --port 5199 --strictPort    (in app/, separately)
//   node worker/live-check.mjs --port 5199 --out /tmp/legan-session-shots
// In a fresh workspace: C, type the request, delegate to Legan, Create. The issue page must show the session's real
// steps, move the issue to In Progress, end with the output file and Legan's comment, and notify the Inbox.
// A reply must resume the same Claude session and change the file. A third run is stopped and its process must be gone.
// Then the seeded workspace's issue page and assignee menu, without starting a run there.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const options = { port: { type: 'string', default: '5173' }, out: { type: 'string', default: '/tmp/legan-session-shots' } }
const { values } = parseArgs({ options })
const origin = `http://localhost:${values.port}`
const TITLE = 'Viết tóm tắt 5 dòng về Nghị định 13/2023, lưu vào tom-tat.md'
const FILE = 'tom-tat.md'
mkdirSync(values.out, { recursive: true })

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  const dir = join(homedir(), '.cache/ms-playwright')
  const shell = readdirSync(dir).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse()[0]
  return join(dir, shell, 'chrome-headless-shell-linux64/chrome-headless-shell')
}

async function browser() {
  const profile = `/tmp/legan-live-check-${process.pid}`
  const chrome = spawn(findChrome(), ['--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--hide-scrollbars', '--window-size=1440,900', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const ws = await new Promise((ok, no) => {
    let log = ''
    chrome.stderr.on('data', d => { log += d; const m = log.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) })
    chrome.once('exit', () => no(new Error(log)))
  })
  const targets = await fetch(`http://127.0.0.1:${new URL(ws).port}/json/list`).then(r => r.json())
  const socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
  await new Promise(ok => socket.addEventListener('open', ok, { once: true }))
  let seq = 0
  const pending = new Map(), runs = [], sse = [], errors = []
  socket.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
    if (m.method === 'Network.requestWillBeSent' && m.params.request.method === 'POST' && m.params.request.url.endsWith('/api/worker/runs')) runs.push(JSON.parse(m.params.request.postData))
    if (m.method === 'Network.eventSourceMessageReceived') sse.push(JSON.parse(m.params.data))
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description)
  })
  const send = (method, params = {}) => new Promise(ok => { const id = ++seq; pending.set(id, ok); socket.send(JSON.stringify({ id, method, params })) })
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value
  return {
    runs, sse, errors, evaluate,
    open: async url => { await send('Page.navigate', { url }); await sleep(1500) },
    async until(label, expression, seconds = 30) {
      for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) if (await evaluate(expression)) return
      throw new Error('Timed out: ' + label)
    },
    async shot(name) {
      await sleep(400)
      const { result } = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(values.out, name + '.png'), Buffer.from(result.data, 'base64'))
      console.log('  saved', join(values.out, name + '.png'))
    },
    async press(key, code, text) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text, windowsVirtualKeyCode: key === 'Enter' ? 13 : key.toUpperCase().charCodeAt(0) })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code })
    },
    type: text => send('Input.insertText', { text }),
    close: () => { chrome.kill('SIGKILL'); rmSync(profile, { recursive: true, force: true }) },
  }
}

const sleep = ms => new Promise(ok => setTimeout(ok, ms))
const VIETNAMESE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i
const button = name => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(name)})`
const click = name => `(${button(name)})?.click() ?? false`
const badge = `(document.querySelector('.ses-card .ses-badge')?.textContent ?? '')`
const responses = `document.querySelectorAll('.ses-card .ses-response').length`
const claudeIn = folder => readdirSync('/proc').filter(p => /^\d+$/.test(p)).filter(pid => {
  try { return readlinkSync(`/proc/${pid}/cwd`) === folder && execFileSync('cat', [`/proc/${pid}/cmdline`]).toString().includes('stream-json') } catch { return false }
})
const TASKS = join(homedir(), '.legan/tasks')
const step = text => console.log('-', text)
// The store lives in the page, so moving around keeps to hash changes.
const go = path => b.evaluate(`location.hash = ${JSON.stringify('#' + path)}`)

// Opens the file from the session's Files and returns its text.
async function readOutput() {
  await b.until(FILE + ' in Files', `[...document.querySelectorAll('.ses-card .ses-files .reslink-title')].some(e => e.textContent === ${JSON.stringify(FILE)})`, 30)
  await b.evaluate(`[...document.querySelectorAll('.ses-card .ses-files .reslink-main')].find(e => e.textContent.includes(${JSON.stringify(FILE)})).click()`)
  await b.until('file dialog', `(document.querySelector('.ses-file-body')?.textContent ?? '').length > 20`, 20)
  return b.evaluate(`document.querySelector('.ses-file-body').textContent`)
}
const closeDialog = async () => { await b.press('Escape', 'Escape'); await b.until('dialog closed', `!document.querySelector('.ses-file-dialog')`, 5) }

async function reply(text) {
  await b.evaluate(`document.querySelector('.ses-card .ses-reply textarea').focus()`)
  await b.type(text)
  await b.evaluate(`document.querySelector('.ses-card .ses-reply .composer-send').click()`)
}

const b = await browser()
try {
  step('a fresh workspace with the real engine')
  await b.open(origin + '/?in&fresh#/')
  await b.until('issues page', `location.hash.includes('/issues')`, 20)
  await b.until('engine probed', `fetch('/api/worker/probe').then(r => r.json()).then(i => i.available)`, 30)

  step('C, type the request, delegate to Legan')
  await b.press('c', 'KeyC')
  await b.until('new issue dialog', `!!document.querySelector('.ni [aria-label="Issue title"]')`)
  await sleep(300)
  await b.evaluate(`document.querySelector('.ni [aria-label="Issue title"]').focus()`)
  await b.type(TITLE)
  const key = await b.evaluate(`document.querySelector('.ni-foot .ni-chip').textContent.trim()`)
  const issueId = `${key}-1`
  let folder = null
  await b.evaluate(`document.querySelectorAll('.ni-foot .ni-chip')[3].click()`)
  await b.until('assignee menu', `!!document.querySelector('[role=menu]') && document.querySelector('[role=menu]').textContent.includes('Delegate to Legan')`)
  await b.shot('1-assignee-menu-agents')
  await b.evaluate(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find(e => e.textContent.includes('Delegate to Legan')).click()`)
  await b.until('delegated', `document.querySelector('.ni-legan')?.getAttribute('aria-pressed') === 'true'`)
  await b.shot('2-new-issue-delegated')
  await b.evaluate(click('Create issue'))
  await b.until('created', `!document.querySelector('.ni')`)

  step(`the issue page shows Legan's session (${issueId})`)
  await go('/issue/' + issueId)
  await b.until('session card', `!!document.querySelector('.ses-card')`, 20)
  await b.until('a real step', `document.querySelectorAll('.ses-card .wsess-step').length > 0 || ${badge} === 'Done'`, 120)
  if (!(await b.evaluate(`document.querySelector('.iss-side')?.textContent.includes('In Progress')`))) throw new Error('Delegating did not move the issue to In Progress')
  if (!(await b.evaluate(`!!document.querySelector('.iss-delegate')`))) throw new Error('The assignee row does not show Legan')
  await b.shot('3-running')

  step('wait for Done, the output file and the comment')
  await b.until('first run done', `${badge} === 'Done'`, 240)
  const first = await readOutput()
  if (!VIETNAMESE.test(first)) throw new Error(FILE + ' is not Vietnamese')
  console.log('  ' + FILE + ' starts:', JSON.stringify(first.slice(0, 160)))
  await b.shot('4-file')
  await closeDialog()
  if (!(await b.evaluate(`!!document.querySelector('.cm-body.legan')`))) throw new Error('The response was not posted as a comment')
  await b.shot('5-done')

  step('a reply resumes the session and updates the file')
  await reply('Thêm 1 dòng về phạm vi áp dụng')
  await b.until('second run working', `${badge} === 'Working' || ${badge} === 'Pending'`, 60)
  await sleep(1500)
  await b.shot('6-follow-up-running')
  await b.until('second run done', `${badge} === 'Done' && ${responses} === 2`, 240)
  const second = await readOutput()
  await b.shot('7-follow-up-file')
  await closeDialog()
  const sessions = b.sse.filter(e => e.type === 'started').map(e => e.sessionId)
  console.log('  POST /runs bodies:', JSON.stringify(b.runs.map(r => ({ taskId: r.taskId, sessionId: r.sessionId, prompt: r.prompt.slice(0, 50) }))))
  console.log('  started sessions:', sessions.join(', '))
  // Each session gets its own folder, the issue id plus a stamp, so a reused issue id never sees old files.
  const taskId = b.runs[0]?.taskId || ''
  if (!new RegExp(`^${issueId}-[a-z0-9]+$`).test(taskId)) throw new Error('The run folder is not the issue id plus a stamp: ' + taskId)
  if (b.runs.some(r => r.taskId !== taskId)) throw new Error('A follow-up ran in a different folder')
  folder = join(TASKS, taskId)
  if (!b.runs[1]?.sessionId || b.runs[1].sessionId !== sessions[0]) throw new Error('The reply did not resume the first session')
  // The model words the new line itself, so the check is that the file changed and still speaks of where the decree applies.
  if (second === first || !/phạm vi|áp dụng/i.test(second)) throw new Error('The reply did not change ' + FILE)
  console.log(`  ${FILE} went from ${first.length} to ${second.length} characters`)
  await b.shot('8-follow-up-done')

  step('stop a third run')
  await reply('Viết thêm một phụ lục dài về từng điều của Nghị định, mỗi điều một đoạn.')
  await b.until('third run working', `${badge} === 'Working'`, 60)
  let before = []
  for (let i = 0; i < 40 && !before.length; i++) { await sleep(250); before = claudeIn(folder) }
  await b.evaluate(`document.querySelector('.ses-card .ses-reply .btn').click()`)
  await b.until('stopped', `${badge} === 'Stopped'`, 20)
  await sleep(500)
  const after = claudeIn(folder)
  console.log('  claude processes in the issue folder before Stop:', before.length, 'after:', after.length)
  if (!before.length || after.length) throw new Error('Stop did not end the Claude Code process')
  await b.shot('9-stopped')
  const menu = await b.evaluate(`document.querySelector('.ses-card [aria-label="Session options"]').click(); new Promise(ok => setTimeout(() => ok(document.querySelector('[role=menu]')?.textContent ?? ''), 300))`)
  if (!menu.includes('Run again')) throw new Error('No Run again after Stop')
  await b.shot('10-session-menu')
  await b.press('Escape', 'Escape')

  step('Inbox and Work')
  const sessionId = await b.evaluate(`document.querySelector('.ses-body').dataset.session`)
  await go('/inbox')
  await b.until('inbox notice', `document.body.textContent.includes('Legan finished working on this')`, 10)
  await b.shot('11-inbox')
  await go('/workbench/' + sessionId)
  await b.until('work session', `!!document.querySelector('.as-ses-col .ses-thread')`, 10)
  await b.shot('12-work-session')

  step('the seeded workspace still works')
  await b.open(origin + '/?in#/issue/MKT-1')
  await b.until('seeded issue', `document.body.textContent.includes('MKT-1')`, 20)
  await b.shot('13-seeded-issue')
  await b.press('a', 'KeyA')
  await b.until('assignee menu', `document.querySelector('[role=menu]')?.textContent.includes('Delegate to Legan')`, 5)
  await b.shot('14-seeded-assignee-menu')
  await b.press('Escape', 'Escape')
  await b.open(origin + '/?in#/workbench')
  await b.until('work', `!!document.querySelector('.as-sessions')`, 10)
  await b.shot('15-seeded-work')

  if (b.errors.length) throw new Error('Page errors: ' + b.errors.join('\n'))
  console.log(`live-check: ok (issue ${issueId}, folder ${folder}, files: ${existsSync(folder) ? readdirSync(folder).join(', ') : 'none'})`)
} catch (error) {
  await b.shot('failure').catch(() => {})
  console.error('live-check: failed.', error.message)
  process.exitCode = 1
} finally {
  b.close()
}
