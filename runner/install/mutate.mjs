import { spawn } from 'node:child_process'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const R = 'runner/runner.mjs', S = 'runner/grok-session.mjs', H = 'runner/grok-home.mjs'
const [ASK, HELD] = ['runner/test/ask.test.mjs', 'runner/test/grok-held.test.mjs']
const [TOOLS, C, A] = ['runner/test/legan-tools.test.mjs', 'runner/copies.mjs', 'runner/agents.mjs']
const all = [
  ['nothing changed', R, '', '', ASK, true],
  ['nothing changed, tools', R, '', '', TOOLS, true],
  ['only the id of the chat is refused', R, 'run.ask && !isTheCopy(event.sessionId)', 'fork && event.sessionId === sessionId', ASK],
  ['only the id of the chat is refused, tools', R, 'run.ask && !isTheCopy(event.sessionId)', 'fork && event.sessionId === sessionId', TOOLS],
  ['an again may change its conversation', R, 'if (run.ask && !isTheCopy', 'if (fork && !isTheCopy', ASK],
  ['any id of Codex counts', R, 'madeSince(id, since) :', 'true :', TOOLS],
  ['no chosen id', A, "['--fork-session', '--session-id', newSession]", "['--fork-session']", ASK],
]
const run = ([name, file, old, next, tests, green], at) => new Promise(done => {
  const dir = join(process.env.RUNNER_TEMP, `m${at}`)
  for (const part of ['runner', 'ci']) cpSync(part, join(dir, part), { recursive: true })
  const text = readFileSync(join(dir, file), 'utf8')
  if (old && text.split(old).length !== 2) return done(`FAIL ${name}: the line was found ${text.split(old).length - 1} times`)
  if (old) writeFileSync(join(dir, file), text.replace(old, () => next))
  const child = spawn(process.execPath, ['--test', '--test-reporter=spec', '--test-timeout=90000', tests], { cwd: dir })
  let out = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { out += data })
  child.on('close', code => {
    if (!green) console.log(out.slice(-1800))
    const failed = [...new Set([...out.matchAll(/^✖ (.+?) \(\d/gm)].map(([, title]) => title))]
    done(`${(code === 0) === !!green ? 'pass' : 'FAIL'} ${name}: exit ${code}, ${failed.length} red\n${failed.map(title => `     red: ${title}`).join('\n')}${green && code ? `\n${out.slice(-9000)}` : ''}`)
  })
})
const waiting = all.map((one, at) => [one, at])
let bad = 0
await Promise.all([1, 2, 3].map(async () => { while (waiting.length) { const said = await run(...waiting.shift()); if (said.startsWith('FAIL')) bad++; console.log(said) } }))
console.log(`Tested, , ${bad} wrong`)
process.exit(bad ? 1 : 0)
