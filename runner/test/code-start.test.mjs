import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { LeaseLost, Refused, Revoked, Unreachable } from '../api.mjs'
import { findCode, startAsked } from '../code-start.mjs'
import { KNOWN, ProxyFailure } from '../proxy-wire.mjs'
import { step } from '../work.mjs'
import { commit, repository, run } from './git-fixture.mjs'

const dir = mkdtempSync(join(tmpdir(), 'legan-code-start-'))
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
const { folder, first } = repository(dir)
const repo = { key: 'git.example.com/acme/app', path: folder }
const CODE = { attempt: 1, commit: 'a'.repeat(40), branch: 'legan/wo-1-attempt-1-abcdef', computer: 'Laptop', other: true, prompt: 'the code is here' }

async function start({ againMs = 0, showMs, getCode = async () => {}, askCode = async () => ({ grant: 'g' }), code = CODE, at = folder, signal = new AbortController().signal } = {}) {
  const events = []
  const lines = []
  const got = []
  const context = { signal, log: line => lines.push(line), emit: event => events.push(event), secrets: ['QZQZQZQZQZQZ'], askCode, getCode: async options => { got.push(options); return getCode(options) } }
  const from = await findCode(code, { repo: { ...repo, path: at }, dir, tip: async () => first, context, step, keep: finish => finish(), againMs, showMs })
  return { from, events, lines, got, said: events.filter(({ type }) => type === 'code') }
}

const fails = error => ({ getCode: async () => { throw error } })
const inSource = ['code.mjs', 'code-get.mjs', 'code-host.mjs', 'code-keep.mjs', 'proxy.mjs', 'proxy-grant.mjs', 'proxy-tree.mjs'].flatMap(file => [...readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').matchAll(/new ProxyFailure\('([a-z_]+)'/g)].map(([, reason]) => reason))
const REASONS = [...new Set([...KNOWN, ...inSource])]

test('no reason for which the code doesn’t come fails the build: it starts from the report and says which reason it was', async () => {
  for (const reason of ['disk_full', 'base_missing', 'shallow_locked', 'timed_out', 'commit_missing', 'commit_gone', 'repo_missing']) assert.ok(REASONS.includes(reason), reason)
  for (const reason of [...REASONS, 'a_reason_of_next_year']) {
    const { from, said, events, lines } = await start(fails(new ProxyFailure(reason, 'It did not work.')))
    assert.deepEqual([from, said], [null, [{ type: 'code', how: 'summary', why: reason }]], reason)
    assert.equal(events.find(({ type }) => type === 'stepDone').ok, false)
    assert.match(lines.join('\n'), new RegExp(`${reason}.*It did not work`))
  }
})

test('a failure without a reason, or with one that is no word, is unknown and starts from the report too', async () => {
  for (const error of [new Error('EIO'), new TypeError('x'), new ProxyFailure('Two words', 'x'), new ProxyFailure('x'.repeat(40), 'x'), new ProxyFailure(undefined, 'x')]) {
    const { from, said } = await start(fails(error))
    assert.deepEqual([from, said], [null, [{ type: 'code', how: 'summary', why: 'unknown' }]], error.message)
  }
})

test('a permission that Legan refuses or can’t give is a reason like the others', async () => {
  for (const [error, why] of [[new Refused(403, 'proxy_off', 'Off.'), 'proxy_off'], [new Refused(404, undefined, 'No.'), 'grant_refused'], [new Unreachable('No answer.'), 'legan_unreachable'], [Object.assign(new ProxyFailure('grant_refused', 'No answer.'), { unheard: true }), 'legan_unreachable']]) {
    const { from, said, got } = await start({ askCode: async () => { throw error } })
    assert.deepEqual([from, said, got.length], [null, [{ type: 'code', how: 'summary', why }], 0])
  }
})

test('Legan’s answer that the code should be here makes it gone only when Git could read the list here', async () => {
  const askCode = async () => { throw new Refused(403, 'commit_missing', 'Gone.') }
  assert.equal((await start({ askCode })).said[0].why, 'commit_gone')
  assert.equal((await start({ askCode, at: join(dir, 'nowhere') })).said[0].why, 'commit_missing')
  assert.equal((await start(fails(new ProxyFailure('commit_missing', 'An older Legan says this.')))).said[0].why, 'commit_missing')
})

test('a busy computer is asked once more with a new permission, and not a third time', async () => {
  for (const busy of [1, 2]) {
    let grants = 0
    let left = busy
    const { from, got, said } = await start({ askCode: async () => ({ grant: `g${++grants}` }), getCode: async () => { if (left-- > 0) throw new ProxyFailure('proxy_busy', 'Busy.') } })
    assert.deepEqual(got.map(({ code }) => code.grant), ['g1', 'g2'])
    assert.deepEqual([from, said[0].how, said[0].why], busy === 1 ? [CODE.commit, 'commit', undefined] : [null, 'summary', 'proxy_busy'])
  }
})

test('only a busy computer is asked again, after a wait', async () => {
  const other = await start(fails(new ProxyFailure('proxy_cut', 'Cut.')))
  assert.equal(other.got.length, 1)
  const began = performance.now()
  assert.equal((await start({ againMs: 400, ...fails(new ProxyFailure('proxy_busy', 'Busy.')) })).got.length, 2)
  assert.ok(performance.now() - began >= 390)
})

test('the step shows how much has arrived, and ends with the size alone', async () => {
  const MB = 1024 * 1024
  const details = async options => (await start(options)).events.flatMap(({ type, detail }) => type === 'step' && detail ? [detail] : [])
  const bring = async ({ onBytes }) => { onBytes(MB); onBytes(9 * MB) }
  assert.deepEqual(await details({ showMs: 0, getCode: bring }), ['1.0 MB so far', '9.0 MB so far', '9.0 MB'])
  assert.deepEqual(await details({ getCode: bring }), [])
})

test('a stopped run, a lost lease and a removed computer end the step, and nothing is said about a start', async () => {
  for (const error of [new LeaseLost('gone'), new Revoked('removed')]) await assert.rejects(start({ askCode: async () => { throw error } }), thrown => thrown === error)
  const stop = new AbortController()
  await assert.rejects(start({ signal: stop.signal, getCode: async () => { stop.abort(new Error('stopped by the person')); throw new ProxyFailure('proxy_cut', 'x') } }), /stopped by the person/)
})

test('a commit that a build made here is used at once, and one that only lies here or isn’t whole is got again', async () => {
  const head = commit(folder, { 'a.txt': 'a\n' }, 'Fix')
  const loose = await start({ code: { ...CODE, commit: head } })
  assert.deepEqual([loose.got.length, loose.said[0].from], [1, 'computer'])
  run(folder, 'update-ref', `refs/heads/${CODE.branch}`, head)
  run(folder, 'update-ref', `refs/${CODE.branch}`, head)
  const named = await start({ code: { ...CODE, commit: head } })
  assert.deepEqual([named.from, named.got.length, named.said, named.events.length], [head, 0, [{ type: 'code', how: 'commit', from: 'here' }], 1])
  for (const lost of ['^{tree}', ':a.txt']) {
    const id = run(folder, 'rev-parse', `${head}${lost}`)
    const file = join(folder, '.git/objects', id.slice(0, 2), id.slice(2))
    const bytes = readFileSync(file)
    rmSync(file, { force: true })
    const broken = await start({ code: { ...CODE, commit: head } })
    assert.deepEqual([broken.got.length, broken.said[0].from], [1, 'computer'], lost)
    writeFileSync(file, bytes)
  }
})

test('a saved key is in no line about a start that failed', async () => {
  const { lines } = await start(fails(new ProxyFailure('proxy_cut', 'It said QZQZQZQZQZQZ.', { cause: new Error('and QZQZQZQZQZQZ') })))
  assert.doesNotMatch(lines.join('\n'), /QZ/)
})

test('each start has the instruction that fits it, and a job without code or with a broken one stays as it was', () => {
  const both = job => { const { code, prompt } = startAsked(job, 'main'); return [!!code, prompt('x'), prompt(null)] }
  assert.deepEqual(both({ from: null, code: CODE }), [true, 'the code is here', 'main'])
  assert.deepEqual(both({ from: 'x', code: { ...CODE, prompt: 'the report' } }), [true, 'main', 'the report'])
  for (const code of [undefined, null, {}, { ...CODE, commit: '--upload-pack=x' }, { ...CODE, attempt: 0 }, { ...CODE, prompt: '' }]) assert.deepEqual(both({ from: null, code }), [false, 'main', 'main'])
})
