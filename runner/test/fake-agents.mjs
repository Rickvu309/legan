import { fakeGrok as fakeAccount } from './fake-grok.mjs'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RECORDED } from './recorded.mjs'

export const TAKEN = '.taken'
export const FIXTURE_CWD = '/home/user/.legan/tasks/task-fixture'
const WINDOWS = process.platform === 'win32'
const NODE = process.execPath

export function fakeAgent(dir, name, script) {
  if (!WINDOWS) {
    const bin = join(dir, name)
    writeFileSync(bin, `#!${NODE}\n${script}`)
    chmodSync(bin, 0o755)
    return bin
  }
  writeFileSync(join(dir, `${name}.js`), script)
  const shim = join(dir, `${name}.cmd`)
  writeFileSync(shim, `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nSET "_prog=node"\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${name}.js" %*\r\n`)
  return shim
}
export const fixture = (name, kind = 'jsonl') => readFileSync(new URL(`../fixtures/${name}.${kind}`, import.meta.url), 'utf8')
const goneWords = (name, kind) => `${JSON.stringify(fixture(name, kind))}.replaceAll('00000000-0000-0000-0000-000000000000', resume)`

const SAY = `if (prompt.startsWith('[say]')) {
    const { lines, code = 0, stderr = '' } = JSON.parse(prompt.slice(5))
    for (const line of lines) console.log(JSON.stringify(line))
    process.stderr.write(stderr)
    process.exitCode = code
    return
  }`
export const saying = (lines, more) => `[say]${JSON.stringify({ lines, ...more })}`

const GATE = `const gate = (check, dir = process.env.LEGAN_FAKE_PROBE_GATE) => {
  if (!dir) return
  const { existsSync, writeFileSync } = require('node:fs')
  if (existsSync(dir)) writeFileSync(dir + '/' + check, '')
  while (existsSync(dir) && !existsSync(dir + '/open') && process.kill(${process.pid}, 0)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
}
`

export function fakeClaude(dir) {
  return fakeAgent(dir, 'claude', `${GATE}const fs = require('node:fs')
if (process.argv.includes('--version')) gate('claude-version')
if (process.argv.includes('auth')) gate('claude-sign-in')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
const planted = ${JSON.stringify(join(dir, 'claude.account.json'))}
if (process.argv[2] === 'auth' && process.argv[3] === 'login') { fs.appendFileSync(${JSON.stringify(join(dir, 'claude.logins'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n'); process.exit(Number(process.env.LEGAN_FAKE_LOGIN_EXIT ?? 0)) }
if (process.argv.includes('auth') && fs.existsSync(planted)) { const { stderr, garbage, ...status } = JSON.parse(fs.readFileSync(planted, 'utf8')); if (stderr) console.error(stderr); console.log(garbage ?? JSON.stringify(status)); process.exit(status.loggedIn ? 0 : 1) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: !process.env.LEGAN_FAKE_SIGNED_OUT })); process.exit(process.env.LEGAN_FAKE_SIGNED_OUT ? 1 : 0) }
fs.appendFileSync(${JSON.stringify(join(dir, 'claude.calls'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), pid: process.pid, safeMode: process.env.CLAUDE_CODE_SAFE_MODE ?? null, streaming: process.env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING ?? null, noMemory: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS ?? null, tools: process.argv.includes('--mcp-config') ? JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--mcp-config') + 1], 'utf8')).mcpServers : null }) + '\\n')
const out = m => console.log(JSON.stringify(m))
const resume = process.argv.includes('--resume') ? process.argv[process.argv.indexOf('--resume') + 1] : null
const init = () => out({ type: 'system', subtype: 'init', session_id: resume ?? 'b5a0c2d4-0000-4000-8000-000000000001', model: 'claude-haiku-5-5', ...(process.env.LEGAN_FAKE_KEY_SOURCE && { apiKeySource: process.env.LEGAN_FAKE_KEY_SOURCE }) })
const say = text => out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } })
const result = text => out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.001, duration_ms: 900 })
let prompt = ''
process.stdin.setEncoding('utf8').on('data', d => prompt += d).on('end', () => {
  if (process.argv[process.argv.indexOf('--tools') + 1] !== '') fs.writeFileSync('.prompt', prompt)
  ${SAY}
  if (resume && prompt.includes('[gone')) {
    if (!prompt.includes('[gone-stderr]')) process.stdout.write(${goneWords('missing-session')})
    process.stderr.write(${goneWords('missing-session', 'stderr.txt')})
    process.exitCode = 1; return
  }
  if (prompt.includes('[leaves]')) {
    const left = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'inherit', 'ignore'], detached: true })
    fs.writeFileSync('left.pid', String(left.pid))
    left.unref()
  }
  if (prompt.includes('[wait]')) {
    if (prompt.includes('[ignore-term]')) for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => {})
    if (prompt.includes('[grandchild]')) {
      const grandchild = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
      fs.writeFileSync('grandchild.pid', String(grandchild.pid))
      for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { grandchild.kill(); process.exit(143) })
    }
    init(); say('Working on it.'); setInterval(() => {}, 1000); return
  }
  const cut = last => process.on('SIGINT', () => {
    if (last) result(last)
    else out({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Request was aborted.'], total_cost_usd: 0.02, usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: { haiku: { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 11, cacheCreationInputTokens: 13 } } })
    setTimeout(() => process.exit(0), 300)
  })
  if (prompt.includes('[interrupt')) {
    fs.writeFileSync('half.md', '# Half\\n')
    cut(prompt.includes('[interrupt-done]') && 'Wrote half.md.')
    init(); say('Working.'); setInterval(() => {}, 1000); return
  }
  if (prompt.includes('[ask-linger]')) {
    process.on('SIGINT', () => process.exit(0))
    init(); say('Asking.'); result('LEGAN_QUESTION: Which year?'); fs.writeFileSync('.asked', '1'); setInterval(() => {}, 1000); return
  }
  if (prompt.includes('[stream]')) {
    init()
    const event = e => out({ type: 'stream_event', event: e })
    event({ type: 'message_start', message: { model: 'claude-haiku-5-5', role: 'assistant', content: [] } })
    event({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_stream', name: 'Write', input: {} } })
    for (const partial_json of ['{"file_', 'path": ' + JSON.stringify(require('node:path').join(process.cwd(), 'report.md')), ', "content": "# Rep']) event({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json } })
    setInterval(() => {}, 1000); return
  }
  if (prompt.includes('[streamed]')) {
    init()
    const event = e => out({ type: 'stream_event', event: e })
    const input = { file_path: require('node:path').join(process.cwd(), 'report.md'), content: '# Report\\n' }
    event({ type: 'message_start', message: {} })
    event({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_done', name: 'Write', input: {} } })
    event({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } })
    fs.writeFileSync('report.md', input.content)
    out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id: 'toolu_done', name: 'Write', input }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_done', content: 'ok' }] } })
    event({ type: 'message_start', message: {} })
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Wrote it.' } })
    const end = () => { fs.writeFileSync('.result', String(Date.now())); say('Wrote it.'); result('Wrote it.') }
    if (prompt.includes('[pause]')) setTimeout(end, 1200)
    else end()
    return
  }
  if (prompt.includes('[scratch]')) {
    fs.writeFileSync('scratch.csv', 'private rows\\n')
    init(); say('Working.')
    setTimeout(() => { fs.rmSync('scratch.csv'); fs.writeFileSync('answer.md', '# Answer\\n'); result('Wrote answer.md.') }, 2000); return
  }
  if (prompt.includes('[check]')) {
    const deck = prompt.includes('[deck]')
    fs.rmSync('${TAKEN}', { force: true })
    const NOTE = 'The report is ready, but its check did not finish.\\n'
    const stream = event => out({ type: 'stream_event', event, parent_tool_use_id: null })
    const write = (id, name, content, index) => {
      const input = { file_path: process.cwd() + '/' + name, content }
      stream({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name: 'Write', input: {} } })
      stream({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } })
      stream({ type: 'content_block_stop', index })
      out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id, name: 'Write', input }] } })
      fs.writeFileSync(name, content)
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
    }
    fs.writeFileSync('notes.md', 'mine\\n')
    if (prompt.includes('[cut')) cut(prompt.includes('[cut-done]') && 'Here is the report.')
    init(); stream({ type: 'message_start', message: {} })
    const begin = (id, name, index) => {
      stream({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name: 'Write', input: {} } })
      stream({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: process.cwd() + '/' + name, content: 'The rep' }).slice(0, -2) } })
    }
    if (prompt.includes('[both-at-once]')) {
      fs.writeFileSync('report.md', '# Dr'); begin('w1', 'report.md', 0); begin('c1', '.legan-check.md', 1)
      return setTimeout(() => { say('Both open.'); setInterval(() => {}, 1000) }, 300)
    }
    if (!deck) write('w1', 'report.md', '# Draft\\n', 0)
    const editing = prompt.includes('[slow-slide]')
    if (editing) out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id: 'd1', name: 'mcp__legan__airdesign_execute', input: {} }] } })
    if (prompt.includes('[note-open]')) {
      begin('c1', '.legan-check.md', 1)
      return prompt.includes('[crash]') ? setTimeout(() => process.exit(1), 400) : setInterval(() => {}, 1000)
    }
    write('c1', deck ? '.legan-check-deck.md' : '.legan-check.md', NOTE, 1)
    if (editing) setTimeout(() => out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'd1', content: 'ok' }] } }), 900)
    if (prompt.includes('[mid-edit]')) setTimeout(() => {
      out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id: 'w2', name: 'Write', input: { file_path: process.cwd() + '/report.md', content: '' } }] } })
      fs.writeFileSync('report.md', '# Cor')
      write('c2', '.legan-check-deck.md', NOTE, 2)
      setTimeout(() => { fs.writeFileSync('report.md', '# Corrected\\n'); out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w2', content: 'ok' }] } }) }, 900)
    }, 300)
    if (prompt.includes('[two-edits]')) setTimeout(() => {
      const open = id => out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: process.cwd() + '/report.md', content: '' } }] } })
      const shut = id => out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
      open('w2'); write('c2', '.legan-check-deck.md', NOTE, 2)
      setTimeout(() => open('w3'), 300); setTimeout(() => shut('w2'), 500)
      setTimeout(() => { shut('w3'); say('Edits done.') }, 700)
      if (prompt.includes('[then-crash]')) setTimeout(() => process.exit(1), 1500)
    }, 300)
    if (prompt.includes('[then-deck]')) setTimeout(() => { fs.writeFileSync('report.md', '# Corrected\\n'); write('c2', '.legan-check-deck.md', 'The slides are ready, but their check did not finish.\\n', 2); say('Checking slides.') }, 300)
    if (/\\[(then-deck|mid-edit|two-edits)\\]/.test(prompt) || editing) return setInterval(() => {}, 1000)
    const copied = () => { if (deck) return true; return fs.existsSync('${TAKEN}') }
    const checked = () => {
      if (!copied() || (prompt.includes('[hold]') && !fs.existsSync('.go'))) return setTimeout(checked, 20)
      if (prompt.includes('[then-report]')) {
        write('w2', 'report.md', '# Draft\\n', 2)
        write('c2', '.legan-check.md', NOTE, 3)
        say('Checking report.')
        return setInterval(() => {}, 1000)
      }
      fs.writeFileSync('report.md', '# Dra')
      say('Correcting.')
      if (prompt.includes('[crash]')) process.exit(1)
      if (!prompt.includes('[finish]')) return setInterval(() => {}, 1000)
      fs.writeFileSync('report.md', '# Checked\\n'); result('Here is the report.')
      if (prompt.includes('[linger]')) setTimeout(() => process.exit(0), 3100)
    }
    if (prompt.includes('[then-report]')) return checked()
    setTimeout(checked, 400)
    if (prompt.includes('[linger]')) setInterval(() => {}, 1000)
    return
  }
  if (prompt.includes('[half-report]')) {
    fs.writeFileSync('report.md', '# Half of a new'); init(); say('Writing.'); setInterval(() => {}, 1000); return
  }
  if (prompt.includes('[write-and-wait]')) {
    fs.writeFileSync('half.md', '# Half\\n')
    init(); say('Working.'); setInterval(() => {}, 1000); return
  }
  if (prompt.includes('[linger')) {
    const count = prompt.includes('[linger-many]') ? 8 : 1
    for (let i = 1; i <= count; i++) fs.writeFileSync('late-' + i + '.md', '# Late ' + i + '\\n')
    init(); result('Wrote the files.')
    const lingering = setInterval(() => {
      if (!fs.existsSync('.release')) return
      clearInterval(lingering)
      if (prompt.includes('[linger-rewrite]')) fs.writeFileSync('late-1.md', '# Late, final\\n')
      if (prompt.includes('[linger-lock]')) { fs.writeFileSync('late-1.md', '# Late, locked\\n'); fs.chmodSync('late-1.md', 0) }
      fs.writeFileSync('.exited', String(Date.now())); process.exit(0)
    }, 10); return
  }
  if (prompt.includes('[ask]')) {
    fs.writeFileSync('draft.md', '# Draft\\n')
    init(); say('I drafted draft.md.'); result('I drafted draft.md.\\nLEGAN_QUESTION: Which year should the summary cover?'); return
  }
  if (prompt.includes('[no-question]')) {
    fs.writeFileSync('report.md', '# Report\\n')
    init(); say('The report is ready.'); result('The report is ready.\\n\\nLEGAN_QUESTION: none'); return
  }
  if (prompt.includes('[slow-lines]')) {
    init(); let i = 0; setInterval(() => { if (i < 5) say('line ' + i++) }, 50); return
  }
  if (prompt.includes('[drip]')) {
    init(); let i = 0; setInterval(() => say('line ' + i++), 5); return
  }
  if (prompt.includes('[burst]')) {
    init(); for (let i = 0; i < 60; i++) say('line ' + i); result('Said 60 lines.'); return
  }
  if (prompt.includes('[many]')) {
    for (let i = 1; i <= 8; i++) fs.writeFileSync('out-' + i + '.md', '# ' + i + '\\n')
    init(); say('Wrote eight files.'); result('Wrote eight files.'); return
  }
  if (prompt.includes('[refused]')) {
    init(); out({ type: 'result', subtype: 'success', is_error: true, result: 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please obtain a new token or refresh your existing token."}}' }); process.exitCode = 1; return
  }
  if (prompt.includes('[fail]')) { init(); console.error('boom: the agent fell over'); process.exit(1) }
  if (prompt.includes('[ends]')) {
    const { words, inside, limited } = JSON.parse(prompt.split('[ends]')[1].split('\\n')[0])
    init()
    if (limited) out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 4102444800 } })
    if (inside) out({ type: 'result', subtype: 'success', is_error: true, result: words }); else console.error(words)
    process.exitCode = 1; return
  }
  if (prompt.includes('[summarize]')) {
    const brief = fs.readFileSync('inputs/brief.md', 'utf8')
    fs.writeFileSync('summary.md', 'Summary: ' + brief.trim().toUpperCase() + '\\n')
    init(); say('Wrote summary.md.'); result('Wrote summary.md from inputs/brief.md.'); return
  }
  fs.writeFileSync('note.md', '# Ghi chú\\n')
  process.stdout.write(${JSON.stringify(fixture('write-and-read'))}.split(${JSON.stringify(FIXTURE_CWD)}).join(JSON.stringify(process.cwd()).slice(1, -1)))
})
`)
}

export function fakeOldClaude(dir, version) {
  const claude = fakeClaude(dir)
  return fakeAgent(dir, 'old-claude', `if (process.argv.includes('--version')) { console.log('${version} (Claude Code)'); process.exit(0) }
require(${JSON.stringify(WINDOWS ? join(dir, 'claude.js') : claude)})
`)
}

export function fakeCodex(dir, programs = dir) {
  return fakeAgent(programs, 'codex', `${GATE}${RECORDED}const fs = require('node:fs')
if (process.argv.includes('--version')) gate('codex-version')
else if (process.argv[2] === 'login') gate('codex-sign-in')
else if (process.argv.includes('sandbox')) gate('codex-sandbox')
if (process.argv.includes('--version')) { console.log('codex-cli 0.177.3'); process.exit(0) }
if (process.argv[2] === 'debug') {
  const mode = process.env.LEGAN_FAKE_MODEL_LIST
  const model = (slug, visibility = 'list', supported_in_api = true) => ({ slug, visibility, supported_in_api, base_instructions: 'x'.repeat(400000) })
  if (mode === 'hang') { fs.writeFileSync(${JSON.stringify(join(dir, 'codex.hung'))}, String(process.pid)); return setInterval(() => {}, 1000) }
  if (!mode || mode === 'missing') { console.error("error: unrecognized subcommand 'models'"); process.exit(2) }
  if (mode === 'garbage') { console.log('Here are your models'); process.exit(0) }
  if (mode === 'shape') { console.log(JSON.stringify({ models: { 'gpt-6.3-astra': true } })); process.exit(0) }
  if (mode === 'items') { console.log(JSON.stringify({ models: [null, 7, { slug: 5, visibility: 'list' }, { slug: '--yolo', visibility: 'list' }, { slug: 'gpt-hidden' }] })); process.exit(0) }
  console.log(JSON.stringify({ models: [model('gpt-6.3-astra'), model('gpt-6.2-sol'), model('gpt-chat-only', 'list', false), model('codex-auto-review', 'hide')] }))
  return
}
const planted = ${JSON.stringify(join(dir, 'codex.account.json'))}
const limits = ${JSON.stringify(join(dir, 'codex.limits.json'))}
const quiet = ${JSON.stringify(join(dir, 'codex.silences'))}
const config = ${JSON.stringify(join(dir, 'codex.config.json'))}
if (process.argv.includes('app-server')) {
  const silences = Number(fs.existsSync(quiet) && fs.readFileSync(quiet, 'utf8'))
  if (silences > 0) { fs.writeFileSync(quiet, String(silences - 1)); process.exit(2) }
  if (!fs.existsSync(planted) && !fs.existsSync(limits) && !fs.existsSync(config)) process.exit(2)
  const { stderr, ...result } = fs.existsSync(planted) ? JSON.parse(fs.readFileSync(planted, 'utf8')) : {}
  if (stderr) console.error(stderr)
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line)
    if (method === 'initialize') console.log(JSON.stringify({ id, result: { userAgent: 'codex', codexHome: process.env.CODEX_HOME } }))
    if (method === 'account/read') console.log(JSON.stringify({ id, result: params.refreshToken === false ? result : null }))
    if (method === 'config/read' || method === 'configRequirements/read') {
      const { requirements = null, layers = [], ...read } = fs.existsSync(config) ? JSON.parse(fs.readFileSync(config, 'utf8')) ?? {} : { config: {} }
      if (!read.config) return console.log(JSON.stringify({ id, error: { code: -32600, message: 'Invalid request: unknown variant' } }))
      console.log(JSON.stringify({ id, result: method === 'config/read' ? { ...read, origins: {}, ...(params.includeLayers && { layers }) } : { requirements } }))
    }
    if (method === 'account/rateLimits/read') {
      fs.appendFileSync(limits + '.asked', '1')
      if (!fs.existsSync(limits)) return console.log(JSON.stringify({ id, error: { code: -32600, message: 'codex account authentication required to read rate limits' } }))
      const answer = JSON.parse(fs.readFileSync(limits, 'utf8'))
      if (answer === 'slow') return setTimeout(() => console.log(JSON.stringify({ id, result: null })), 800)
      console.log(JSON.stringify({ id, result: answer }))
    }
  })
  return
}
const status = ${JSON.stringify(join(dir, 'codex.status.txt'))}
if (process.argv[2] === 'login' && fs.existsSync(status)) { console.error(fs.readFileSync(status, 'utf8')); process.exit(fs.existsSync(${JSON.stringify(join(dir, 'codex.signed-out'))}) ? 1 : 0) }
if (process.argv[2] === 'login' && process.env.LEGAN_FAKE_API_KEY) { console.log('API key configured'); process.exit(0) }
if (process.argv[2] === 'login') { console.log(process.env.LEGAN_FAKE_SIGNED_OUT ? 'Not logged in' : 'Logged in using ChatGPT'); process.exit(process.env.LEGAN_FAKE_SIGNED_OUT ? 1 : 0) }
if (process.argv.includes('mcp')) {
  const own = process.env.LEGAN_FAKE_CODEX_SERVERS
  if (own === 'fail') process.exit(1)
  console.log(own ?? '[]')
  process.exit(0)
}
if (process.argv.includes('sandbox')) {
  if (process.env.LEGAN_FAKE_NO_SANDBOX) { console.error('bwrap: setting up uid map: Permission denied'); process.exit(1) }
  const path = require('node:path')
  const shown = /^(?:cat|type) "(.+)"$/.exec(process.argv.at(-1))?.[1]
  if (shown && process.env.LEGAN_FAKE_OPEN_SANDBOX) console.log(fs.readFileSync(shown, 'utf8'))
  const target = /^echo \\w+> "(.+)"$/.exec(process.argv.at(-1))?.[1]
  if (!target) process.exit(0)
  if (!path.resolve(target).startsWith(process.cwd() + path.sep)) { console.error('Access is denied.'); process.exit(1) }
  fs.writeFileSync(target, 'legan')
  process.exit(0)
}
fs.appendFileSync(${JSON.stringify(join(dir, 'codex.calls'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), pid: process.pid, temp: process.env.TMPDIR, tempOpen: fs.existsSync(process.env.TMPDIR ?? ''), ...recorded(process.env, ['NO_PROXY', 'no_proxy']) }) + '\\n')
let prompt = ''
const resume = process.argv.includes('resume') ? process.argv.at(-2) : null
const given = key => { const found = process.argv.find(arg => arg.startsWith(key + '=')); return found && JSON.parse(found.slice(key.length + 1)) }
async function askSource(provider) {
  const own = key => given('model_providers.' + provider + '.' + key)
  const key = require('node:child_process').execFileSync(own('auth.command'), own('auth.args'), { encoding: 'utf8' })
  const out = event => console.log(JSON.stringify(event))
  out({ type: 'thread.started', thread_id: '01a27d0b-9e00-7483-9b3b-68167cd22470' })
  const answer = await fetch(own('base_url') + '/responses', { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: '{}' })
  const text = await answer.text()
  if (answer.status >= 500) {
    out({ type: 'turn.failed', error: { message: 'unexpected status ' + answer.status } })
    process.exitCode = 1
    return
  }
  if (!answer.ok) {
    out({ type: 'error', message: 'Reconnecting... 1/5 (unexpected status ' + answer.status + ' Refused: ' + text + ')' })
    return setInterval(() => {}, 1000)
  }
  if (prompt.includes('[wait]')) return setInterval(() => {}, 1000)
  if (fs.existsSync('src/sum.js')) fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n')
  out({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: 'It is ' + key } })
  out({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
}
process.stdin.setEncoding('utf8').on('data', d => prompt += d).on('end', () => {
  if (given('model_provider')) return askSource(given('model_provider'))
  ${SAY}
  if (prompt.includes('[ends]')) {
    const { words, inside } = JSON.parse(prompt.split('[ends]')[1].split('\\n')[0])
    if (inside) console.log(JSON.stringify({ type: 'turn.failed', error: { message: words } })); else console.error(words)
    process.exitCode = 1; return
  }
  if (prompt.includes('[signal]')) {
    const fail = () => process.stderr.write('A diagnostic message\\n', () => process.kill(process.pid, 'SIGKILL'))
    if (prompt.includes('[started]')) {
      console.log(JSON.stringify({ type: 'thread.started', thread_id: '01a27d0b-9e00-7483-9b3b-68167cd22470' }))
      const after = setInterval(() => {
        if (fs.existsSync('reported')) { clearInterval(after); fail() }
      }, 20)
      return
    }
    return fail()
  }
  if (resume && prompt.includes('[gone]')) { process.stderr.write(${goneWords('codex-missing-session', 'stderr.txt')}); process.exitCode = 1; return }
  if (prompt.includes('[linger]')) {
    fs.writeFileSync('late-1.md', '# Late\\n')
    setTimeout(() => { fs.writeFileSync('.exited', String(Date.now())); process.exit(0) }, 1000)
  }
  process.stdout.write(${JSON.stringify(fixture('codex-answer'))})
})
`)
}

export function fakeGrok(dir) {
  mkdirSync(join(dir, 'account'), { recursive: true })
  const account = fakeAccount(join(dir, 'account'))
  return fakeAgent(dir, 'grok', `const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(join(dir, 'grok.starts'))}, args.join(' ') + '\\n')
if (args.includes('--version')) { console.log('grok 1.0.121 (0000000)'); process.exit(0) }
if (args[0] === 'models' || args[0] === 'agent') return require(${JSON.stringify(account.command)})
if (args[0] === 'inspect') { console.log(JSON.stringify({ grokVersion: '1.0.121', hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }], permissions: { enforced: [] } })); process.exit(0) }
const given = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null
const forked = args.includes('--fork-session')
const resume = given('-r')
const session = forked ? given('-s') : resume ?? given('-s')
fs.appendFileSync(${JSON.stringify(join(dir, 'grok.calls'))}, JSON.stringify({ args, cwd: process.cwd(), pid: process.pid, env: Object.keys(process.env).sort(), models: (fs.existsSync(process.env.GROK_HOME + '/config.toml') ? fs.readFileSync(process.env.GROK_HOME + '/config.toml', 'utf8') : '').match(/^\\[model\\..*/gm) ?? [], early: process.env.GROK_AUTH_EARLY_INVALIDATION_SECS ?? null }) + '\\n')
fs.mkdirSync(process.env.GROK_HOME + '/logs', { recursive: true })
for (const file of ['logs/unified.jsonl', 'experiments_remote.json']) fs.writeFileSync(process.env.GROK_HOME + '/' + file, 'made-up-user')
const out = event => console.log(JSON.stringify(event))
const begin = () => out({ type: 'available_commands', tools: ['read_file', 'write'], commands: ['compact'] })
let said = ''
const say = data => { said += data; out({ type: 'text', data }) }
const kept = lines => {
  const folder = [process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), session].join('/')
  fs.mkdirSync(folder, { recursive: true })
  fs.appendFileSync(folder + '/chat_history.jsonl', lines.map(line => JSON.stringify(line) + '\\n').join(''))
}
let saved = false
const keep = (content, unkept) => kept([...(saved ? [] : [{ type: 'user', content: [{ type: 'text', text: prompt }], prompt_index: 0 }]), ...(unkept ? [] : [{ type: 'assistant', content, model_id: 'grok-one' }])])
const end = (stopReason, more) => { if (stopReason === 'end_turn' && said) keep(more?.whole ?? said, more?.unkept); out({ type: 'end', stopReason, sessionId: session, requestId: 'r', cwd: process.cwd(), usage: { input_tokens: 60, output_tokens: 20, cache_read_input_tokens: 40, cache_creation_input_tokens: 0 }, num_turns: 1, modelUsage: { 'grok-one': { inputTokens: 60, outputTokens: 20, cacheReadInputTokens: 40, cacheCreationInputTokens: 0, modelCalls: 1 } } }) }
const step = (id, toolName, rawInput, status = 'completed') => {
  out({ type: 'tool_call', toolCallId: id, title: toolName, status: 'pending', toolName, rawInput, content: [], locations: [] })
  out({ type: 'tool_call_update', toolCallId: id, status, content: [], rawOutput: null, locations: [] })
}
const write = (id, file, text) => { fs.writeFileSync(file, text); step(id, 'write', { file_path: process.cwd() + '/' + file, content: text }) }
let prompt = ''
process.stdin.setEncoding('utf8').on('data', d => prompt += d).on('end', () => {
  const opened = [...prompt.matchAll(/(?<![A-Za-z0-9])@([\\w./-]+)/g)].flatMap(([, path]) => fs.existsSync(path) ? [fs.readFileSync(path, 'utf8')] : [])
  if (prompt.startsWith('/')) { say('Unknown command'); return end('end_turn') }
  const request = prompt.trim()
  if (fs.existsSync(${JSON.stringify(join(dir, 'grok.prompts'))})) fs.appendFileSync(${JSON.stringify(join(dir, 'grok.prompts'))}, JSON.stringify([resume ? '-r' : '-s', session, prompt.slice(prompt.indexOf('\\n\\n') + 2)]) + '\\n')
  prompt = prompt.slice(prompt.indexOf('\\n\\n') + 2)
  ${SAY}
  if (prompt.includes('[copy]')) { begin(); write('c1', 'copy.md', prompt); say([prompt, ...opened].join('|')); return end('end_turn') }
  const talk = [process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), session].join('/')
  const first = [process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), resume].join('/')
  if (forked && fs.existsSync(first)) fs.cpSync(first, talk, { recursive: true })
  if (!resume && !process.env.GROK_HOME.includes('/runs/') && fs.existsSync(talk)) { console.error('Error: Session ID ' + session + ' is already in use.'); process.exitCode = 1; return }
  if (!resume) fs.mkdirSync(talk, { recursive: true })
  if (!fs.existsSync(talk)) {
    const message = process.env.GROK_SESSION_REGISTRY === '0' ? 'Session does not exist locally (session registry is disabled by GROK_SESSION_REGISTRY)' : 'No session found with ID: ' + resume + ". Sessions saved to the session registry weren't searched."
    out({ type: 'error', message }); console.error('Error: ' + message); process.exitCode = 1; return
  }
  if (prompt.includes('[mute]') && !fs.existsSync(${JSON.stringify(join(dir, 'spoke'))})) { fs.writeFileSync(${JSON.stringify(join(dir, 'spoke'))}, ''); setInterval(() => {}, 1000); return }
  begin()
  const hangs = () => {
    process.on('SIGINT', () => { out({ type: 'end', stopReason: 'cancelled', sessionId: session, requestId: '', cwd: process.cwd(), usage_is_incomplete: true }); process.exit(130) })
    setInterval(() => {}, 1000)
  }
  const history = talk + '/chat_history.jsonl'
  const saves = () => {
    const before = fs.existsSync(history) ? fs.readFileSync(history, 'utf8').split('"prompt_index"').length - 1 : 0
    kept([{ type: 'user', content: [{ type: 'text', text: request }], prompt_index: before }])
    saved = true
  }
  const cutAt = /\\[cut:([a-z-]+)\\]/.exec(prompt)?.[1]
  if (cutAt && !fs.existsSync(${JSON.stringify(join(dir, 'cut-once'))})) {
    fs.writeFileSync(${JSON.stringify(join(dir, 'cut-once'))}, '')
    if (cutAt === 'saved') saves()
    if (cutAt === 'torn') fs.appendFileSync(history, '{"type":"us')
    if (cutAt === 'closed') fs.mkdirSync(history)
    if (cutAt === 'step') write('c1', 'note.md', '# Note\\n')
    if (cutAt === 'word') say('Half an ')
    return hangs()
  }
  saves()
  const cost = () => out({ type: 'usage', usage: { input_tokens: 6, output_tokens: 2, cache_read_input_tokens: 4, cache_creation_input_tokens: 0 } })
  const refused = () => {
    const message = 'Internal error: ' + JSON.stringify({ message: 'Unauthorized (401) from https://ai.example/v1/responses: made up', http_status: 401 }, null, 2)
    out({ type: 'error', message }); console.error('Error: ' + message); process.exitCode = 1
  }
  if (prompt.includes('was cut off')) {
    if (fs.existsSync(${JSON.stringify(join(dir, 'refused-again'))})) return refused()
    if (fs.existsSync(${JSON.stringify(join(dir, 'hangs-again'))})) { say('Whole '); return hangs() }
    say('Whole answer.'); return end('end_turn')
  }
  if (prompt.includes('[asks-on]')) {
    if (resume) { say('Whole answer.'); return end('end_turn') }
    cost(); say('Half an ')
    process.on('SIGINT', () => setTimeout(() => process.exit(130), 1000))
    return setInterval(() => fetch(process.env.HTTPS_PROXY).catch(() => {}), 50)
  }
  if (prompt.includes('[hangs]')) { write('c1', 'note.md', '# Note\\n'); cost(); say('Half an '); return hangs() }
  if (prompt.includes('[early-401]')) {
    const been = ${JSON.stringify(join(dir, 'been'))}
    if (!fs.existsSync(been)) { fs.writeFileSync(been, ''); return refused() }
    say('Answered: ' + prompt); return end('end_turn')
  }
  if (prompt.includes('[refused]')) { write('c1', 'note.md', '# Note\\n'); cost(); return refused() }
  const refuses = (id, file, words) => {
    out({ type: 'tool_call', toolCallId: id, title: 'write', status: 'pending', toolName: 'write', rawInput: { file_path: file, content: 'x' }, content: [], locations: [] })
    out({ type: 'tool_call_update', toolCallId: id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: words } }], locations: [] })
  }
  if (prompt.includes('[shut-out')) {
    refuses('c1', prompt.includes('-beside') ? '../beside/note.md' : 'note.md', 'Tool \`write\` was not executed: Denied by permission policy: deny rule on edit matching "/x/**"')
    if (prompt.includes('-once')) write('c2', 'note.md', '# Note\\n')
    if (prompt.includes('-changed')) fs.writeFileSync('other.md', 'x')
    say('Here is the answer.'); return end('end_turn')
  }
  if (prompt.includes('[service-500]') || prompt.includes('[last-words]')) {
    const message = 'Internal error: ' + JSON.stringify({ message: 'API error (status 500 Internal Server Error): boom at https://ai.example/v1 for person@mail.example', http_status: 500 })
    if (prompt.includes('[last-words]')) console.error('thread main stopped at /home/person/place')
    else out({ type: 'error', message })
    process.exitCode = 1; return
  }
  if (prompt.includes('[tool-401]')) {
    out({ type: 'tool_call', toolCallId: 'c1', title: 'use_tool', status: 'pending', toolName: 'use_tool', rawInput: { tool_name: 'legan__read_page', tool_input: {} }, content: [], locations: [] })
    out({ type: 'tool_call_update', toolCallId: 'c1', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'Internal error: {"http_status": 401}' } }], rawOutput: { http_status: 401 }, http_status: 401, locations: [] })
    say('The page needs a sign-in.'); return end('end_turn')
  }
  if (prompt.includes('[tells-401]')) { say('Internal error: {"http_status": 401}'); return end('end_turn') }
  if (prompt.includes('[long-step]')) {
    out({ type: 'tool_call', toolCallId: 'c1', title: 'write', status: 'pending', toolName: 'write', rawInput: { file_path: process.cwd() + '/note.md', content: 'x' }, content: [], locations: [] })
    setTimeout(() => { fs.writeFileSync('note.md', '# Note\\n'); out({ type: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [], rawOutput: null, locations: [] }) }, 1500)
    return hangs()
  }
  if (prompt.includes('[wait]')) {
    process.on('SIGINT', () => {
      if (prompt.includes('[ignore-int]')) return
      out({ type: 'end', stopReason: 'cancelled', sessionId: session, requestId: '', cwd: process.cwd(), usage_is_incomplete: true })
      setTimeout(() => process.exit(130), 100)
    })
    fs.writeFileSync('half.md', '# Half\\n')
    say('Working on it.'); setInterval(() => {}, 1000); return
  }
  if (prompt.includes('[signs-in')) { fs.writeFileSync(${JSON.stringify(join(dir, 'grok-sign-in', 'auth.json'))}, '{"another":true}'); write('c1', prompt.includes('-report') ? 'report.md' : 'note.md', '# Note\\n'); say('Whole answer.'); end('end_turn'); return prompt.includes('-stays') ? hangs() : undefined }
  if (prompt.includes('[ask]')) { write('c1', 'draft.md', '# Draft\\n'); say('I drafted it.\\nLEGAN_QUESTION: Which year?'); return end('end_turn') }
  if (prompt.includes('[cancelled]')) { step('c1', 'write', { file_path: 'note.md', content: 'x' }, 'failed'); console.error('permission required: Write was not run'); return end('cancelled') }
  if (prompt.includes('[broken]')) { if (given('--tools') !== 'todo_write') write('c1', 'note.md', '# Note\\n'); say('Half an '); say('Whole answer.'); return end('end_turn', { whole: 'Whole answer.' }) }
  if (prompt.includes('[unkept]')) { write('c1', 'note.md', '# Note\\n'); say('Half an '); say('Whole answer.'); return end('end_turn', { unkept: true }) }
  const lost = /\\[lost(?: ([a-z]+))?\\]/.exec(prompt)
  if (lost) {
    const file = [process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), session].join('/')
    const gone = 'request error: error sending request for url (https://ai.example/v1/chat/completions): client error (Connect): tcp connect error'
    const broken = 'reqwest error stream: Transport error: error decoding response body'
    const deadline = 'The model did not answer within 300s, the headless retry deadline.'
    const busy = { failing: '500 Internal Server Error', away: '503 Service Unavailable' }[lost[1]]
    const between = { limit: 'API error (status 429 Too Many Requests): Slow down please', refused: 'Unauthorized (401) from https://ai.example/v1/chat/completions: made up' }[lost[1]] ?? gone
    const half = lost[1] === 'half'
    const tries = lost[1] === 'silent' ? [] : half ? [broken, broken] : busy ? Array(3).fill('API error (status ' + busy + '): made up') : [gone, between, gone]
    const notes = [...tries.map((reason, at) => ({ type: 'retrying', attempt: at + 1, max_retries: 15, reason })), half ? { type: 'failed', error_type: 'http', message: broken } : { type: 'exhausted', attempts: 0, reason: deadline }]
    fs.mkdirSync(file, { recursive: true })
    fs.appendFileSync(file + '/updates.jsonl', notes.map(note => JSON.stringify({ timestamp_us: Date.now() * 1000, method: '_x.ai/session/update', params: { sessionId: session, update: { sessionUpdate: 'retry_state', ...note } } }) + '\\n').join(''))
    if (half) say('Half an ')
    out({ type: 'error', message: 'Internal error: ' + JSON.stringify(half ? broken : { message: deadline, error_kind: 'retry_deadline' }) }); process.exitCode = 1; return
  }
  if (prompt.includes('[limited]')) {
    const file = [process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), session].join('/')
    fs.mkdirSync(file, { recursive: true })
    fs.appendFileSync(file + '/updates.jsonl', JSON.stringify({ timestamp_us: Date.now() * 1000, method: '_x.ai/session/update', params: { sessionId: session, update: { sessionUpdate: 'retry_state', type: 'exhausted', attempts: 0, reason: 'API error (status 429 Too Many Requests): Slow down please', is_rate_limited: true } } }) + '\\n')
    out({ type: 'error', message: 'Slow down please' }); console.error('Error: Slow down please'); process.exitCode = 1; return
  }
  if (prompt.includes('[lingers]')) { out({ type: 'error', message: 'Not signed in. To authenticate without a browser, run:' }); setInterval(() => {}, 1000); return }
  if (prompt.includes('[unheld]')) { process.stderr.write('note\\nwarning: Deny rule Read(/a/) from --de'); setTimeout(() => process.stderr.write('ny matches no path: a pattern ending. Fix or remove it.\\n' + 'x'.repeat(5000)), 50); setTimeout(() => { say('Fine.'); end('end_turn'); process.exit(0) }, prompt.includes('[slow]') ? 60000 : 100); return }
  if (prompt.includes('[no-end]')) { say('Half of it'); return }
  if (prompt.includes('[killed]')) { keep('', true); say('Half of it'); setTimeout(() => process.kill(process.pid, 'SIGKILL'), 50); return }
  if (prompt.includes('[empty]')) return end('end_turn')
  out({ type: 'thought', data: 'A short note will do.' })
  if (fs.existsSync('inputs/brief.md')) step('c0', 'read_file', { target_file: 'inputs/brief.md' })
  write('c1', 'note.md', '# Note\\n')
  say('Wrote '); say('note.md.')
  end('end_turn')
})
`)
}

export const calls = (dir, agent = 'claude') => {
  const file = join(dir, `${agent}.calls`)
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).map(l => JSON.parse(l)) : []
}

const PERSON_BELOW = { loggedIn: true, authMethod: 'claude.ai', email: 'minh.tran@example.com', orgId: 'org-1', subscriptionType: 'max' }
export const SIGN_IN_NAMES = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'AWS_PROFILE', 'CODEX_API_KEY']

export const SIGN_IN_BY_SETTINGS = `
if (process.argv.includes('auth') && process.env.LEGAN_FAKE_BELOW) {
  const { existsSync, readFileSync } = require('node:fs')
  const file = require('node:path').join(process.env.CLAUDE_CONFIG_DIR, 'settings.json')
  const own = !process.argv.includes('--setting-sources') && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const env = { ...process.env, ...own.env }
  const method = env.CLAUDE_CODE_USE_BEDROCK ? 'third_party' : env.ANTHROPIC_AUTH_TOKEN ? 'oauth_token' : env.ANTHROPIC_API_KEY ? 'api_key' : own.apiKeyHelper ? 'api_key_helper' : env.CLAUDE_CODE_OAUTH_TOKEN ? 'oauth_token' : null
  console.log(method ? JSON.stringify({ loggedIn: true, authMethod: method }) : process.env.LEGAN_FAKE_BELOW)
  process.exit(0)
}`

export const signInBelow = JSON.stringify(PERSON_BELOW)
export const OWN_SIGN_INS = [
  ['a cloud provider', { env: { CLAUDE_CODE_USE_BEDROCK: '1' } }, 'third_party'],
  ['a token', { env: { CLAUDE_CODE_OAUTH_TOKEN: 'PLANTED-token' } }, 'oauth_token'],
  ['another address for the same account', { env: { ANTHROPIC_BASE_URL: 'https://ai.example.net/team' } }, 'claude.ai'],
  ['a script', { apiKeyHelper: 'echo PLANTED' }, 'api_key_helper'],
  ['an address with its token', { env: { ANTHROPIC_BASE_URL: 'https://ai.example.net/team', ANTHROPIC_AUTH_TOKEN: 'PLANTED-token' } }, 'oauth_token'],
  ['another token than the computer has', { env: { CLAUDE_CODE_OAUTH_TOKEN: 'PLANTED-token' } }, 'oauth_token', { CLAUDE_CODE_OAUTH_TOKEN: 'PLANTED-below' }],
  ['another profile of the cloud provider', { env: { AWS_PROFILE: 'team' } }, 'third_party', { CLAUDE_CODE_USE_BEDROCK: '1' }],
]
export const SAME_SIGN_INS = [
  ['no sign-in there', {}, 'claude.ai'],
  ['the same token', { env: { CLAUDE_CODE_OAUTH_TOKEN: 'PLANTED-token' } }, 'oauth_token', { CLAUDE_CODE_OAUTH_TOKEN: 'PLANTED-token' }],
  ['the same address', { env: { ANTHROPIC_BASE_URL: 'https://ai.example.net/team/' } }, 'claude.ai', { ANTHROPIC_BASE_URL: 'https://ai.example.net/team' }],
  ['the same cloud provider', { env: { CLAUDE_CODE_USE_BEDROCK: 'true', AWS_REGION: 'eu-west-1' } }, 'third_party', { CLAUDE_CODE_USE_BEDROCK: '1' }],
]

export const lentCodex = ({ deaf = false, helpers = false, status = 0, mute = false, hangs = false, seen = null, asked = [] } = {}) => `if (process.argv[2] === 'sandbox') { if (process.argv.at(-1).endsWith('/made-up')) { process.stdout.write('looked'); process.exit(0) } if (!process.argv.at(-1).includes('.legan-check-')) process.exit(1); process.stdout.write('shown'); process.exit(0) }
const checkedAt = process.argv.map(arg => /^model_providers\\.legan_check=.*base_url="([^"]+)"/.exec(arg)?.[1]).find(Boolean)
if (checkedAt) {
  ${seen ? `${RECORDED}  require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(recorded(process.env, ${JSON.stringify(asked)})))` : ''}
  if (${hangs}) return setInterval(() => {}, 1000)
  const { readFileSync, realpathSync } = require('node:fs')
  const off = process.argv.find(arg => arg.startsWith('skills.config=')) ?? ''
  const prompt = readFileSync(0, 'utf8')
  const opened = [...prompt.matchAll(/\\(([^)]+)\\)/g)].map(([, path]) => realpathSync(path)).filter(path => ${deaf} || !off.includes(JSON.stringify(path)))
  fetch(checkedAt + '/responses', { method: 'POST', body: JSON.stringify({ prompt: ${mute} ? '' : prompt, opened: opened.map(path => readFileSync(path, 'utf8')), tools: ${helpers} ? ['spawn_agent'] : [] }) }).then(() => process.exit(${status}), () => process.exit(1))
  return
}
`
