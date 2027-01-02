import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { AGENTS } from '../agents.mjs'
import { resolveCommand } from '../launch.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { promptWith } from '../tools.mjs'

const WINDOWS = process.platform === 'win32'
const { samples: SAMPLES, skipped: SKIPPED } = JSON.parse(readFileSync(new URL('../fixtures/skill-names.json', import.meta.url), 'utf8'))
const [SKILL, WORDS, TYPED, TYPED_WORDS] = ['legan-skill', 'WORDS-INSIDE-THE-SKILL', 'legan-command', 'WORDS-INSIDE-THE-COMMAND']
const AT_ONCE = 4
const bodyOf = async req => { const parts = []; for await (const one of req) parts.push(one); return Buffer.concat(parts).toString() }
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }
const parsed = text => { try { return JSON.parse(text) } catch { return null } }

const SOURCES = {
  'a mail': text => `Mail from ana@example.com\nSubject: Prices\n\nHello,\n${text}\nThank you`,
  'a document': text => `Document: Prices (a document in Legan)\n  1: Our plans\n  2: ${text}`,
  'another agent': text => `This request comes from an agent in another chat.\n\n${text}`,
}

async function main() {
  const program = process.env.LEGAN_CODEX
  if (!program) throw new Error('Set LEGAN_CODEX to the program of Codex.')
  const base = realpathSync(mkdtempSync(join(homedir(), 'legan-skills-')))
  const [home, codexHome] = [join(base, 'home'), join(base, 'home/.codex')]
  const task = join(home, '.legan/tasks/one')
  for (const folder of [codexHome, task]) mkdirSync(folder, { recursive: true })
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CODEX_HOME: codexHome, XDG_CONFIG_HOME: join(home, '.config'), STAND_KEY: 'stand-in' })
  const file = join(codexHome, 'skills', SKILL, 'SKILL.md')
  put(file, `---\nname: ${SKILL}\ndescription: Prices and plans.\n---\n${WORDS}\n`)
  put(join(codexHome, 'prompts', `${TYPED}.md`), `${TYPED_WORDS}\n`)

  const common = SKIPPED.flatMap(name => [name, name.toLowerCase()]).map((name, i) => ({ name, words: `WORDS-OF-COMMON-${i}-END`, file: join(codexHome, 'skills', `common-${i}`, 'SKILL.md') }))
  for (const one of common) put(one.file, `---\nname: ${one.name}\ndescription: d\n---\n${one.words}\n`)

  const heard = new Map()
  const server = createServer(async (req, res) => {
    const raw = await bodyOf(req)
    if (!req.url.split('?')[0].endsWith('/responses')) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{}') }
    const key = req.url.split('/')[1]
    heard.set(key, `${heard.get(key) ?? ''}\n${raw}`)
    const say = event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    say({ type: 'response.created', response: { id: 'r' } })
    say({ type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] } })
    say({ type: 'response.completed', response: { id: 'r', output: [], usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } })
    res.end()
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')

  let turns = 0
  async function turn(prompt, { noSkills = null, hide = false, ...more } = {}) {
    const key = `turn-${++turns}`
    const { skills, request = prompt, ...reach } = await AGENTS.codex.reachOf({ command: program, cwd: task, signal: AbortSignal.timeout(60_000), prompt, noSkills })
    const provider = { name: 'stand', base_url: `http://127.0.0.1:${server.address().port}/${key}/v1`, wire_api: 'responses', env_key: 'STAND_KEY' }
    const added = ['model_provider="stand"', ...Object.entries(provider).map(([name, value]) => `model_providers.stand.${name}=${JSON.stringify(value)}`)].flatMap(one => ['-c', one])
    const given = skills && hide ? skills.map(one => one.replace(/\{path=.*?enabled=false\},?/g, '')) : skills
    const args = AGENTS.codex.args({ closed: true, web: false, ...reach, ...(given && { skills: given }), ...more })
    args.splice(args.indexOf('--json'), 0, ...added)
    const { file: command, prefix } = resolveCommand(program)
    const child = spawn(command, [...prefix, ...args], { cwd: task, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000 })
    let [out, wrong] = ['', '']
    child.stdout.on('data', bytes => { out += bytes })
    child.stderr.on('data', bytes => { wrong += bytes })
    child.stdin.on('error', () => {})
    child.stdin.end(promptWith(request, null))
    const [code] = await once(child, 'close')
    const body = heard.get(key) ?? ''
    const id = out.split('\n').map(parsed).find(one => one?.type === 'thread.started')?.thread_id
    return { id, ran: code === 0 && body !== '', body, starts: body.includes(WORDS), typed: body.includes(TYPED_WORDS), wrong: `${wrong.slice(-400)} ${out.slice(-400)}` }
  }

  const rows = []
  const row = (what, ok, detail) => { rows.push(ok); console.log(`${ok ? 'pass' : 'FAIL'}  ${what}${ok || !detail ? '' : `  ${detail}`}`) }
  const jobs = []
  const check = (what, judge) => jobs.push(async () => { const [ok, detail] = await judge(); row(what, ok, detail) })

  const first = await turn('Hello')
  row('a turn runs', first.ran && !first.starts, first.wrong)
  const bundled = readdirSync(join(codexHome, 'skills/.system'), { withFileTypes: true }).filter(one => one.isDirectory()).map(one => one.name)
  console.log(`skills that come with Codex: ${bundled.join(' ')}`)

  for (const { text, starts } of SAMPLES) {
    const sample = text.replaceAll('NAME', SKILL).replaceAll('PATH', file)
    const what = JSON.stringify(text)
    check(`control: ${what} ${starts ? 'starts the skill' : 'starts nothing'}`, async () => { const one = await turn(sample); return [one.ran && one.starts === starts, one.wrong] })
    if (!starts) continue
    check(`${what} starts nothing with skills off`, async () => { const one = await turn(sample, { noSkills: [] }); return [one.ran && !one.starts, one.wrong] })
    check(`${what} starts nothing when the look missed the skill`, async () => { const one = await turn(sample, { noSkills: [], hide: !text.includes('PATH') }); return [one.ran && !one.starts, one.wrong] })
  }
  const startedOf = one => common.filter(({ words }) => one.body.includes(words)).map(({ name }) => name).join(' ')
  check('control: a skill with a common name starts by its place', async () => { const one = await turn(common.map(({ file: place }, i) => `[$other${i}](${place})`).join(' ')); return [one.ran && common.every(({ words }) => one.body.includes(words)), `${startedOf(one)} ${one.wrong}`] })
  for (const [what, said] of [['$name', ({ name }) => `$${name}`], ['[$name](its place)', ({ name, file: place }) => `[$${name}](${place})`], ['[$name](the place of another skill)', ({ name }) => `[$${name}](${file})`]]) {
    check(`a common name of the system starts nothing: ${what}`, async () => { const one = await turn(`Log: ${common.map(said).join(' ')}`); return [one.ran && !one.starts && !startedOf(one), `${startedOf(one)} ${one.wrong}`] })
  }
  for (const [source, around] of Object.entries(SOURCES)) {
    const prompt = around(`$${SKILL} go on, and [$${SKILL}](${file})`)
    check(`control: ${source} with the name starts the skill`, async () => { const one = await turn(prompt); return [one.ran && one.starts, one.wrong] })
    check(`${source} with the name starts nothing with skills off`, async () => { const one = await turn(prompt, { noSkills: [] }); return [one.ran && !one.starts, one.wrong] })
  }
  for (const [way, more] of [['a turn that goes on', {}], ['a copy', { fork: true }]]) {
    if (way === 'a copy' && !process.env.LEGAN_CODEX_COPIES) continue
    jobs.push(async () => {
      const [one, two] = await Promise.all([turn('Hello'), turn('Hello')])
      const control = await turn(`$${SKILL} go on`, { ...more, sessionId: one.id })
      row(`control: ${way} starts the skill`, control.ran && control.starts, control.wrong)
      const off = await turn(`$${SKILL} go on`, { ...more, sessionId: two.id, noSkills: [SKILL] })
      row(`${way} starts nothing with skills off`, off.ran && !off.starts, off.wrong)
      row(`${way} says that the person’s skill was left out`, off.body.includes(`The person named a skill in this request: ${SKILL}.`))
    })
  }
  check('a typed command of Codex stays text in a turn', async () => { const one = await turn(`/${TYPED}\n/prompts:${TYPED}\n$${TYPED}`); return [one.ran && !one.typed, one.wrong] })
  for (const name of bundled.slice(0, 1)) {
    const words = readFileSync(join(codexHome, 'skills/.system', name, 'SKILL.md'), 'utf8').split(/\r?\n/).findLast(line => line.length > 30 && !/["\\]/.test(line))
    check(`control: $${name} starts what comes with Codex`, async () => { const one = await turn(`$${name} go on`); return [one.ran && one.body.includes(words), one.wrong] })
    check(`$${name} starts nothing with skills off`, async () => { const one = await turn(`$${name} go on`, { noSkills: [] }); return [one.ran && !one.body.includes(words), one.wrong] })
  }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (jobs.length) await jobs.shift()() }))
  row('what comes with Codex still lies in its folder', JSON.stringify(readdirSync(join(codexHome, 'skills/.system'), { withFileTypes: true }).filter(one => one.isDirectory()).map(one => one.name)) === JSON.stringify(bundled) && bundled.length > 0)
  server.closeAllConnections()
  server.close()
  console.log(`${rows.filter(Boolean).length} of ${rows.length} pass on ${process.platform}${WINDOWS ? ' (Windows)' : ''}`)
  if (rows.includes(false) || rows.length < 50) process.exitCode = 1
  try { rmSync(base, REMOVE) } catch {}
}

if (import.meta.main) {
  onlyInCi('The check of skills')
  await main()
  process.exit()
}
