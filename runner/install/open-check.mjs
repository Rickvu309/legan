import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readJsonLines } from '../json-lines.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { claudeArgs } from '../agents.mjs'
import { startKept } from '../launch.mjs'
import { CLAUDE_OPEN, MIDWAY, byWhatWasRead, openInput, whatWasRead } from '../open-input.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { modelFor } from './copy-check.mjs'

const KEEPS = /^(?:PATH|SystemRoot|TEMP|TMP|TMPDIR|LANG|ComSpec|PATHEXT|windir)$/i
const ARRIVES_MS = 700
const STARTS_MS = 3000
const QUESTIONS = 4
const STOPS = 2
const TIMED = 9
const parsed = text => { try { return JSON.parse(text) } catch { return null } }
const midway = text => `${MIDWAY}\n\n${text}`
const times = (body, text) => JSON.stringify(body?.messages ?? []).split(JSON.stringify(text).slice(1, -1)).length - 1
const outputOf = result => Object.values(result?.modelUsage ?? {}).reduce((sum, { outputTokens }) => sum + outputTokens, 0)

async function work({ program, home, folder, name, isOpen, prompt, steps, text, from, isCut, onStep, hold }) {
  const run = { states: [], results: [], starts: 0, messages: new Map() }
  const model = await modelFor('claude', { name, steps, text, onStep: id => onStep?.(run, id), hold: hold && (() => hold(run)) })
  const args = [...claudeArgs({ model: 'sonnet', sessionId: from, closed: false, web: false, grants: { added: [] } }), ...(isOpen ? CLAUDE_OPEN.args : [])]
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([one]) => KEEPS.test(one))), HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData/Roaming'), LOCALAPPDATA: join(home, 'AppData/Local'),
    ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'stand-in', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_SAFE_MODE: '1',
  }
  const kept = startKept(program, args, { cwd: folder, env, stopSignal: 'SIGINT', graceMs: 5000 })
  const { child } = kept
  const late = setTimeout(kept.stop, 90000)
  let wrong = ''
  child.stderr.on('data', bytes => { wrong = (wrong + bytes).slice(-1500) })
  const input = isOpen ? openInput({ stdin: child.stdin, words: CLAUDE_OPEN, onState: (id, state) => { run.states.push(`${id} ${state}`); run.messages.set(id, { ...run.messages.get(id), state }) }, onWrite: (uuid, id) => { if (id) run.messages.set(id, { state: 'taken', uuid }); else run.opening = uuid } }) : null
  run.input = input
  run.stop = () => kept.stop(input.leave())
  readJsonLines(child.stdout, line => {
    input?.hear(line)
    const event = parsed(line)
    if (event?.type === 'system' && event.subtype === 'init') {
      run.starts++
      run.sessionId ??= event.session_id
    }
    if (event?.type !== 'result') return
    run.results.push(event)
    if (input?.ended() === 'more' && isCut) run.stop()
  })
  if (!isOpen) child.stdin.end(prompt)
  else if (prompt) input.first(prompt)
  else setTimeout(input.close, STARTS_MS)
  const { code } = await kept.closed
  clearTimeout(late)
  model.close()
  return Object.assign(run, { code, wrong, answers: model.state.answers, bodies: model.state.bodies.map(parsed) })
}

async function cutShort({ program, base, folder, name, text, hold }) {
  const home = join(base, name)
  mkdirSync(home)
  const each = { program, home, folder }
  const run = await work({ ...each, name, isOpen: true, isCut: true, prompt: 'FIRST-REQUEST Ask.', text, hold })
  process.env.CLAUDE_CONFIG_DIR = join(home, '.claude')
  const [[, { state } = {}] = []] = await whatWasRead({ messages: [...run.messages], opening: run.opening, sessionId: run.sessionId, kept: CLAUDE_OPEN.kept })
  const next = await work({ ...each, name: `${name}-next`, isOpen: false, from: run.sessionId, prompt: 'NEXT-REQUEST' })
  const [body] = next.bodies
  return { state, states: run.states, isAsked: JSON.stringify(run.bodies).includes('NOT-THE-ANSWER'), knowsRequest: JSON.stringify(body?.messages ?? []).includes('FIRST-REQUEST'), knowsMessage: JSON.stringify(body?.messages ?? []).includes('NOT-THE-ANSWER'), knowsQuestion: times(body, 'LEGAN_QUESTION: Which one?') === 1, code: next.code, wrong: next.wrong }
}

async function timed({ program, base, folder }) {
  const home = join(base, 'timed')
  mkdirSync(home)
  const waits = []
  let from = 0
  const run = await work({
    program, home, folder, name: 'timed', isOpen: true, prompt: 'FIRST-REQUEST Ask.',
    hold({ input }) {
      if (from) waits.push(performance.now() - from)
      if (waits.length === TIMED) return
      from = performance.now()
      input.say({ id: `timed-${waits.length}`, text: `TIMED-${waits.length}.` })
    },
  })
  const last = run.bodies.at(-1)
  const isWhole = run.code === 0 && waits.length === TIMED && run.bodies.length === TIMED + 1 && waits.every((_, i) => times(last, midway(`TIMED-${i}.`)) === 1)
  return { isWhole, waits: waits.map(Math.round), median: Math.round(waits.toSorted((a, b) => a - b)[Math.floor(waits.length / 2)]), code: run.code, wrong: run.wrong, requests: run.bodies.length }
}

async function main() {
  onlyInCi('The check of the open input')
  const program = process.env.LEGAN_CLAUDE
  if (!program) throw new Error('Set LEGAN_CLAUDE to the program of Claude Code.')
  const base = realpathSync(mkdtempSync(join(homedir(), 'legan-open-')))
  const folder = join(base, 'folder')
  mkdirSync(folder)
  const note = join(folder, 'note.txt')
  writeFileSync(note, 'WORDS-OF-THE-NOTE\n')
  const rows = []
  const row = (what, ok, detail) => { rows.push(ok); console.log(`${ok ? 'pass' : 'FAIL'}  ${what}${ok ? '' : `  ${JSON.stringify(detail)?.slice(0, 1500)}`}`) }
  const turn = more => {
    const home = join(base, more.name)
    mkdirSync(home)
    return work({ program, home, folder, steps: [{ id: 'note', claude: ['Read', { file_path: note }] }], prompt: 'FIRST-REQUEST Read the note.', ...more })
  }
  const until = async check => { for (let i = 0; i < 200 && !check(); i++) await sleep(50) }
  let answers = 0
  const [plain, open, unused] = await Promise.all([
    turn({ name: 'plain', isOpen: false }),
    turn({
      name: 'open', isOpen: true,
      async onStep({ input }) {
        for (const [id, text] of [['clear', '/clear'], ['own', midway('/compact')]]) input.say({ id, text })
        await sleep(ARRIVES_MS)
      },
      async hold({ input, states }) {
        if (++answers === 1) input.say({ id: 'model', text: '/model opus' })
        else {
          input.say({ id: 'back', text: 'TAKEN-BACK' })
          await sleep(ARRIVES_MS)
          input.unsay('back')
          await until(() => states.includes('back back'))
        }
        await sleep(ARRIVES_MS)
      },
    }),
    turn({ name: 'unused', isOpen: true, prompt: null }),
  ])
  const last = open.bodies.at(-1)
  row('the work without an open input ends', plain.code === 0 && plain.results.length === 1, plain.wrong)
  row('the work with an open input ends', open.code === 0 && open.input.begun, { code: open.code, wrong: open.wrong })
  row('both have the same tools and the same instructions', ['tools', 'system', 'model'].every(part => JSON.stringify(plain.bodies[0]?.[part]) === JSON.stringify(open.bodies[0]?.[part])), [plain, open].map(({ bodies: [body] }) => body?.tools?.map(({ name }) => name)))
  row('a message during a tool is read right behind that tool', !!open.answers.note?.includes('WORDS-OF-THE-NOTE') && [midway('/clear'), midway(midway('/compact'))].every(text => times(open.bodies[1], text) === 1), open.bodies[1]?.messages)
  row('a message during the last answer gets a turn of its own', open.bodies.length === 3 && open.results.length === 2, { requests: open.bodies.length, results: open.results.length })
  row('each message is read once, as text, and the conversation is whole', [midway('/clear'), midway(midway('/compact')), midway('/model opus'), 'FIRST-REQUEST'].every(text => times(last, text) === 1) && last.model === open.bodies[0].model, last?.messages)
  row('the receipts say what happened', JSON.stringify([...open.states].sort()) === JSON.stringify(['back back', 'clear read', 'model read', 'own read']), open.states)
  row('a message that was taken back is in no request', !JSON.stringify(open.bodies).includes('TAKEN-BACK'))
  row('the last result counts the whole work', outputOf(open.results[0]) > 0 && outputOf(open.results[1]) > outputOf(open.results[0]) && open.results[1].total_cost_usd >= open.results[0].total_cost_usd, open.results.map(({ modelUsage, total_cost_usd: cost, usage }) => ({ modelUsage, cost, usage })))
  row('a program without a message ends by itself and asks nothing', unused.code === 0 && !unused.bodies.length && !unused.results.length, { code: unused.code, wrong: unused.wrong, requests: unused.bodies.length })
  process.env.CLAUDE_CONFIG_DIR = join(base, 'open/.claude')
  const told = byWhatWasRead(new Map([...open.messages, ...await whatWasRead({ messages: [...open.messages], opening: open.opening, sessionId: open.sessionId, kept: CLAUDE_OPEN.kept })]))
  row('the chat’s own file names what was read', JSON.stringify(told) === JSON.stringify({ read: ['clear', 'own', 'model'], unread: ['back'], unclear: [] }), told)
  const [one, two] = open.results.map(outputOf)
  row('the counts of each model are a running total', one === 2 && two === 3, [one, two])
  const time = await timed({ program, base, folder })
  row('each message that is sent as an answer ends reaches the AI service once', time.isWhole, time)
  console.log(`time  from the input to the AI service: ${time.waits.join(', ')} ms, median ${time.median} ms`)
  const cut = []
  const leaves = async ({ input }) => {
    input.say({ id: 'left', text: 'NOT-THE-ANSWER' })
    await sleep(ARRIVES_MS)
  }
  for (let i = 0; i < QUESTIONS; i++) cut.push(await cutShort({ program, base, folder, name: `asked-${i}`, text: 'LEGAN_QUESTION: Which one?', hold: leaves }))
  row('a question that ends the program stays in the chat', cut.every(({ knowsQuestion, code }) => knowsQuestion && code === 0), cut)
  row('a message that the question left unread is told as unread, and the chat doesn’t know it', cut.every(({ state, knowsMessage }) => state === 'unread' && !knowsMessage), cut)
  const [stopped, alone] = [[], []]
  for (let i = 0; i < STOPS; i++) {
    stopped.push(await cutShort({ program, base, folder, name: `stopped-${i}`, async hold(run) { await leaves(run); run.stop() } }))
    alone.push(await cutShort({ program, base, folder, name: `alone-${i}`, async hold(run) { await sleep(ARRIVES_MS); run.stop() } }))
  }
  row('a message that a stop left unread is never read, and the chat goes on without it', stopped.every(({ state, states, isAsked, knowsRequest, knowsMessage, code }) => state === 'unread' && !states.length && !isAsked && knowsRequest && !knowsMessage && code === 0), stopped)
  row('a chat goes on after a stop with nothing unread', alone.every(({ knowsRequest, code }) => knowsRequest && code === 0), alone)
  console.log(`${rows.filter(Boolean).length} of ${rows.length} pass`)
  if (rows.includes(false)) process.exitCode = 1
  try { rmSync(base, REMOVE) } catch {}
}

if (import.meta.main) {
  await main()
  process.exit()
}
