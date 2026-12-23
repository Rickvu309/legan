import assert from 'node:assert/strict'
import test from 'node:test'
import { smoke } from '../smoke.mjs'
import { followLinks } from '../verify/live.mjs'
import { readMove } from './release/address.mjs'
import { startPlatform } from './release/harness.mjs'

const VERSION = '0123456789abcdef0123456789abcdef01234567'
const failures = results => Object.fromEntries(results.filter(r => !r.ok).map(r => [r.name, r.detail]))

test('two addresses: both are checked, the new one may be missing only while the move is off, and no installer or api path may redirect', async t => {
  const platform = await startPlatform({ site: { commit: VERSION, dirty: false }, backend: VERSION })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const look = extra => smoke({ site, task, factory, version: VERSION, siteVersion: VERSION, ...extra })
  assert.deepEqual(failures(await look()), {})
  state.accepts = [site]
  const off = await look()
  assert.deepEqual(failures(off), {})
  assert.match(off.find(r => r.note).detail, /nobody can save there\. Set TASK_ORIGIN=.*Nobody is sent to/)
  assert.match(off.find(r => r.name === 'factory saves').detail, /Set FACTORY_ORIGIN=.*Nobody is sent to .* before the split$/)
  state.move = 'on'
  assert.deepEqual(Object.keys(failures(await look())), ['task saves'])
  assert.match(failures(await look({ move: 'back' })).move, /the move is on, expected back/)
  state.accepts = null
  for (const path of ['/api', '/install.sh', '/install.ps1', '/runner/manifest.json', '/version.json']) {
    state.redirects = [path]
    const all = failures(await look({ siteVersion: null }))
    assert.match(all['site redirects'], new RegExp(`${path.replaceAll('.', '\\.')} answered 302`))
    assert.match(all['task redirects'], /must never redirect/)
    assert.match(all['factory redirects'], /must never redirect/)
  }
  state.redirects = []
  state.move = 'back'
  assert.deepEqual(failures(await look({ move: 'back' })), {})
  state.move = 'split'
  assert.deepEqual(failures(await look({ move: 'split' })), {})
  assert.match(failures(await look({ move: 'on' })).move, /the split is on.*expected on/)
  state.accepts = [site, task]
  assert.deepEqual(Object.keys(failures(await look())), ['factory saves'])
  state.accepts = null
  state.factoryUp = false
  assert.ok(Object.keys(failures(await look())).includes('factory page'))
  state.move = 'on'
  assert.deepEqual(failures(await look()), {})
  assert.ok(Object.keys(failures(await look({ needFactory: true }))).includes('factory page'))
  state.factoryUp = true
  state.move = 'back'
  state.framedBy = '*'
  assert.match(failures(await look())['kept page'], /may be framed by \*, expected only/)
  state.framedBy = null
  state.mixed = true
  assert.match(failures(await look()).move, /changing/)
})

test('old links end on the same page in both states, and a wrong target or a redirected installer fails', async t => {
  const platform = await startPlatform({ site: { commit: 'a'.repeat(40) }, backend: 'a'.repeat(40) })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const wrong = steps => steps.filter(step => !step.ok).map(step => step.step)
  assert.deepEqual(wrong(await followLinks({ site, task, move: 'never' })), [])
  assert.equal(wrong(await followLinks({ site, task, move: 'on' })).length, 3)
  state.move = 'on'
  assert.deepEqual(wrong(await followLinks({ site, task, move: 'on' })), [])
  assert.equal(wrong(await followLinks({ site, task: site, move: 'on' })).length, 3)
  state.redirects = ['/install.sh', '/api/health']
  assert.equal(wrong(await followLinks({ site, task, move: 'on' })).length, 4)
})

test('every state is read from the live answers, every switch half done is called changing, and a new address that is down leaves the state readable', async t => {
  const platform = await startPlatform({ site: { commit: 'a'.repeat(40) }, backend: 'a'.repeat(40), mixedAnswers: Infinity })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const states = ['never', 'on', 'split', 'back']
  for (const up of [{}, { taskUp: false }, { factoryUp: false }, { taskUp: false, factoryUp: false }]) {
    for (const move of states) {
      Object.assign(state, { move, taskUp: true, factoryUp: true, ...up })
      assert.equal((await readMove(site, task, { factory })).state, move, `${move}, ${JSON.stringify(up)}`)
    }
  }
  Object.assign(state, { taskUp: true, factoryUp: true })
  for (const from of states) {
    for (const to of states.filter(one => one !== from)) {
      Object.assign(state, { move: from, next: to, mixed: true, answers: 0 })
      assert.equal((await readMove(site, task, { factory })).state, 'changing', `${from} to ${to}`)
    }
  }
})

test('split: every old link ends at the address of its app, from any address, and signing in stays', async t => {
  const platform = await startPlatform({ site: { commit: 'a'.repeat(40) }, backend: 'a'.repeat(40) })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const wrong = async () => (await followLinks({ site, task, factory, move: 'split' })).filter(step => !step.ok).length
  state.move = 'split'
  assert.equal(await wrong(), 0)
  state.redirects = ['/install.sh']
  assert.equal(await wrong(), 3)
  state.redirects = []
  for (const move of ['on', 'never']) {
    state.move = move
    assert.ok(await wrong() >= 3, move)
  }
})
