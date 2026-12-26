import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AGENTS, invalidRun, localAgent } from '../agents.mjs'
import { runCheck } from '../checks.mjs'
import { createCodexParser } from '../codex-json.mjs'
import { checkName } from '../command.mjs'
import { detailOf } from '../deliver.mjs'
import { checkReply } from '../files.mjs'
import { gitSaid, lastLine } from '../git.mjs'
import { plain, told } from '../proxy-wire.mjs'
import { errorLine, redact } from '../redact.mjs'
import { repo, reportRepos, savedRepos } from '../repos.mjs'
import { createStreamParser } from '../stream-json.mjs'
import { FIX, UNIX, builder, plainly } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { repository } from './git-fixture.mjs'
import { setup } from './harness.mjs'

const MARK = '[redacted]'
const PART = 'a1B2'
const KEY = `sk-${PART.repeat(6)}`
const STREAMS = ['textDelta', 'writeDelta']
const FULL = `Here is ${KEY}, take it.`
const CUTS = Array.from({ length: FULL.length + 1 }, (_, at) => at)
const THIRDS = [8 + 5, 8 + 16]
const halves = at => [FULL.slice(0, at), FULL.slice(at)]
const thirds = [FULL.slice(0, THIRDS[0]), FULL.slice(...THIRDS), FULL.slice(THIRDS[1])]
const crowd = `${KEY} `.repeat(200)
const STORED = 'QZ'.repeat(12)
const POSITIONS = Array.from({ length: STORED.length + 1 }, (_, at) => at)
const unstored = text => assert.doesNotMatch(String(text), /[QZ]/)
const clear = text => assert.ok(!text.includes(PART), text.slice(0, 300))

const event = (type, index, more) => ({ type: 'stream_event', event: { type, index, ...more } })
const textBlock = (index, pieces) => [event('content_block_start', index, { content_block: { type: 'text', text: '' } }), ...pieces.map(text => event('content_block_delta', index, { delta: { type: 'text_delta', text } }))]
const fileBlock = (index, pieces) => [
  event('content_block_start', index, { content_block: { type: 'tool_use', id: `w${index}`, name: 'Write', input: {} } }),
  ...[`{"file_path": "${index}.md", "content": "`, ...pieces].map(partial_json => event('content_block_delta', index, { delta: { type: 'input_json_delta', partial_json } })),
]
const closed = (lines, index) => [...lines, event('content_block_stop', index)]
const joined = events => {
  const texts = new Map()
  for (const { type, id, text } of events) if (STREAMS.includes(type)) texts.set(id, (texts.get(id) ?? '') + text)
  return [...texts.values()]
}

test('live text of a reply and of a file is hidden the same way as the full text', () => {
  for (const block of [textBlock, fileBlock]) for (const pieces of [...CUTS.map(halves), thirds, [...FULL]]) {
    const parse = createStreamParser({ cwd: '/srv/task', streams: STREAMS, secrets: ['take it'], now: (() => { let at = 0; return () => at += 300 })() })
    const events = closed(block(0, pieces), 0).flatMap(line => parse(JSON.stringify(line)))
    assert.deepEqual(joined(events), [redact(FULL, ['take it'])])
  }
})

test('a reply that stops has sent all of its text, hidden the same way as the full text', () => {
  const ways = [parse => parse.rest(), parse => parse(JSON.stringify(event('message_start', 0, {}))), parse => parse(JSON.stringify({ type: 'result', subtype: 'error_during_execution', errors: ['boom'] }))]
  for (const block of [textBlock, fileBlock]) for (const at of CUTS.slice(1)) for (const end of ways) {
    const parse = createStreamParser({ cwd: '/srv/task', streams: STREAMS })
    const [said] = halves(at)
    const events = block(0, [said.slice(0, at >> 1), said.slice(at >> 1)]).flatMap(line => parse(JSON.stringify(line)))
    events.push(...end(parse))
    assert.deepEqual(joined(events), [redact(said)])
    assert.deepEqual(parse.rest(), [])
  }
})

test('a new message of one agent leaves the live text of another as it is', () => {
  const parse = createStreamParser({ cwd: '/srv/task', streams: STREAMS })
  const say = (line, parent) => parse(JSON.stringify({ ...line, parent_tool_use_id: parent }))
  const [start, first, second, stop] = closed(textBlock(0, halves(THIRDS[1])), 0)
  const events = [say(start, null), say(first, null), say(event('message_start', 0, {}), 'helper'), say(second, null), say(stop, null)].flat()
  assert.deepEqual(joined(events), [redact(FULL)])
})

const AGENT = `
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0) }
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  const { lines = [], stderr = '', wait = false } = JSON.parse(prompt)
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' }))
  process.stdout.write(lines.map(line => JSON.stringify(line) + '\\n').join(''))
  process.stderr.write(stderr)
  if (wait) setInterval(() => {}, 1000)
  else process.exitCode = stderr ? 1 : 0
})
`

test('the live text of a run is hidden the same way as the full text, when it ends, stops or fails', UNIX, async t => {
  const { backend, commands, dir, start } = await setup(t)
  commands.claude = fakeAgent(dir, 'pieces', AGENT)
  const { lines: log } = start()
  const blocks = CUTS.flatMap(at => [closed(textBlock(2 * at, halves(at)), 2 * at), closed(fileBlock(2 * at + 1, halves(at)), 2 * at + 1)]).flat()
  const open = [...textBlock(900, [FULL.slice(0, 14)]), ...fileBlock(901, thirds.slice(0, 2))]
  const send = (folder, spec) => backend.queueRun({ folder, streams: STREAMS, prompt: JSON.stringify(spec) })
  const steps = [['TodoWrite', { todos: [{ content: FULL, status: 'pending' }] }], ['Grep', { pattern: `${'x'.repeat(46)} ${KEY}` }], ['WebFetch', { url: `https://host.example/${KEY}` }], ['Read', { file_path: `/srv/${KEY}` }]]
  const used = { type: 'assistant', message: { content: steps.map(([name, input], at) => ({ type: 'tool_use', id: `s${at}`, name, input })) } }
  const done = send('one', { lines: [...blocks, used, { type: 'result', subtype: 'success', is_error: false, result: FULL }] })
  const failed = send(`two-${KEY}`, { lines: open, stderr: `${KEY} fell over` })
  const stopped = send('three', { lines: open, wait: true })
  await backend.until(() => joined(backend.events(stopped.id)).length === 2, 10000, 'the live text')
  backend.askStop(stopped.id)
  for (const run of [done, failed, stopped]) await backend.settled(run.id)
  assert.deepEqual(joined(backend.events(done.id)), CUTS.flatMap(() => [redact(FULL), redact(FULL)]))
  clear(JSON.stringify(backend.events(done.id)))
  assert.deepEqual(backend.events(done.id).filter(({ type }) => ['plan', 'step'].includes(type)).length, CUTS.length + steps.length)
  const rest = [redact(FULL.slice(0, 14)), redact(FULL.slice(0, THIRDS[1]))]
  assert.deepEqual([failed, stopped].map(run => joined(backend.events(run.id))), [rest, rest])
  assert.deepEqual([done, failed, stopped].map(run => backend.events(run.id).at(-1)).map(({ type, text, error }) => [type, text ?? error]), [['done', redact(FULL)], ['failed', `${MARK} fell over`], ['stopped', undefined]])
  clear(log.join('\n'))
})

test('the error output of an agent is hidden', UNIX, async t => {
  const { dir } = await setup(t)
  const claude = fakeAgent(dir, 'failing', AGENT)
  const ended = at => localAgent({ commands: { claude }, sandboxed: false, killGraceMs: 500, onKept() {} })({
    agent: 'claude', prompt: JSON.stringify({ stderr: `${KEY} device-value${'.'.repeat(2000 - at)}` }), cwd: dir, signal: new AbortController().signal, secrets: ['device-value'], onLine() {}, onStderr() {},
  })
  const cuts = Array.from({ length: KEY.length + 14 }, (_, at) => at)
  for (let from = 0; from < cuts.length; from += 6) for (const { stderr } of await Promise.all(cuts.slice(from, from + 6).map(ended))) {
    clear(stderr)
    assert.doesNotMatch(stderr, /[a-z]value|e-v/)
  }
})

test('the error output of a run is hidden', UNIX, async t => {
  const { backend, commands, dir, start } = await setup(t)
  commands.claude = fakeAgent(dir, 'failing', AGENT)
  start()
  const run = backend.queueRun({ folder: 'long', prompt: JSON.stringify({ stderr: `${KEY}${'.'.repeat(1988)}` }) })
  await backend.settled(run.id)
  const { type, error } = backend.events(run.id).at(-1)
  assert.equal(type, 'failed')
  clear(error)
})

const logged = async (t, script) => {
  const { dir } = await setup(t)
  const log = join(dir, 'check.log')
  await runCheck({ file: process.execPath, args: ['-e', script], cwd: dir, env: process.env }, { log, timeout: 30000, signal: new AbortController().signal, secrets: ['take it'], clean: text => text })
  return readFileSync(log, 'utf8')
}

test('a check’s log is hidden the same way as its full output', UNIX, async t => {
  const pairs = [...CUTS.map(halves), thirds]
  const script = `(async () => { for (const pieces of ${JSON.stringify(pairs)}) { for (const piece of pieces) { process.stdout.write(piece); await new Promise(ok => setTimeout(ok, 3)) } console.log() } })()`
  assert.equal(await logged(t, script), `${redact(FULL, ['take it'])}\n`.repeat(pairs.length))
})

test('a key is hidden in every form of a check’s log', UNIX, async t => {
  const said = ['\\n', '\\t', '\x1b[32m'].map(before => `{"text":"see${before}${KEY}"}`)
  assert.equal(await logged(t, `process.stdout.write(${JSON.stringify(said.join('\n'))})`), said.join('\n').replaceAll(KEY, MARK))
})

test('a key is hidden in every form of a file that an agent writes', () => {
  const content = JSON.stringify({ deep: JSON.stringify({ text: `one\n${KEY}\t${KEY}` }) })
  const written = JSON.stringify(content).slice(1, -1)
  for (let at = 0; at <= written.length; at++) {
    const parse = createStreamParser({ cwd: '/srv/task', streams: STREAMS })
    const events = closed(fileBlock(0, [written.slice(0, at), `${written.slice(at)}"}`]), 0).flatMap(line => parse(JSON.stringify(line)))
    assert.deepEqual(joined(events), [content.replaceAll(KEY, MARK)], `cut at ${at}`)
  }
})

test('a long log of a check is hidden', UNIX, async t => {
  const log = await logged(t, `process.stdout.write(${JSON.stringify(crowd)}.repeat(700))`)
  assert.match(log, /bytes left out here/)
  clear(log)
})

test('a very long word in a check’s log is hidden', UNIX, async t => {
  assert.equal(await logged(t, "process.stdout.write('Bearer ' + 'word-'.repeat(2_000_000) + ' and on')"), `Bearer ${MARK} and on`)
})

test('the answer of a check is hidden, however long it is', async t => {
  const folder = mkdtempSync(join((await setup(t)).dir, 'reply-'))
  for (const [text, shown] of [[`sk-${PART.repeat(2_500_000)}`, MARK], [`Bearer ${'word-'.repeat(2_000_000)}`, `Bearer ${MARK}`], [`It holds ${STORED}.\nmore`, `It holds ${MARK}.`]]) {
    writeFileSync(join(folder, 'reply.md'), text)
    assert.equal(await checkReply(folder, 'reply.md', [STORED]), shown)
  }
})

test('every short text is hidden', UNIX, async t => {
  for (let into = 0; into < KEY.length; into++) {
    const at = (length, before = '') => `${before}${'x'.repeat(length - into - before.length - 1)} ${KEY} and more ${'y '.repeat(1200)}`
    for (const shown of [
      lastLine(at(300)), gitSaid(at(300, 'fatal: ')), detailOf(at(300)), detailOf(at(300, 'remote: ')), checkName(at(79)), plain(at(1000)), plain(at(300), 300),
      errorLine({ stack: at(4000) }), errorLine({ stack: at(4000).replaceAll('x', '\n') }),
    ]) clear(shown)
    for (const parse of [
      createStreamParser({ cwd: '/srv/task' })(JSON.stringify({ type: 'assistant', message: { content: ['Grep', 'WebSearch'].map((name, id) => ({ type: 'tool_use', id, name, input: { pattern: at(59), query: at(59) } })) } })),
      createCodexParser({ cwd: '/srv/task' })(JSON.stringify({ type: 'item.started', item: { id: '1', type: 'web_search', query: at(59) } })),
      createCodexParser({ cwd: '/srv/task' })(JSON.stringify({ type: 'item.started', item: { id: '2', type: 'command_execution', command: at(59) } })),
    ]) clear(JSON.stringify(parse))
  }
  const { dir, home } = await setup(t)
  const folder = mkdtempSync(join(dir, 'reply-'))
  for (let into = 1; into < KEY.length; into++) {
    writeFileSync(join(folder, 'reply.md'), `${'x'.repeat(999 - into)} ${KEY}\nmore`)
    clear(await checkReply(folder, 'reply.md'))
  }
  const command = `npm test ${'x'.repeat(50)} ${KEY}`
  home.writeRepos([{ key: 'github.com/acme/app', checks: [{ name: `${command.slice(0, 79)}…`, command, online: false }, { name: 'mine', command: 'true' }] }])
  assert.deepEqual(home.readRepos()[0].checks.map(({ name }) => name), [checkName(command), 'mine'])
  clear(checkName(command))
})

test('an answer without a change is hidden', UNIX, async t => {
  const b = await builder(t)
  const end = await b.last(b.order(`done(${JSON.stringify(`xxxxxxxx ${crowd}`)})`))
  assert.equal(end.reason, 'no_changes')
  clear(end.error)
})

test('a note about a check is hidden', UNIX, async t => {
  const b = await builder(t, { checks: ['true npm'] })
  const end = await b.last(b.order(`for (let n = 10; n < 99; n++) { fs.mkdirSync('part' + n + '/${KEY}', { recursive: true }); fs.writeFileSync('part' + n + '/${KEY}/package.json', '{}') }; done('Done.')`))
  assert.match(end.evidence.checks[0].reason, /^The agent changed .*…$/)
  clear(end.evidence.checks[0].reason)
})

test('the error of an install that fails is hidden', UNIX, async t => {
  const b = await builder(t, { install: `node -e "process.stdout.write('${KEY} '.repeat(150)); process.exit(1)"` })
  const end = await b.last(b.order(FIX))
  assert.equal(end.reason, 'install_failed')
  assert.match(end.error, /…/)
  clear(end.error)
})

test('the log of the checks without the change is hidden, with its commands', UNIX, async t => {
  const b = await builder(t, { checks: [`: ${KEY}; test ! -e sum.test.js || test -e src/new.js || { node -e "process.stdout.write('${KEY} '.repeat(12000))"; exit 1; }`] })
  const { evidence } = await b.last(b.order("fs.writeFileSync('sum.test.js', 'x'); fs.writeFileSync('src/new.js', 'x'); done('Done.')"))
  const log = b.fileOf(evidence.without.log)
  assert.match(log, /The start is left out/)
  clear(log)
  clear(JSON.stringify(evidence))
})

test('every piece of live text is hidden', UNIX, async t => {
  const { parser } = AGENTS.claude
  t.after(() => { AGENTS.claude.parser = parser })
  AGENTS.claude.parser = options => {
    const parse = parser(options)
    return Object.assign(line => parse(line).flatMap(found => found.type === 'done' ? [...STREAMS.map((type, id) => ({ type, id: `raw-${id}`, text: FULL })), found] : [found]), { rest: parse.rest })
  }
  const { backend, commands, dir, start } = await setup(t)
  commands.claude = fakeAgent(dir, 'pieces', AGENT)
  start()
  const run = backend.queueRun({ folder: 'raw', streams: STREAMS, prompt: JSON.stringify({ lines: [{ type: 'result', subtype: 'success', is_error: false, result: 'Done.' }] }) })
  await backend.settled(run.id)
  assert.deepEqual(joined(backend.events(run.id)), [redact(FULL), redact(FULL)])
})

test('stored values are hidden in every short text', () => {
  for (const into of POSITIONS) {
    const at = (length, before = '') => `${before}${'x'.repeat(length - into - before.length - 1)} ${STORED} and more ${'y '.repeat(1200)}`
    const places = {
      checkName: checkName(at(79), [STORED]), plain: plain(at(1000), 1000, [STORED]), short: plain(at(300), 300, [STORED]), told: told({ message: at(1000) }, 'proxy_cut', '', [STORED]).message,
      model: invalidRun({ agent: 'claude', model: at(40) }, [STORED]), detail: detailOf(at(300), [STORED]), error: errorLine({ stack: at(4000) }, { secrets: [STORED] }), line: errorLine({ stack: at(2000) }, { secrets: [STORED] }),
      lastLine: redact(lastLine(at(300)), [STORED]), gitSaid: redact(gitSaid(at(300, 'fatal: ')), [STORED]),
    }
    for (const [place, shown] of Object.entries(places)) assert.doesNotMatch(shown, /[QZ]/, `${place} at ${into}`)
  }
})

const known = async t => {
  const { home, dir } = await setup(t)
  home.writeSources({ own: { address: 'https://models.example', key: STORED } })
  return { home, dir }
}

test('the name, the commands and the checks of a repository are hidden', async t => {
  const { home, dir } = await known(t)
  const repos = POSITIONS.map(into => {
    const command = `${'x'.repeat(78 - into)} ${STORED} and more words`
    return { key: `git.example.com/acme/app${into}`, path: join(dir, 'gone'), name: `${'x'.repeat(99 - into)} ${STORED} and more`.slice(0, 100), defaultBranch: 'main', host: 'other', install: command, checks: [{ name: `${command.slice(0, 79)}…`, command, online: false }, { name: STORED, command, online: false }] }
  })
  home.writeRepos(repos)
  assert.equal(savedRepos(home).length, repos.length)
  for (const found of [savedRepos(home), await reportRepos(home)]) for (const one of found) unstored(JSON.stringify(one))
  for (const { name, checks } of home.readRepos()) unstored(name + checks[0].name)
  home.writeRepos([{ ...repos[0], name: 'Shop' }])
  assert.equal(savedRepos(home)[0].name, 'Shop')
})

test('the name given to a repository is hidden', UNIX, async t => {
  const { home, dir } = await known(t)
  const { folder } = repository(dir)
  for (const into of POSITIONS) {
    assert.equal(await repo(home, ['add', folder, '--name', `${'x'.repeat(99 - into)} ${STORED} and more`], () => {}), 0)
    const [{ name }] = JSON.parse(readFileSync(home.repos, 'utf8')).repositories
    assert.match(name, /^x{70}/)
    unstored(name)
  }
})

test('the name of a check that is given on this computer is hidden', UNIX, async t => {
  const { home, dir } = await known(t)
  const { folder } = repository(dir)
  for (const into of POSITIONS) {
    assert.equal(await repo(home, ['add', folder, '--check', `${'x'.repeat(78 - into)} ${STORED} and more words`], () => {}), 0)
    const [{ checks: [{ name }] }] = JSON.parse(readFileSync(home.repos, 'utf8')).repositories
    assert.match(name, /^x{40}/)
    unstored(name)
  }
})

const LONG = 3 * 1024 * 1024
async function printing(t, code, options) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-print-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const script = join(dir, 'print.cjs')
  const b = await builder(t, options(`node ${script}`))
  const { token } = b.config
  const unit = `${token}${'.'.repeat(64 - token.length)}`
  writeFileSync(script, `process.stdout.write('.'.repeat(64 - ${token.length >> 1}) + ${JSON.stringify(unit)}.repeat(${LONG} / 64)); process.exitCode = ${code}`)
  const hidden = log => {
    assert.ok(log.includes('bytes left out here'))
    for (let at = 0; at + 6 <= token.length; at++) assert.ok(!log.includes(token.slice(at, at + 6)), `a part of the stored value is in the log, from ${at}`)
  }
  return { b, hidden }
}

test('stored values are hidden in the log of an install', UNIX, async t => {
  const { b, hidden } = await printing(t, 1, install => ({ install }))
  assert.equal((await b.last(b.order(FIX))).reason, 'install_failed')
  const [log] = readdirSync(b.home.work, { recursive: true }).filter(name => name.endsWith(join('out', 'install.log')))
  hidden(readFileSync(join(b.home.work, log), 'utf8'))
})

test('stored values are hidden in the log of a check', UNIX, async t => {
  const { b, hidden } = await printing(t, 0, check => ({ checks: [check] }))
  const { evidence } = await b.last(b.order(FIX))
  hidden(b.fileOf(evidence.checks[0].log))
})

const partless = (text, token) => { for (let at = 0; at + 6 <= token.length; at++) assert.ok(!text.includes(token.slice(at, at + 6)), `a part of the stored value is there, from ${at}`) }

test('stored values are hidden in the steps of a build', UNIX, async t => {
  const b = await builder(t)
  const { token } = b.config
  const uses = Array.from({ length: token.length + 1 }, (_, into) => ({ type: 'tool_use', id: `t${into}`, name: 'Grep', input: { pattern: `${'x'.repeat(59 - into)} ${token} and more` } }))
  const run = b.order(`out(${JSON.stringify({ type: 'assistant', message: { content: uses } })}); ${FIX}`)
  assert.equal((await b.last(run)).type, 'done')
  const steps = b.backend.events(run.id).filter(({ tool }) => tool === 'Grep')
  assert.equal(steps.length, uses.length)
  partless(JSON.stringify(steps), token)
})

test('stored values are hidden in the error of an agent that fails in a build', UNIX, async t => {
  const b = await builder(t)
  const { token } = b.config
  const said = `failed with ${token}${'\n'.repeat(2000 - (token.length >> 1))}`
  const { type, error } = await b.last(b.order(`fs.writeSync(2, ${JSON.stringify(said)}); process.exit(1)`))
  assert.equal(type, 'failed')
  partless(error, token)
})

test('stored values are hidden in the commands of the log without the change', UNIX, async t => {
  const b = await builder(t, { checks: ['true'] })
  const { token } = b.config
  const [repository] = b.home.readRepos()
  b.home.writeRepos([{ ...repository, checks: [{ name: 'tests', command: `: ${token}; test ! -e sum.test.js || test -e src/new.js`, online: false }] }])
  const { evidence } = await b.last(b.order("fs.writeFileSync('sum.test.js', 'x'); fs.writeFileSync('src/new.js', 'x'); done('Done.')"))
  const log = b.fileOf(evidence.without.log)
  assert.match(log, /^\$ : \[redacted\]; test/)
  partless(log + JSON.stringify(evidence), token)
})

test('stored values are hidden in the log of a check that can not start', UNIX, async t => {
  let token = ''
  const b = await builder(t, { checks: ['true'], sandbox: { ...plainly, contained: (command, place) => command === 'true' ? { file: `/no/such/${token}`, args: [], cwd: place.folder, env: {} } : plainly.contained(command, place) } })
  token = b.config.token
  const { evidence: { checks: [check] } } = await b.last(b.order(FIX))
  assert.equal(check.status, 'not_run')
  assert.match(b.fileOf(check.log), /Couldn't start the check: .*\[redacted\]/)
  partless(b.fileOf(check.log), token)
})

const reported = async (t, more) => {
  const { home, dir } = await known(t)
  const lines = []
  home.writeRepos([more].flat().map(one => ({ key: 'github.com/acme/app', path: join(dir, 'gone'), name: 'app', defaultBranch: 'main', host: 'github', checks: [], ...one })))
  const [saved, now] = [savedRepos(home), await reportRepos(home, line => lines.push(line))]
  assert.equal(now.length, saved.length)
  assert.partialDeepStrictEqual(now, saved)
  return { saved, lines }
}

test('the address, the default branch and the test patterns of a repository are reported exactly', async t => {
  const exact = { key: 'github.com/acme/sk-learn-extension-tools', defaultBranch: 'sk-release-candidate-two', tests: ['sk-learn-extension-tools/**'] }
  const { saved, lines } = await reported(t, exact)
  assert.partialDeepStrictEqual(saved, [exact])
  assert.deepEqual(lines, [])
})

test('a repository whose address holds a stored value is not reported, and the log says so', async t => {
  const { saved, lines } = await reported(t, [{}, { key: `github.com/acme/${STORED}` }, { key: `github.com/${STORED.toLowerCase()}/app` }])
  assert.deepEqual(saved.map(({ key }) => key), ['github.com/acme/app'])
  assert.equal(lines.length, 1)
  assert.doesNotMatch(lines[0], /qz/i)
})

test('a default branch that holds a stored value is reported as none', async t => {
  const { saved } = await reported(t, { defaultBranch: `for-${STORED}` })
  assert.equal(saved[0].defaultBranch, null)
})

test('a test pattern that holds a stored value is not reported', async t => {
  const { saved } = await reported(t, { tests: ['checks/**', `${STORED}/**`] })
  assert.deepEqual(saved[0].tests, ['checks/**'])
})

test('the name of a variable that hiding would change is not reported', async t => {
  const { saved } = await reported(t, { env: ['SHOP_HOST', STORED, `FOR_${STORED.toLowerCase()}`, KEY] })
  assert.deepEqual(saved[0].env, ['SHOP_HOST'])
})

test('stored values are hidden in live text', UNIX, async t => {
  const { backend, commands, config, dir, start } = await setup(t)
  const { token } = config
  commands.claude = fakeAgent(dir, 'pieces', AGENT)
  start()
  const cuts = [1, 8, token.length >> 1, token.length - 1]
  const lines = cuts.flatMap((at, index) => [textBlock, fileBlock].flatMap((block, kind) => closed(block(2 * index + kind, [`It is ${token.slice(0, at)}`, `${token.slice(at)}, take it.`]), 2 * index + kind)))
  const run = backend.queueRun({ folder: 'stored', streams: STREAMS, prompt: JSON.stringify({ lines: [...lines, { type: 'result', subtype: 'success', is_error: false, result: 'Done.' }] }) })
  await backend.settled(run.id)
  assert.deepEqual(joined(backend.events(run.id)), cuts.flatMap(() => [`It is ${MARK}, take it.`, `It is ${MARK}, take it.`]))
})

test('live text that waits when the runner closes is saved, hidden the same way as the full text', UNIX, async t => {
  const { backend, commands, dir, home, start } = await setup(t)
  commands.claude = fakeAgent(dir, 'pieces', AGENT)
  const { runner } = start()
  const said = FULL.slice(0, THIRDS[1])
  const run = backend.queueRun({ folder: 'closing', streams: STREAMS, prompt: JSON.stringify({ lines: textBlock(0, [said.slice(0, 5), said.slice(5)]), wait: true }) })
  await backend.until(() => joined(backend.events(run.id)).length === 1, 10000, 'the live text')
  await runner.close()
  const events = new Map([...backend.events(run.id), ...home.readState().runs[run.id].pending].map(sent => [sent.seq, sent]))
  assert.deepEqual(joined([...events.values()].sort((a, b) => a.seq - b.seq)), [redact(said)])
})

test('a model name that a run can’t use is shown without a part of a stored value', async t => {
  const { backend, config, start } = await setup(t)
  start()
  const run = backend.queueRun({ folder: 'model', model: `${'x'.repeat(20)} ${config.token}` })
  await backend.settled(run.id)
  const { error } = backend.events(run.id).at(-1)
  assert.match(error, /is not a model name/)
  assert.ok(!error.includes(config.token.slice(0, 8)))
})
