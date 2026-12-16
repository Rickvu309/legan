// Drives the Tasks pages against the real local worker and Claude Code, and saves screenshots.
//   LEGAN_CLAUDE_MODEL=haiku npx vite --port 5199 --strictPort    (in app/, separately)
//   node worker/live-check.mjs --port 5199 --out /tmp/legan-tasks-shots [--codex]
// Creates a task handed to Legan, waits for Done and the output file, sends a follow-up that must resume
// the same Claude session and change the file, then stops a third run and checks its process is gone.
// --codex instead asks Codex a question and waits for its reply, then gives Codex a task that writes a file:
// where its sandbox can't start, that run must show the sandbox failure, and Claude Code must finish it.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const options = { port: { type: 'string', default: '5173' }, out: { type: 'string', default: '/tmp/legan-tasks-shots' }, codex: { type: 'boolean' } }
const { values } = parseArgs({ options })
const base = `http://localhost:${values.port}/?in#`
const TITLE = 'Viết bản ghi nhớ ngắn tóm tắt rủi ro khi gia hạn hợp đồng thuê văn phòng, lưu vào memo.md'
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
const button = name => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(name)})`
const click = name => `(${button(name)})?.click() ?? false`
const count = text => `document.querySelectorAll('.tk-run').length && [...document.querySelectorAll('.tk-run-toggle, .tk-run-label')].filter(e => e.textContent.startsWith(${JSON.stringify(text)})).length`
const preview = `(document.querySelector('.tk-preview-text')?.textContent ?? '')`
const claudeIn = folder => readdirSync('/proc').filter(p => /^\d+$/.test(p)).filter(pid => {
  try { return readlinkSync(`/proc/${pid}/cwd`) === folder && execFileSync('cat', [`/proc/${pid}/cmdline`]).toString().includes('stream-json') } catch { return false }
})

const b = await browser()
// A task's worker folder is its id plus a creation stamp, so the newest one with this id is this task's.
const TASKS = join(homedir(), '.legan/tasks')
const folderOf = id => join(TASKS, readdirSync(TASKS).filter(name => name.startsWith(id + '-')).sort().at(-1) ?? id)
const step = text => console.log('-', text)
async function codexFlow() {
  step('a question for Codex')
  const question = 'Trả lời ngắn bằng tiếng Việt: khi gia hạn hợp đồng thuê văn phòng cần kiểm tra ba điều khoản nào?'
  const taskId = await create(question, 'Codex', 'codex-new-task')
  await b.until('Codex working', count('Working for'), 60)
  await b.shot('codex-running')
  await b.until('Codex done', count('Worked for'), 300)
  const reply = await b.evaluate(`document.querySelector('.tk-reply')?.textContent ?? ''`)
  if (!/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(reply)) throw new Error('The Codex reply is not Vietnamese')
  console.log('  reply starts:', JSON.stringify(reply.slice(0, 160)))
  console.log('  caption:', await b.evaluate(`[...document.querySelectorAll('.tk-section-head')].map(e => e.textContent).join(' | ')`))
  if (b.runs.at(-1)?.agent !== 'codex') throw new Error('The run was not sent to Codex')
  await b.shot('codex-done')

  step('a Codex task that writes a file')
  const writing = await create('Viết ghi chú ngắn ba dòng về rủi ro khi gia hạn hợp đồng thuê, lưu vào note.md', 'Codex')
  await b.until('Codex run ended', `${count('Worked for')} || ${count('Failed after')}`, 300)
  const sandbox = await b.evaluate(`document.body.textContent.includes('sandbox isn’t available on this computer')`)
  console.log('  sandbox failure shown:', sandbox, '| files:', JSON.stringify(readdirSync(folderOf(writing))))
  if (sandbox) {
    await b.shot('codex-sandbox')
    step('run it with Claude Code instead')
    await b.evaluate(click('Run with Claude Code instead'))
    await b.until('Claude Code done', `${count('Worked for')} === 1`, 240)
    await b.until('note.md in Outputs', `[...document.querySelectorAll('.tk-file-name')].some(e => e.textContent === 'note.md')`, 20)
    if (b.runs.at(-1)?.agent !== 'claude' || b.runs.at(-1)?.sessionId !== null) throw new Error('Claude Code did not start its own session')
    await b.shot('codex-then-claude')
  } else {
    await b.shot('codex-wrote-file')
  }
  if (b.errors.length) throw new Error('Page errors: ' + b.errors.join('\n'))
  console.log(`live-check: ok (Codex tasks ${taskId}, ${writing})`)
}

// Opens New task with c, picks the agent and hands the task to Legan. Returns the task id.
async function create(title, agent, shot) {
  await b.open(base + '/beta/tasks')
  await b.until('local engine', `document.querySelector('.tk-engine')?.textContent.includes('on this computer')`)
  await b.press('c', 'KeyC')
  await b.until('new task dialog', `!!document.querySelector('[role=dialog]')`)
  await b.type(title)
  await b.evaluate(`document.querySelector('[role=dialog] [aria-label^="Run with"]').click()`)
  await b.until('agent menu', `!!document.querySelector('[role=menu]')`)
  await b.evaluate(`[...document.querySelectorAll('[role=menuitemradio]')].find(i => i.textContent.trim().startsWith(${JSON.stringify(agent)})).click()`)
  await b.until('agent picked', `document.querySelector('[role=dialog] [aria-label^="Run with"]').getAttribute('aria-label') === ${JSON.stringify('Run with: ' + agent)}`)
  if (shot) await b.shot(shot)
  await b.evaluate(click('Create and hand to Legan'))
  await b.until('task page', `location.hash.startsWith('#/beta/task/')`)
  return (await b.evaluate('location.hash')).split('/').pop()
}

async function claudeFlow() {
    step('list with the real engine')
    await b.open(base + '/beta/tasks')
    await b.until('local engine', `document.querySelector('.tk-engine')?.textContent.includes('on this computer')`)
    console.log('  engine:', await b.evaluate(`document.querySelector('.tk-engine').textContent`))
    await b.shot('list')

    step('create a task handed to Legan')
    await b.press('c', 'KeyC')
    await b.until('new task dialog', `!!document.querySelector('[role=dialog]')`)
    await b.type(TITLE)
    await b.shot('new-task')
    await b.evaluate(click('Create and hand to Legan'))
    await b.until('task page', `location.hash.startsWith('#/beta/task/')`)
    const taskId = (await b.evaluate('location.hash')).split('/').pop()
    await b.until('first run working', count('Working for'), 60)
    const folder = folderOf(taskId)
    await b.until('a live step', `document.querySelectorAll('.tk-steps .wsess-step').length > 0 || !${count('Working for')}`, 120)
    await b.shot('running')

    step('wait for Done and memo.md')
    await b.until('first run done', count('Worked for'), 240)
    await b.until('memo.md in Outputs', `[...document.querySelectorAll('.tk-file-name')].some(e => e.textContent === 'memo.md')`, 20)
    await b.until('preview text', `${preview}.length > 50`, 20)
    const first = await b.evaluate(preview)
    if (!/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(first)) throw new Error('memo.md is not Vietnamese')
    console.log('  memo.md starts:', JSON.stringify(first.slice(0, 120)))
    await b.shot('done')

    step('follow-up resumes the session and updates the file')
    await b.evaluate(`document.querySelector('.tk-composer textarea').focus()`)
    await b.type('Thêm một mục khuyến nghị')
    await b.press('Enter', 'Enter')
    await b.until('second run working', count('Working for'), 60)
    await b.shot('follow-up-running')
    await b.until('second run done', `${count('Worked for')} === 2`, 240)
    await b.until('preview changed', `${preview} !== ${JSON.stringify(first)} && ${preview}.length > 0`, 30)
    const second = await b.evaluate(preview)
    const sessions = b.sse.filter(e => e.type === 'started').map(e => e.sessionId)
    console.log('  POST /runs bodies:', JSON.stringify(b.runs.map(r => ({ sessionId: r.sessionId, prompt: r.prompt.slice(0, 40) }))))
    console.log('  started sessions:', sessions.join(', '))
    if (!b.runs[1]?.sessionId || b.runs[1].sessionId !== sessions[0]) throw new Error('The follow-up did not resume the first session')
    if (second.length <= first.length || !/khuyến nghị/i.test(second)) throw new Error('The follow-up did not add to memo.md')
    const added = second.split('\n').filter(line => line.trim() && !first.includes(line))
    console.log(`  memo.md went from ${first.length} to ${second.length} characters. New lines:`, JSON.stringify(added.slice(0, 3)))
    await b.shot('done-follow-up')

    step('stop a third run')
    await b.evaluate(`document.querySelector('.tk-composer textarea').focus()`)
    await b.type('Viết thêm một phụ lục dài về các điều khoản cần đàm phán lại, mỗi điều khoản một đoạn.')
    await b.press('Enter', 'Enter')
    await b.until('third run working', count('Working for'), 60)
    await sleep(1500)
    const before = claudeIn(folder)
    await b.evaluate(click('Stop'))
    await b.until('stopped', count('Stopped after'), 20)
    await sleep(500)
    const after = claudeIn(folder)
    console.log('  claude processes in the task folder before Stop:', before.length, 'after:', after.length)
    if (!before.length || after.length) throw new Error('Stop did not end the Claude Code process')
    await b.shot('stopped')
    if (!(await b.evaluate(`!!${button('Run again')}`))) throw new Error('No Run again after Stop')
    await b.open(base + '/beta/tasks')
    await b.until('the new task in the list', `document.body.textContent.includes(${JSON.stringify(TITLE)})`)
    await b.shot('list-after-runs')

    step('the failed demo task')
    await b.open(base + '/beta/task/T-5')
    await b.until('failed callout', `document.body.textContent.includes('This run failed')`)
    await b.shot('failed')
    step('other states')
    await b.open(base + '/beta/tasks?tab=done')
    await b.until('done tab', `document.querySelector('[role=tab][aria-selected=true]')?.textContent.startsWith('Done')`)
    await b.shot('list-done')
    await b.open(base + '/beta/task/T-7')
    await b.until('hand to Legan', `!!${button('Hand to Legan')}`)
    await b.shot('handled-by-me')
    await b.open(base.replace('?in#', '?in&fresh#') + '/beta/tasks')
    await b.until('empty state', `document.body.textContent.includes('No tasks yet')`)
    await b.shot('empty')
    if (b.errors.length) throw new Error('Page errors: ' + b.errors.join('\n'))
    console.log(`live-check: ok (task ${taskId}, folder ${folder}, files: ${existsSync(folder) ? readdirSync(folder).join(', ') : 'none'})`)
}

try {
  await (values.codex ? codexFlow() : claudeFlow())
} catch (error) {
  await b.shot('failure').catch(() => {})
  console.error('live-check: failed.', error.message)
  process.exitCode = 1
} finally {
  b.close()
}
