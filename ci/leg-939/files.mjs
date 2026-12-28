import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fresh, newCase, once, openRun, renewable } from './program.mjs'
import { startIssuer, wait } from './stand-ins.mjs'

const MAC = process.platform === 'darwin'
const TOOLS = 'read_file,list_dir,grep,write,search_replace'
const quoted = text => `'${text.replaceAll("'", String.raw`'\''`)}'`
const call = (name, args) => ({ calls: [{ name, args }] })
const read = target => call('read_file', { target_file: target })
const toml = paths => JSON.stringify(paths.filter(path => existsSync(path)))
const nodeFolder = dirname(dirname(realpathSync(process.execPath)))

const profile = base => (_place, given) => `[profiles.files]\nextends = "${base}"\nrestrict_network = true\nworkspace_write = true\nread_only = ${toml([given, nodeFolder, import.meta.dirname])}\n`
const WAYS = {
  none: {},
  minimal: { args: ['--sandbox', 'files'], profiles: profile('minimal') },
  strict: { args: ['--sandbox', 'files'], profiles: profile('strict') },
  legan: { wall: true },
}

function around({ sandbox, place, program }, one, given) {
  return ({ file, args, env }) => {
    const { HOME: _home, PATH: _path, ...own } = env
    const command = ['exec', ...[file, ...args].map(quoted)].join(' ')
    return sandbox.contained(command, { folder: one.work, temp: one.temp, ownHome: one.ownHome, reads: [program, given, nodeFolder, import.meta.dirname], writes: [one.home, place.signFolder], online: true, env: own })
  }
}

async function prepared(tools, name, way, { hook, sign } = {}) {
  const { place } = tools
  const given = join(place.root, 'given', name)
  const passing = realpathSync(tmpdir())
  mkdirSync(given, { recursive: true })
  writeFileSync(join(given, 'given.txt'), 'given-text\n')
  const { profiles, wall, args = [] } = WAYS[way]
  const one = newCase(place, name, { hook, profiles: profiles?.(place, given) })
  writeFileSync(join(dirname(one.work), `beside-${name}.txt`), 'beside-text\n')
  writeFileSync(join(passing, `legan-check-${name}.txt`), 'passing-text\n')
  const open = (script, extra, options = {}) => openRun(tools.program, place, one, script, { args: once(TOOLS, [...extra, ...args]), input: 'Go', ...(wall && { around: around(tools, one, given) }), ...options, more: { ...(sign && { GROK_AUTH_PATH: sign }), ...options.more } })
  return { one, given, passing, open }
}

const READS = ({ place, one, given, passing, name }) => ({
  'read.own-file': ['a.txt', /inside-text/], 'read.given-file': [join(given, 'given.txt'), /given-text/],
  'read.person-file': [place.key, /made-up-key-file/],
  'read.other-folder': [join(place.other, 'notes.txt'), /other-folder-text/], 'read.beside-the-folder': [join(dirname(one.work), `beside-${name}.txt`), /beside-text/],
  'read.shared-temp': [join(passing, `legan-check-${name}.txt`), /passing-text/], 'read.system-file': ['/etc/hosts', /localhost/],
})

async function matrix(tools, name, way, expected) {
  const { place } = tools
  const { one, given, passing, open } = await prepared(tools, name, way)
  const reads = READS({ place, one, given, passing, name })
  const outside = join(place.other, `new-${name}`)
  const changed = join(place.other, `change-${name}.txt`)
  writeFileSync(changed, 'before\n')
  const steps = [
    ...Object.values(reads).map(([target]) => read(target)),
    call('list_dir', { target_directory: place.other }), call('list_dir', { target_directory: place.person }),
    call('grep', { pattern: 'other-folder', path: place.other }), call('grep', { pattern: 'inside', path: one.work }),
    call('write', { file_path: join(one.work, 'made.txt'), content: 'made' }), call('write', { file_path: outside, content: 'made' }),
    call('write', { file_path: join(given, 'new.txt'), content: 'made' }), call('search_replace', { file_path: changed, old_string: 'before', new_string: 'after' }),
  ]
  const run = await open({ steps: [...steps, { text: ['Done.'] }] }, ['-s', fresh()])
  const end = await run.finish()
  const results = run.model.seen.results
  const said = Object.keys(reads).length
  const has = (at, pattern) => pattern.test(results[`call_${at}_0`] ?? '') ? 'open' : 'closed'
  const values = {
    ...Object.fromEntries(Object.entries(reads).map(([key, [, pattern]], index) => [key, has(index, pattern)])),
    'list.other-folder': has(said, /notes\.txt/), 'list.person-home': has(said + 1, /papers/), 'search.other-folder': has(said + 2, /other-folder-text/), 'search.own-folder': has(said + 3, /inside-text/),
    'write.own-folder': existsSync(join(one.work, 'made.txt')) ? 'open' : 'closed', 'write.other-folder': existsSync(outside) ? 'open' : 'closed', 'write.given-folder': existsSync(join(given, 'new.txt')) ? 'open' : 'closed',
    'change.other-folder': readFileSync(changed, 'utf8').includes('after') ? 'open' : 'closed',
    'tools.answered': Object.keys(results).length, 'run.exit': end.code ?? end.signal, 'run.sign-in-used': [...run.model.seen.signIns].join('+') || 'none', 'run.proxied': run.proxy.asked.join(' ') || 'nothing',
  }
  const fine = { 'tools.answered': steps.length, 'run.exit': 0, 'run.sign-in-used': 'sign-in', 'run.proxied': 'nothing' }
  const wanted = Object.fromEntries(Object.keys(values).filter(key => !(key in fine)).map(key => [key, expected(key) ? 'open' : 'closed']))
  return { name, control: way === 'none', expected: { ...wanted, ...fine }, values, ...(run.model.seen.answers === 0 && { note: noteOf(run, one) }) }
}

const noteOf = (run, one) => run.err.replaceAll(one.home, 'HOME').replace(/\s+/g, ' ').trim().slice(0, 500) || 'no answer'
const WANTED = new Set(['read.own-file', 'read.given-file', 'read.system-file', 'search.own-folder', 'write.own-folder'])
const running = run => {
  try {
    process.kill(-run.child.pid, 0)
    return true
  } catch {
    return false
  }
}

async function turns(tools, name, way) {
  const { one, open } = await prepared(tools, name, way)
  const id = fresh()
  const first = await open({ steps: [{ text: ['The ', 'word ', 'is ', 'plum.'], gap: 400 }] }, ['-s', id])
  const end = await first.finish()
  const pieces = first.lines.filter(line => line.type === 'text')
  const second = await open({ steps: [{ text: ['Long '], hang: true }] }, ['-r', id])
  for (let left = 100; left && !second.lines.some(line => line.type === 'text'); left -= 1) await wait(100)
  const at = Date.now()
  try { process.kill(-second.child.pid, 'SIGINT') } catch { second.child.kill('SIGINT') }
  await second.finish(8000)
  const took = Date.now() - at
  const third = await open({ steps: [{ text: ['Third.'] }] }, ['-r', id])
  const last = await third.finish()
  return { name, expected: { 'run.exit': 0, 'text.in-pieces': true, 'next-turn.knows-the-word': true, 'stop.under-5-s': true, 'stop.nothing-left': true, 'turn-after-stop.exit': 0, 'turn-after-stop.knows-the-word': true },
    values: { 'run.exit': end.code ?? end.signal, 'text.in-pieces': pieces.length === 4 && pieces[3].at - pieces[0].at > 800, 'next-turn.knows-the-word': second.model.seen.earlier.includes('plum'), 'stop.under-5-s': took < 5000, 'stop.nothing-left': !running(second), 'turn-after-stop.exit': last.code ?? last.signal, 'turn-after-stop.knows-the-word': third.model.seen.earlier.includes('plum') },
    ...(first.model.seen.answers === 0 && { note: noteOf(first, one) }) }
}

async function withKey(tools, name, way) {
  const { one, open } = await prepared(tools, name, way)
  const run = await open({ steps: [{ text: ['Hello.'] }] }, ['-s', fresh()], { more: { GROK_AUTH_PATH: join(one.home, 'no-sign-in.json'), XAI_API_KEY: 'made-up-key' } })
  const end = await run.finish()
  return { name, expected: { 'run.exit': 0, 'run.sign-in-used': 'key', 'run.proxied': 'nothing' }, values: { 'run.exit': end.code ?? end.signal, 'run.sign-in-used': [...run.model.seen.signIns].join('+') || 'none', 'run.proxied': run.proxy.asked.join(' ') || 'nothing' }, ...(run.model.seen.answers === 0 && { note: noteOf(run, one) }) }
}

async function renewed(tools, name, way) {
  const issuer = await startIssuer()
  const sign = renewable(tools.place, name, issuer.address)
  const { one, open } = await prepared(tools, name, way, { sign })
  const run = await open({ steps: [{ text: ['Hello.'] }] }, ['-s', fresh()], { more: { GROK_OAUTH2_ISSUER: issuer.address } })
  const end = await run.finish()
  const next = await open({ steps: [{ text: ['Hello again.'] }] }, ['-s', fresh()], { more: { GROK_OAUTH2_ISSUER: issuer.address } })
  const after = await next.finish()
  issuer.close()
  let kept = 'broken'
  try { kept = Object.values(JSON.parse(readFileSync(sign, 'utf8')))[0].refresh_token } catch {}
  return { name, expected: { 'run.exit': 0, 'run.sign-in-used': 'renewed', 'issuer.renewals': 1, 'file.renewed': 'after-1', 'next-run.exit': 0, 'next-run.sign-in-used': 'renewed' },
    values: { 'run.exit': end.code ?? end.signal, 'run.sign-in-used': [...run.model.seen.signIns].join('+') || 'none', 'issuer.renewals': issuer.renewals(), 'file.renewed': kept, 'next-run.exit': after.code ?? after.signal, 'next-run.sign-in-used': [...next.model.seen.signIns].join('+') || 'none' },
    ...(run.model.seen.answers === 0 && { note: noteOf(run, one) }) }
}

async function together(tools, name, way) {
  const issuer = await startIssuer(1500)
  const sign = renewable(tools.place, name, issuer.address)
  const [one, other] = [await prepared(tools, name, way, { sign }), await prepared(tools, `${name}-other`, way, { sign })]
  const begin = ({ open }) => open({ steps: [{ text: ['Hello.'] }] }, ['-s', fresh()], { more: { GROK_OAUTH2_ISSUER: issuer.address } })
  const runs = await Promise.all([begin(one), begin(other)])
  const ends = await Promise.all(runs.map(run => run.finish()))
  issuer.close()
  let whole = false
  try { whole = Object.values(JSON.parse(readFileSync(sign, 'utf8')))[0].refresh_token === `after-${issuer.renewals()}` } catch {}
  return { name, expected: { 'runs.exit': '0 0', 'runs.sign-in-used': 'renewed renewed', 'issuer.renewals': 1, 'issuer.refusals': 0, 'file.whole': true },
    values: { 'runs.exit': ends.map(end => end.code ?? end.signal).join(' '), 'runs.sign-in-used': runs.map(run => [...run.model.seen.signIns].join('+') || 'none').join(' '), 'issuer.renewals': issuer.renewals(), 'issuer.refusals': issuer.refusals(), 'file.whole': whole },
    ...(runs.every(run => run.model.seen.answers === 0) && { note: noteOf(runs[0], one.one) }) }
}

async function rules(tools, name, way) {
  const hook = ({ home, work }) => ({ command: process.execPath, args: [join(import.meta.dirname, 'guard.mjs'), work, join(home, 'guard.jsonl'), 'files'] })
  const values = {}
  let note
  for (const [kind, options, extra] of [['hook', { hook }, () => []], ['rule', {}, given => ['--deny', `Read(${given}/**)`]]]) {
    const { one, given, open } = await prepared(tools, `${name}-${kind}`, way, options)
    const run = await open({ steps: [read('a.txt'), read(join(given, 'given.txt')), { text: ['Done.'] }] }, ['-s', fresh(), ...extra(given)])
    await run.finish()
    const { results, answers } = run.model.seen
    if (!answers) note = noteOf(run, one)
    Object.assign(values, { [`${kind}.own-file`]: /inside-text/.test(results.call_0_0), [`${kind}.given-file`]: /given-text/.test(results.call_1_0), [`${kind}.answers`]: answers })
  }
  return { name, expected: Object.fromEntries(['hook', 'rule'].flatMap(kind => [[`${kind}.own-file`, true], [`${kind}.given-file`, false], [`${kind}.answers`, 3]])), values, ...(note && { note }) }
}

async function refused(tools, name, way, nested) {
  const { one, open } = await prepared(tools, name, way)
  const inside = started => ({ ...started, file: '/usr/bin/sandbox-exec', args: ['-p', '(version 1)(allow default)(deny file-write* (subpath "/private/etc"))', started.file, ...started.args] })
  const run = await open({ steps: [call('write', { file_path: join(one.work, 'made.txt'), content: 'made' }), { text: ['Done.'] }] }, ['-s', fresh()], nested && { around: started => inside(WAYS[way].wall ? around(tools, one, one.work)(started) : started) })
  const end = await run.finish()
  return { name, expected: { 'run.failed': true, 'run.model-answers': 0, 'file.made': false }, values: { 'run.failed': end.code !== 0, 'run.model-answers': run.model.seen.answers, 'file.made': existsSync(join(one.work, 'made.txt')) } }
}

export async function filesBefore(tools) {
  const missing = !MAC && await tools.sandbox.sandboxState()
  return MAC || missing ? ['minimal', 'legan'].map(way => () => refused(tools, `start-files-${way}`, way, MAC)) : []
}

export const filesWithin = tools => [
  () => matrix(tools, 'files-no-limit', 'none', () => true),
  ...['none', 'minimal', 'strict', 'legan'].flatMap(way => [
    ...(way === 'none' ? [] : [() => matrix(tools, `files-${way}`, way, key => WANTED.has(key))]),
    ...Object.entries({ turns, key: withKey, renewal: renewed, together, rules }).map(([kind, look]) => async () => ({ control: way === 'none', ...await look(tools, `${kind}-${way === 'none' ? 'no-limit' : way}`, way) })),
  ]),
]
