import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Unreachable, createApi } from '../api.mjs'
import { createHubRequests } from '../hub-requests.mjs'
import { eventually, setup as runnerSetup } from './harness.mjs'

const done = { ok: true, state: 'on', reason: null, lines: [] }

function setup({ asked = {}, answers = [], ...more } = {}) {
  const [said, did, logged] = [[], [], []]
  const api = {
    hub: {
      requests: {
        async start({ request }) {
          if (!asked[request]) throw new Refused(409, 'hub_request_over', 'Over.')
          return { action: asked[request] }
        },
        async answer(json) {
          said.push(json)
          const failing = answers.shift()
          if (failing) throw failing
        },
      },
    },
  }
  const act = name => async () => { did.push(name); return done }
  const change = async action => { did.push(action); return done }
  const requests = createHubRequests({ change, api, log: line => logged.push(line), platform: 'linux', retryMs: [1], actions: () => ({ on: act('on'), off: act('off'), restart: act('restart') }), ...more })
  return { requests, said, did, logged }
}

test('each word from the list does its own action once, and the answer says how it went', async () => {
  const { requests, said, did } = setup({ asked: { a: 'hub_on', b: 'hub_off', c: 'hub_restart' } })
  for (const request of ['a', 'b', 'c']) await requests.take({ request })
  assert.deepEqual(did, ['on', 'off', 'restart'])
  assert.deepEqual(said, ['a', 'b', 'c'].map(request => ({ request, done: true })))
  assert.deepEqual(requests.working(), [])
})

test('a change that keeps the computer on goes to the settings, never to the hub', async () => {
  const { requests, said, did } = setup({ asked: { a: 'keep_awake', b: 'start_after_restart' }, actions: () => assert.fail('the hub') })
  for (const request of ['a', 'b']) await requests.take({ request })
  assert.deepEqual([did, said], [['keep_awake', 'start_after_restart'], [{ request: 'a', done: true }, { request: 'b', done: true }]])
})

test('a word that isn’t on the list does nothing and says so, also one that looks like a command or a name in every object', async () => {
  const words = ['hub_sleep', 'on', 'constructor', '__proto__', 'hub_on; id', '/bin/sh']
  const { requests, said, did, logged } = setup({ asked: Object.fromEntries(words.map((word, at) => [`r${at}`, word])) })
  for (const at of words.keys()) await requests.take({ request: `r${at}` })
  assert.deepEqual(did, [])
  assert.deepEqual(said, words.map((_, at) => ({ request: `r${at}`, failed: 'not_known' })))
  assert.ok(!logged.join('\n').includes('/bin/sh'))
})

test('a request that Legan no longer gives out does nothing', async () => {
  const { requests, said, did } = setup()
  await assert.rejects(requests.take({ request: 'gone' }), { code: 'hub_request_over' })
  assert.deepEqual([said, did, requests.working()], [[], [], []])
})

test('one action runs at a time, the same request runs once, and another one hears that the computer is busy', async () => {
  const { promise, resolve } = Promise.withResolvers()
  let began = 0
  const slow = { async on() { began++; await promise; return done }, off: () => assert.fail('two at once') }
  const { requests, said } = setup({ asked: { a: 'hub_on', b: 'hub_off' }, actions: () => slow })
  const first = requests.take({ request: 'a' })
  await sleep(1)
  await requests.take({ request: 'a' })
  assert.deepEqual(requests.working(), ['a'])
  await requests.take({ request: 'b' })
  assert.deepEqual(said, [{ request: 'b', failed: 'busy' }])
  resolve()
  await first
  assert.deepEqual([began, said.at(-1), requests.working()], [1, { request: 'a', done: true }, []])
})

test('the answer is sent again until Legan can be reached, and the action isn’t done twice', async () => {
  const { requests, said, did } = setup({ asked: { a: 'hub_off' }, answers: [new Unreachable('down'), new Unreachable('down', 503)] })
  await requests.take({ request: 'a' })
  assert.deepEqual([did, said.length], [['off'], 3])
  const over = setup({ asked: { a: 'hub_off' }, answers: [new Refused(409, 'hub_request_over', 'Over.')] })
  await assert.rejects(over.requests.take({ request: 'a' }), { code: 'hub_request_over' })
  assert.deepEqual([over.said.length, over.requests.working()], [1, []])
})

test('the reason goes to Legan as a word only, and an unforeseen error is “failed”', async () => {
  const refuses = { on: async () => ({ ok: false, reason: 'port_taken', lines: ['The hub waits at 100.64.0.9.'] }), off: async () => { throw new Error('odd') } }
  const { requests, said, logged } = setup({ asked: { a: 'hub_on', b: 'hub_off' }, actions: () => refuses })
  for (const request of ['a', 'b']) await requests.take({ request })
  assert.deepEqual(said, [{ request: 'a', failed: 'port_taken' }, { request: 'b', failed: 'failed' }])
  assert.ok(!logged.join('\n').includes('100.64'))
  const windows = setup({ asked: { a: 'hub_on' }, platform: 'win32' })
  await windows.requests.take({ request: 'a' })
  assert.deepEqual([windows.said, windows.did], [[{ request: 'a', failed: 'windows' }], []])
})

test('what the last runner left is finished once and answered, and another request waits its turn', async () => {
  const { promise, resolve } = Promise.withResolvers()
  let left = { request: 'a', action: 'hub_restart' }
  const finished = []
  const hub = { async finish(one) { finished.push(one.request); await promise; left = null; return done }, off: () => assert.fail('two at once') }
  const { requests, said } = setup({ asked: { b: 'hub_off' }, actions: () => hub, unfinished: () => left })
  const first = requests.resume()
  assert.deepEqual(requests.working(), ['a'])
  await requests.take({ request: 'b' })
  resolve()
  await first
  await requests.resume()
  assert.deepEqual([finished, said, requests.working()], [['a'], [{ request: 'b', failed: 'busy' }, { request: 'a', done: true }], []])
})

test('a runner that works on a request says which, and isn’t free for an update until it has ended', async t => {
  const { promise, resolve, reject } = Promise.withResolvers()
  promise.catch(() => {})
  const ctx = await runnerSetup(t)
  const real = createApi(ctx.config)
  let given = false
  const api = {
    ...real,
    async poll(...asked) {
      const answer = await real.poll(...asked)
      if (given) return answer
      given = true
      return { ...answer, commands: [...answer.commands, { type: 'hub_request', request: 'hrq_1' }] }
    },
    hub: { ...real.hub, requests: { start: () => promise, answer: async () => {} } },
  }
  const { runner } = ctx.start({ api })
  t.after(() => resolve({ action: 'hub_sleep' }))
  const machine = () => ctx.backend.machines.get(ctx.config.machineId)
  await eventually(() => machine().checking?.includes('hrq_1'), 'the request in the poll')
  assert.deepEqual(runner.busy(), ['a change of the hub that was asked for in Legan'])
  reject(new Refused(409, 'hub_request_over', 'Over.'))
  await eventually(() => !machine().checking?.length, 'a poll without the request')
  assert.deepEqual(runner.busy(), [])
})

test('a sign-in to Tailscale is begun and answered at once, also while the hub is changing, and Windows begins none', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const begun = []
  const signIn = { begin: async request => { begun.push(request) }, going: () => begun.length > 0 }
  const more = { asked: { a: 'hub_on', b: 'tailscale_sign_in' }, signIn, actions: () => ({ on: async () => { await promise; return done } }) }
  const { requests, said } = setup(more)
  const first = requests.take({ request: 'a' })
  await requests.take({ request: 'b' })
  assert.deepEqual([begun, said, requests.signingIn()], [['b'], [{ request: 'b', done: true }], true])
  resolve()
  await first
  const windows = setup({ ...more, platform: 'win32' })
  await windows.requests.take({ request: 'b' })
  assert.deepEqual([begun.length, windows.said], [1, [{ request: 'b', failed: 'windows' }]])
})
