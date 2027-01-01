import { execFile } from 'node:child_process'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [from, to] = process.argv.slice(2)
const LINES = [
  ['none', 'codex-sign-in.mjs', '', ''],
  ['round', 'codex-sign-in.mjs', '      if (began !== round) return\n', ''],
  ['unnamed', 'codex-sign-in.mjs', " && (seen.account.method === 'api_key' || seen.account.fingerprint !== null)", ''],
  ['folder', 'codex-sign-in.mjs', ' && samePlace(folder, watched(env))', ''],
  ['program', 'codex-sign-in.mjs', 'return file && (OWN_SCRIPT.test(file) || (OWN_NAME.test(basename(file)) && startsAsProgram(file))) ? file : null', 'return file'],
  ['login', 'accounts.mjs', 'untilStopped(command, times.signal, () => quiet(command, AGENTS.codex.signInCheck, home.tasks, READ_MS))', 'quiet(command, AGENTS.codex.signInCheck, home.tasks, READ_MS, times.signal)'],
  ['next', 'accounts.mjs', '      await untilStopped(commands[agent], signal, () => leftEnded(commands[agent]))\n', ''],
  ['end', 'accounts.mjs', 'learnPlace: !!place, endMs: READ_MS', 'learnPlace: !!place'],
  ['list', 'agents.mjs', "untilStopped(command, signal, () => quiet(command, [...settings([distrust(task), 'features.plugins=false']), 'mcp', 'list', '--json'], cwd, 30000))", "quiet(command, [...settings([distrust(task), 'features.plugins=false']), 'mcp', 'list', '--json'], cwd, 30000, signal)"],
]
await Promise.all(LINES.map(([name, file, line, other]) => new Promise(done => {
  const copy = join(to, name)
  cpSync(from, copy, { recursive: true })
  const path = join(copy, 'runner', file)
  const text = readFileSync(path, 'utf8')
  if (!text.includes(line)) throw new Error(`Not found: ${name}`)
  writeFileSync(path, text.replace(line, () => other))
  execFile(process.execPath, ['--test', 'runner/test/codex-sign-in.test.mjs'], { cwd: copy, timeout: 240000 }, (_, stdout) => {
    console.log(`WITHOUT ${name}: ${[...new Set([...stdout.matchAll(/^✖ (.+) \(/gm)].map(([, one]) => one))].join(' | ') || 'all pass'}`)
    done()
  })
})))
