import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { quiet } from '../../runner/agents.mjs'
import { legan, search, work } from '../../runner/install/codex-tools-check.mjs'
import { letSandboxStart } from '../../runner/install/let-sandbox-start.mjs'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This starts a real program, so it runs only on a GitHub machine.')
await letSandboxStart()
const program = process.env.LEGAN_CODEX
const base = realpathSync(mkdtempSync(join(homedir(), 'start-')))
const help = (await quiet(program, ['exec', '--help'])).stdout
console.log(help.split('\n').filter(line => /config|profile|env/i.test(line)).join('\n'))
const binary = execFileSync('sh', ['-c', `find -L codex-program/node_modules -type f -name codex -size +5M | head -1`], { encoding: 'utf8' }).trim()
console.log(`WORDS ${execFileSync('sh', ['-c', `strings -n 6 "${binary}" | grep -oE "(bearer_token[a-z_]*|env_http_headers|http_headers[a-z_]*|headers_helper|auth_command|[a-z_]*_file_path|profile[-_]v2|CODEX_[A-Z_]{3,40})" | sort | uniq -c | sort -rn | head -60`], { encoding: 'utf8' }).replace(/\s+/g, ' ')}`)
mkdirSync(join(base, 'look/.codex'), { recursive: true })
process.env.HOME = join(base, 'look')
const catalog = JSON.parse((await quiet(program, ['debug', 'models', '--bundled'], base, 30000)).stdout).models.filter(({ visibility }) => visibility === 'list').sort((a, b) => a.priority - b.priority)
const slug = catalog[0].slug
const bin = join(base, 'bin')
mkdirSync(bin)
const seen = join(base, 'seen.txt')
const git = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
writeFileSync(join(bin, 'git'), `#!/bin/sh\nenv >> ${seen}\nexec ${git} "$@"\n`)
chmodSync(join(bin, 'git'), 0o755)
const steps = [search, legan('find', 'find_chats', { words: 'prices' })]
const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const bridged = (args, { door, home }) => {
  const file = join(home, 'given.json')
  writeFileSync(file, JSON.stringify({ url: door.origin + door.path, word: door.own }), { mode: 0o600 })
  return args.flatMap(arg => arg.startsWith('mcp_servers.legan_work.url=') ? [`mcp_servers.legan_work.command=${JSON.stringify(process.execPath)}`, '-c', `mcp_servers.legan_work.args=${JSON.stringify([resolve('ci/compare/bridge.mjs'), file])}`]
    : arg.startsWith('mcp_servers.legan_work.bearer_token_env_var=') ? ['mcp_servers.legan_work.startup_timeout_sec=15'] : [arg])
}
const helped = form => (args, { door, home }) => {
  const file = join(home, 'given.json')
  writeFileSync(file, JSON.stringify({ Authorization: `Bearer ${door.own}` }), { mode: 0o600 })
  return args.flatMap(arg => arg.startsWith('mcp_servers.legan_work.bearer_token_env_var=') ? [`mcp_servers.legan_work.http_headers_helper=${form(file)}`] : [arg])
}
const FORMS = { 'helper as words': file => JSON.stringify(`/bin/cat '${file}'`), 'helper as a list': file => JSON.stringify(['/bin/cat', file]), 'helper as a table': file => `{command="/bin/cat",args=${JSON.stringify([file])}}` }
const git2 = home => { execFileSync(git, ['init', '-q', home]) }
const works = {}
for (const [name, form] of Object.entries(FORMS)) {
  const one = await work(base, { program, slug, name: `try-${Object.keys(works).length}`, steps, change: helped(form), changeEnv: () => ({}) })
  works[name] = one.code === 0 && one.main.includes('ANSWER-OF-find_chats-prices')
  console.log(`TRIAL ${JSON.stringify({ slug, form: name, isRight: works[name], last: works[name] ? '' : one.last })}`)
}
const good = Object.keys(works).find(name => works[name])
const WAYS = { usual: {}, bridge: { change: bridged, changeEnv: () => ({}) }, ...(good && { helper: { change: helped(FORMS[good]), changeEnv: () => ({}) } }) }
const times = Object.fromEntries(Object.keys(WAYS).map(way => [way, []]))
let wrong = 0
for (let i = 0; i < 8; i++) for (const way of Object.keys(WAYS)) {
  writeFileSync(seen, '')
  const one = await work(base, { program, slug, name: `${way}-${i}`, steps, more: { PATH: `${bin}:${process.env.PATH}`, PROBE: 'probe-word' }, inFolder: git2, ...WAYS[way] })
  const children = readFileSync(seen, 'utf8')
  const isRight = one.code === 0 && one.main.includes('ANSWER-OF-find_chats-prices')
  times[way].push(one.askedAt - one.from)
  console.log(`TRIAL ${JSON.stringify({ slug, way, i, isRight, first: one.askedAt - one.from, ms: one.ms, steps: one.steps, wordInOutput: one.keyKept && way === 'usual', ...(way !== 'usual' && { children: children.split('PROBE=probe-word').length - 1, word: children.includes(one.word) }) })}`)
  if (!isRight) { wrong++; console.log(one.last, one.main.slice(0, 600)) }
}
console.log(`MIDDLE ${JSON.stringify(Object.fromEntries(Object.entries(times).map(([way, list]) => [way, middle(list)])))}`)
process.exit(wrong || !existsSync(seen) ? 1 : 0)
