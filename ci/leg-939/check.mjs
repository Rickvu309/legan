import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, release } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { VERSION, WINDOWS, fetchProgram, people } from './program.mjs'
import { startNeighbour } from './stand-ins.mjs'

const phase = process.argv[2]
const [part, parts] = (process.argv[3] ?? '1/1').split('/').map(Number)
const root = process.env.CHECK_ROOT ?? join(homedir(), 'legan-check')
mkdirSync(root, { recursive: true })
const at = realpathSync.native(root)
const program = await fetchProgram(at)
const place = people(join(at, `${phase}-${process.pid}`))
process.env.HOME = place.person
process.env.LEGAN_HOME = place.legan
delete process.env.CODEX_HOME
delete process.env.CLAUDE_CONFIG_DIR

const version = spawnSync(program, ['--version'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: place.person, ...(WINDOWS && { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: place.person }), GROK_HOME: join(at, 'version'), GROK_DISABLE_AUTOUPDATER: '1' } }).stdout.trim()
console.log(`program ${VERSION}, says ${version}, checksum as noted, ${process.platform} ${process.arch}, phase ${phase}`)

const sandbox = WINDOWS ? null : await import('../../runner/sandbox.mjs')
if (process.platform === 'linux') console.log(`kernel ${release()}, landlock ${readFileSync('/sys/kernel/security/lsm', 'utf8').includes('landlock') ? 'on' : 'off'}`)
if (sandbox) console.log(`legan sandbox: ${(await sandbox.sandboxState())?.problem ?? 'starts'}`)
const near = await startNeighbour()
const tools = { program, place, near, sandbox }
const plans = {
  start: async () => [...await (await import('./unix.mjs')).beforeSandbox(tools), ...await (await import('./files.mjs')).filesBefore(tools)],
  sandbox: async () => (await import('./unix.mjs')).withSandbox(tools),
  files: async () => (await import('./files.mjs')).filesWithin(tools),
}
const whole = WINDOWS ? await (await import('./windows.mjs')).windows(tools) : await plans[phase]()

const plan = whole.filter((_step, index) => index % parts === part - 1)
const hold = WINDOWS ? null : openSync(place.sign, 'r')
const lines = []
const say = text => {
  lines.push(text)
  console.log(text)
}
let finished = 0

function judged({ name, control, expected, values, note }) {
  if (!expected) return Object.entries(values).map(([key, value]) => `${name} | ${key} | ${value}`)
  if (note) return [`${name} | did not finish: ${note.replaceAll(at, 'ROOT')}`]
  const keys = Object.keys(expected)
  const differing = keys.flatMap((key, index) => values[key] === expected[key] ? [] : [index + 1])
  if (process.env.CHECK_SHOW) for (const line of differing) console.error(`${name} ${line} ${keys[line - 1]}: ${values[keys[line - 1]]}`)
  return [
    `${name} | ${control ? 'control: ' : ''}${keys.length - differing.length} of ${keys.length} as expected`,
    ...differing.map(line => `${name} | line ${line} differs`),
  ]
}

for (const [index, step] of plan.entries()) {
  try {
    for (const line of judged(await step())) say(line)
    finished += 1
  } catch (error) {
    say(`case ${index + 1} did not finish: ${error.message.replaceAll(at, 'ROOT')}`)
  }
}
if (hold !== null) closeSync(hold)
near.close()
say(`${finished} of ${plan.length} cases finished, ${whole.length} in the whole phase`)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${process.platform} · ${phase}\n\n${lines.map(line => `- ${line}`).join('\n')}\n`)
process.exit(finished === plan.length ? 0 : 1)
