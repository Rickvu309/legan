import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { QUESTION } from '../../runner/limits.mjs'
import { readCalls } from '../verify/core/call-log.mjs'
import { hearLines } from './open-input.mjs'

const calls = process.env.ACCEPTANCE_AGENT_CALLS
const realClaude = process.env.ACCEPTANCE_REAL_CLAUDE || ''
const slowMs = Number(process.env.ACCEPTANCE_SLOW_MS || 8000)
const args = process.argv.slice(2)
const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : null
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null
const session = resume ?? randomUUID()
const out = message => console.log(JSON.stringify(message))
let input = null
const realModel = process.env.ACCEPTANCE_REAL_MODEL || ''
const capModel = (argv, cap) => {
  if (!cap) return argv
  const at = argv.indexOf('--model')
  return at === -1 ? [...argv, '--model', cap] : argv.map((arg, i) => (i === at + 1 ? cap : arg))
}

if (realClaude && (args.includes('--version') || args.includes('auth'))) {
  const child = spawn(realClaude, args.includes('--version') ? ['--version'] : args, { stdio: 'inherit' })
  child.on('close', code => process.exit(code ?? 1))
} else if (args.includes('--version')) {
  console.log('2.1.347 (Claude Code)')
} else if (args.includes('--replay-user-messages')) {
  input = hearLines({ out, session, onFirst: text => setImmediate(main, text) })
} else {
  let prompt = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', d => (prompt += d)).on('end', () => main(prompt))
}

function folderFiles(dir, prefix = '') {
  const out = []
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...folderFiles(path, `${prefix}${name}/`))
    else out.push({ path: prefix + name, bytes: statSync(path).size })
  }
  return out
}

function log(entry) {
  if (calls) appendFileSync(calls, JSON.stringify({ pid: process.pid, cwd: process.cwd(), at: new Date().toISOString(), model, resume, ...entry }) + '\n')
}

function main(prompt) {
  const marker = /\[stand-in:([a-z-]+)\]/.exec(prompt)?.[1] ?? (resume && markerOfFolder()) ?? ((prompt.trim() && process.env.ACCEPTANCE_STAND_IN) || null)
  const facts = {
    marker,
    real: !marker,
    promptChars: prompt.length,
    filesAtStart: folderFiles(process.cwd()),
    mentionsReportMd: prompt.includes('report.md'),
    mentionsDeckJson: prompt.includes('deck.json'),
    mentionsQuestion: prompt.includes('LEGAN_QUESTION:'),
  }
  if (!marker) {
    if (!realClaude || input) {
      log({ ...facts, outcome: 'no-agent' })
      out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'No real agent in stand-in mode.' })
      return
    }
    log({ ...facts, ranModel: realModel || model })
    const child = spawn(realClaude, capModel(args, realModel), { stdio: ['pipe', 'inherit', 'inherit'] })
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal))
    child.on('close', code => {
      log({ ended: true, code, filesAtEnd: folderFiles(process.cwd()) })
      process.exit(code ?? 1)
    })
    return
  }
  log(facts)
  standIn(marker, prompt)
}

const say = text => out({ type: 'assistant', message: { model: 'stand-in', content: [{ type: 'text', text }] } })
const answer = text => out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0, duration_ms: 10 })
const finish = text => {
  answer(text)
  if (!text.includes(QUESTION)) {
    const more = input?.take() ?? []
    if (more.length) return finish(`I read: ${more.join(' and ')}`)
    input?.rest(late => answer(`I read: ${late.join(' and ')}`))
  }
  log({ ended: true, code: 0, filesAtEnd: folderFiles(process.cwd()) })
}
const talks = args.includes('--tools') && args[args.indexOf('--tools') + 1] === ''
const HALF = 'This is the first half of the answer.'
const REST = ' This is the second half.'
const stream = (...events) => { for (const event of events) out({ type: 'stream_event', event }) }
const delta = text => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
const write = (id, path, content) => {
  out({ type: 'assistant', message: { model: 'stand-in', content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: join(process.cwd(), path), content } }] } })
  writeFileSync(path, content)
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } })
}

const MEMO = {
  long: `# Memo: delivery of the spring order

The client needs 400 cups before they open on 9 March 2027. The cups arrive on 6 March. The lids arrive on 20 March, two weeks later.

They ask for both on 6 March. If that is not possible, they want 5 percent off the lids.

Their finance director expects an answer by Friday.
`,
  short: `# Memo: delivery of the spring order

The client wants cups and lids on 6 March, or 5 percent off the lids. Answer by Friday.
`,
  fields: { to: 'Finance director', from: 'Verify Owner', date: '14/12/2026' },
  checks: [{ says: 'The cups arrive before the opening day.', where: 'First paragraph', source: 'The email thread', quote: 'We need the first 400 cups before we open on 9 March.' }],
}

const MEETING = {
  record: `# Meeting about the opening day

The meeting was on 12 January. Mai and Linh were there.

## Decisions

The shop opens on 6 March.

## Next steps

Linh calls the builder by 20 January.
`,
  issues: [{ title: 'Call the builder about the shelves', description: 'The shelves have to stand before the opening day.', owner: 'Linh', date: '20 January' }],
}

const sameFolder = (left, right) => {
  try {
    return realpathSync(left) === realpathSync(right)
  } catch {
    return left === right
  }
}

function markerOfFolder() {
  if (!calls) return null
  return readCalls(calls).find(c => sameFolder(c.cwd, process.cwd()) && c.marker)?.marker ?? null
}

function seenBefore(marker) {
  if (!calls) return 0
  return readCalls(calls).filter(c => c.marker === marker && sameFolder(c.cwd, process.cwd()) && c.pid !== process.pid && !c.ended).length
}

function standIn(marker, prompt) {
  out({ type: 'system', subtype: 'init', session_id: session, model: 'stand-in', ...(process.env.ACCEPTANCE_KEY_SOURCE && { apiKeySource: process.env.ACCEPTANCE_KEY_SOURCE }) })
  process.on('SIGTERM', () => process.exit(143))
  if (marker === 'wait' || (marker === 'wait-once' && seenBefore(marker) === 0)) {
    say('Working on it.')
    setInterval(() => {}, 1000)
    return
  }
  if (marker === 'repeat') {
    finish(`You said: ${prompt.split('[stand-in:repeat] ').at(-1).split('\n')[0].trim()}`)
    return
  }
  if (marker === 'ask') {
    finish('I need one thing first.\nLEGAN_QUESTION: Which month should the report focus on?')
    return
  }
  if (marker === 'slow') {
    say('Started a long piece of work.')
    let ticks = 0
    const timer = setInterval(() => {
      ticks++
      say(`Still working, step ${ticks}.`)
      if (ticks * 1000 < slowMs) return
      clearInterval(timer)
      write('w1', 'result.md', `# Result\n\nFinished after ${ticks} steps.\n`)
      finish(`Finished after ${ticks} steps.`)
    }, 1000)
    return
  }
  if (marker === 'until-told') {
    const told = join(dirname(calls), 'agent-finish')
    if (talks) stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, delta(HALF))
    else say('Working until told to finish.')
    const reads = join(dirname(calls), 'agent-reads')
    const timer = setInterval(() => {
      const read = input && existsSync(reads) ? input.take() : []
      if (read.length) rmSync(reads, { force: true })
      for (const text of read) say(`I read: ${text}`)
      if (!existsSync(told)) return
      clearInterval(timer)
      rmSync(told, { force: true })
      if (talks) {
        stream(delta(REST), { type: 'content_block_stop', index: 0 })
        say(HALF + REST)
        finish(HALF + REST)
        return
      }
      write('u1', 'result.md', '# Result\n\nFinished when told.\n')
      finish('Finished when told.')
    }, 100)
    return
  }
  if (marker === 'stream') {
    const lines = Number(process.env.ACCEPTANCE_STREAM_LINES || 60)
    let sent = 0
    const timer = setInterval(() => {
      sent++
      say(`Line ${sent} sent at ${Date.now()}.`)
      if (sent < lines) return
      clearInterval(timer)
      finish(`Streamed ${lines} lines.`)
    }, Number(process.env.ACCEPTANCE_STREAM_MS || 50))
    return
  }
  if (marker === 'edit-report') {
    say('Reading report.md.')
    setTimeout(() => {
      const before = existsSync('report.md') ? readFileSync('report.md', 'utf8') : ''
      write('e1', 'report.md', `${before.trimEnd()}\n\n## Monday checklist\n\nThis paragraph was written while the person was editing.\n`)
      finish('Added a section to report.md.')
    }, Number(process.env.ACCEPTANCE_EDIT_MS || 5000))
    return
  }
  if (marker === 'report') {
    const inputs = folderFiles(process.cwd()).filter(f => f.path.startsWith('inputs/'))
    write('r1', 'report.md', `# Summary\n\nThe request came with ${inputs.length} file${inputs.length === 1 ? '' : 's'}.\n\n${inputs.map(f => `- ${f.path.slice(7)}: ${f.bytes} bytes`).join('\n') || '- none'}\n`)
    finish('Wrote report.md.')
    return
  }
  if (marker === 'memo') {
    const again = existsSync('report.md')
    write('m1', 'report.md', again ? MEMO.short : MEMO.long)
    write('m2', 'checks.json', JSON.stringify({ checks: MEMO.checks }))
    if (!again) write('m3', 'template.json', JSON.stringify({ fields: MEMO.fields }))
    finish(again ? 'Made the memo shorter.' : 'Wrote the memo.')
    return
  }
  if (marker === 'meeting') {
    write('g1', 'report.md', MEETING.record)
    write('g2', 'checks.json', JSON.stringify({ checks: [], issues: MEETING.issues }))
    finish('Wrote the record.')
    return
  }
  if (marker === 'deck') {
    write('d1', 'deck.json', JSON.stringify({ slides: [{ layout: 'title', title: 'Q1 in numbers', body: 'Made by the stand-in agent' }, { layout: 'action', title: 'One point', body: 'A second slide' }] }, null, 2))
    finish('Wrote deck.json.')
    return
  }
  if (marker === 'deck-edit') {
    const deck = JSON.parse(readFileSync('deck.json', 'utf8'))
    deck.slides.push({ layout: 'action', title: 'Monday checklist', body: 'Added by the stand-in agent' })
    write('d2', 'deck.json', JSON.stringify(deck, null, 2))
    finish('Added a slide to deck.json.')
    return
  }
  const last = prompt.trim().split('\n').at(-1) ?? ''
  finish(`Noted (${last.length} characters).`)
}
