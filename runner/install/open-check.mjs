import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { claudeArgs } from '../agents.mjs'
import { resolveCommand } from '../launch.mjs'
import { CLAUDE_OPEN, MIDWAY, openInput } from '../open-input.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { modelFor } from './copy-check.mjs'

const KEEPS = /^(?:PATH|SystemRoot|TEMP|TMP|TMPDIR|LANG|ComSpec|PATHEXT|windir)$/i
const ARRIVES_MS = 700
const STARTS_MS = 3000
const parsed = text => { try { return JSON.parse(text) } catch { return null } }
const midway = text => `${MIDWAY}\n\n${text}`
const saidIn = body => body.messages.filter(({ role }) => role === 'user').flatMap(({ content }) => typeof content === 'string' ? [content] : content.filter(({ type }) => type === 'text').map(({ text }) => text))
const outputOf = result => Object.values(result?.modelUsage ?? {}).reduce((sum, { outputTokens }) => sum + outputTokens, 0)

async function work({ program, home, folder, name, isOpen, prompt, steps, onStep, hold }) {
  const run = { states: [], results: [], starts: 0 }
  const model = await modelFor('claude', { name, steps, onStep: id => onStep?.(run, id), hold: hold && (() => hold(run)) })
  const { file, prefix } = resolveCommand(program)
  const args = [...claudeArgs({ model: 'sonnet', closed: false, web: false, grants: { added: [] } }), ...(isOpen ? CLAUDE_OPEN.args : [])]
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([one]) => KEEPS.test(one))), HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData/Roaming'), LOCALAPPDATA: join(home, 'AppData/Local'),
    ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'stand-in', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_SAFE_MODE: '1',
  }
  const child = spawn(file, [...prefix, ...args], { cwd: folder, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: 90000 })
  let wrong = ''
  child.stderr.on('data', bytes => { wrong = (wrong + bytes).slice(-1500) })
  const input = isOpen ? openInput({ stdin: child.stdin, words: CLAUDE_OPEN, onState: (id, state) => run.states.push(`${id} ${state}`) }) : null
  run.input = input
  createInterface({ input: child.stdout }).on('line', line => {
    input?.hear(line)
    const event = parsed(line)
    if (event?.type === 'system' && event.subtype === 'init') run.starts++
    if (event?.type !== 'result') return
    run.results.push(event)
    input?.ended()
  })
  if (!isOpen) child.stdin.end(prompt)
  else if (prompt) input.first(prompt)
  else setTimeout(input.close, STARTS_MS)
  const [code] = await once(child, 'close')
  model.close()
  return Object.assign(run, { code, wrong, answers: model.state.answers, bodies: model.state.bodies.map(parsed) })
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
  const once = text => saidIn(last ?? { messages: [] }).filter(one => one === midway(text)).length === 1
  row('the work without an open input ends', plain.code === 0 && plain.results.length === 1, plain.wrong)
  row('the work with an open input ends', open.code === 0 && open.input.begun, { code: open.code, wrong: open.wrong })
  row('both have the same tools and the same instructions', ['tools', 'system', 'model'].every(part => JSON.stringify(plain.bodies[0]?.[part]) === JSON.stringify(open.bodies[0]?.[part])), [plain, open].map(({ bodies: [body] }) => body?.tools?.map(({ name }) => name)))
  row('a message during a tool is read right behind that tool', !!open.answers.note?.includes('WORDS-OF-THE-NOTE') && [midway('/clear'), midway(midway('/compact'))].every(text => saidIn(open.bodies[1] ?? { messages: [] }).includes(text)), saidIn(open.bodies[1] ?? { messages: [] }))
  row('a message during the last answer gets a turn of its own', open.bodies.length === 3 && open.results.length === 2, { requests: open.bodies.length, results: open.results.length })
  row('each message is read once, as text, and the conversation is whole', ['/clear', midway('/compact'), '/model opus'].every(once) && JSON.stringify(last?.messages).includes('FIRST-REQUEST') && last.model === open.bodies[0].model, saidIn(last ?? { messages: [] }))
  row('the receipts say what happened', JSON.stringify([...open.states].sort()) === JSON.stringify(['back back', 'clear read', 'model read', 'own read']), open.states)
  row('a message that was taken back is in no request', !JSON.stringify(open.bodies).includes('TAKEN-BACK'))
  row('the last result counts the whole work', outputOf(open.results[0]) > 0 && outputOf(open.results[1]) > outputOf(open.results[0]) && open.results[1].total_cost_usd >= open.results[0].total_cost_usd, open.results.map(({ modelUsage, total_cost_usd: cost, usage }) => ({ modelUsage, cost, usage })))
  row('a program without a message ends by itself and asks nothing', unused.code === 0 && !unused.bodies.length && !unused.results.length, { code: unused.code, wrong: unused.wrong, requests: unused.bodies.length })
  console.log(`${rows.filter(Boolean).length} of ${rows.length} pass`)
  if (rows.includes(false)) process.exitCode = 1
  try { rmSync(base, REMOVE) } catch {}
}

if (import.meta.main) {
  await main()
  process.exit()
}
