import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createWire } from '../proxy-wire.mjs'
import { UNIX, builder } from './builder.mjs'
import { saying } from './fake-agents.mjs'
import { eventually, setup } from './harness.mjs'

const said = { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: 'Here is the answer.' } }
const completed = { type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 2 } }
const trouble = message => ({ type: 'error', message })
const turnFailed = message => ({ type: 'turn.failed', error: { message } })

async function starting(t, options) {
  const ctx = await setup(t, options)
  const started = ctx.start()
  await ctx.backend.until(() => ctx.backend.machines.get(ctx.config.machineId).accounts, 30000, 'the first check')
  const last = async (agent, lines, more) => {
    const run = ctx.backend.queueRun({ agent, prompt: saying(lines, more) })
    await ctx.backend.settled(run.id)
    const { seq: _seq, ...event } = ctx.backend.events(run.id).at(-1)
    return event
  }
  return { ...ctx, ...started, last }
}

test('a Codex run that recovers from an error it tried again is done, and only the end of the turn or of the program fails it', async t => {
  const { last } = await starting(t)
  const recovered = await last('codex', [trouble('Reconnecting... 1/5'), trouble('Reconnecting... 2/5'), said, completed])
  assert.deepEqual([recovered.type, recovered.text], ['done', 'Here is the answer.'])
  assert.deepEqual(await last('codex', [trouble('Reconnecting... 1/5'), turnFailed('The model is overloaded.')], { code: 1 }), { type: 'failed', error: 'The model is overloaded.' })
  assert.deepEqual(await last('codex', [trouble('Reconnecting... 1/5'), trouble('The stream closed.')], { code: 1, stderr: 'a warning\n' }), { type: 'failed', error: 'The stream closed.' })
  assert.deepEqual(await last('codex', [], { code: 1, stderr: 'It fell over.\n' }), { type: 'failed', error: 'It fell over.' })
})

const HOUR = 60 * 60
const inHours = hours => Math.floor(Date.now() / 1000) + hours * HOUR
const iso = seconds => new Date(seconds * 1000).toISOString()
const OWN_WORDS = 'Claude AI usage limit reached.'
const limitEvent = info => ({ type: 'rate_limit_event', rate_limit_info: info, session_id: 's' })
const begun = { type: 'system', subtype: 'init', session_id: 's', model: 'haiku' }
const refusedByProvider = { type: 'assistant', error: 'rate_limit', message: { model: '<synthetic>', content: [{ type: 'text', text: OWN_WORDS }] } }
const errored = { type: 'result', subtype: 'success', is_error: true, result: OWN_WORDS }
const finished = { type: 'result', subtype: 'success', is_error: false, result: 'Done.' }

test('a Claude Code run that ends as an error while its last event says rejected is at the plan’s limit, and nothing else is', async t => {
  const { last } = await starting(t)
  const resetsAt = inHours(3)
  const rejected = limitEvent({ status: 'rejected', rateLimitType: 'five_hour', resetsAt })
  const own = { type: 'failed', error: OWN_WORDS }
  const atLimit = { ...own, reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: iso(resetsAt) } }
  assert.deepEqual(await last('claude', [begun, limitEvent({ status: 'allowed' }), rejected, refusedByProvider, errored], { code: 1 }), atLimit)
  assert.deepEqual(await last('claude', [begun, rejected], { code: 1, stderr: `${OWN_WORDS}\n` }), atLimit, 'a program that dies without a result')
  assert.deepEqual(await last('claude', [begun, limitEvent({ status: 'rejected' }), errored]), { ...own, reason: 'plan_limit', limit: {} })
  assert.deepEqual(await last('claude', [begun, limitEvent({ status: 'rejected', rateLimitType: 'Five hour!', resetsAt: 9e15 }), errored]), { ...own, reason: 'plan_limit', limit: {} }, 'a name and a time that make no sense are dropped')
  assert.deepEqual(await last('claude', [begun, rejected, limitEvent({ status: 'allowed' }), errored]), own, 'the last event counts')
  assert.deepEqual(await last('claude', [begun, limitEvent({ status: 'rejected', rateLimitType: 'five_hour', resetsAt, isUsingOverage: true }), errored]), own, 'paid extra use carries the work')
  assert.deepEqual(await last('claude', [begun, refusedByProvider, errored]), own, 'the category alone is no limit')
  const done = await last('claude', [begun, rejected, finished])
  assert.deepEqual([done.type, done.reason, done.limit], ['done', undefined, undefined])
})

const full = (minutes, resetsAt) => ({ usedPercent: 100, windowDurationMins: minutes, resetsAt })
const some = (minutes, resetsAt) => ({ usedPercent: 61, windowDurationMins: minutes, resetsAt })
const codexSays = (rateLimits, ordinaryUsageAllowed = null) => ({ ordinaryUsageAllowed, rateLimits: { primary: null, secondary: null, rateLimitReachedType: null, ...rateLimits } })
const askedOf = dir => existsSync(join(dir, 'codex.limits.json.asked')) ? readFileSync(join(dir, 'codex.limits.json.asked'), 'utf8').length : 0

test('a Codex run that fails asks once what is left of the plan, and is at the limit only when Codex says so', async t => {
  const { dir, last } = await starting(t)
  const first = askedOf(dir)
  const answers = value => writeFileSync(join(dir, 'codex.limits.json'), JSON.stringify(value))
  const [soon, later] = [inHours(2), inHours(90)]
  const own = { type: 'failed', error: 'Codex’s own words.' }
  const failing = () => last('codex', [turnFailed(own.error)], { code: 1 })
  const atLimit = limit => ({ ...own, reason: 'plan_limit', limit })

  answers(codexSays({ primary: full(300, soon), secondary: some(10080, later), rateLimitReachedType: 'rate_limit_reached' }))
  assert.deepEqual(await failing(), atLimit({ window: 'five_hour', resetsAt: iso(soon) }))
  assert.equal(askedOf(dir) - first, 1)
  await last('codex', [said, completed])
  assert.equal(askedOf(dir) - first, 1, 'a run that finishes asks nothing')
  answers(codexSays({ primary: full(300, soon), secondary: full(10080, later) }, false))
  assert.deepEqual(await failing(), atLimit({ window: 'seven_day', resetsAt: iso(later) }), 'of two full windows, the one that resets last')
  answers(codexSays({ primary: full(43200, later) }, false))
  assert.deepEqual(await failing(), atLimit({ window: '43200_minutes', resetsAt: iso(later) }))
  answers(codexSays({ primary: some(300, soon), rateLimitReachedType: 'workspace_member_credits_depleted' }))
  assert.deepEqual(await failing(), atLimit({}), 'no full window, so no window and no time')
  answers(codexSays({ primary: full(300, soon) }))
  assert.deepEqual(await failing(), own, 'a full window alone is no limit')
  answers(codexSays({ primary: some(300, soon) }, true))
  assert.deepEqual(await failing(), own)
  answers(null)
  assert.deepEqual(await failing(), own)
  rmSync(join(dir, 'codex.limits.json'))
  assert.deepEqual(await failing(), own, 'a Codex that can’t say leaves its own words')
})

test('a run stopped while Codex is asked about the plan is stopped, not failed', async t => {
  const { dir, backend } = await starting(t)
  const first = askedOf(dir)
  writeFileSync(join(dir, 'codex.limits.json'), '"slow"')
  const run = backend.queueRun({ agent: 'codex', prompt: saying([turnFailed('It broke.')], { code: 1 }) })
  await eventually(() => askedOf(dir) > first, 'the question to Codex')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
})

test('a build at the plan’s limit says so with either program, and a build with an unknown error keeps its own text', UNIX, async t => {
  const b = await builder(t)
  const resetsAt = inHours(4)
  const limit = { window: 'five_hour', resetsAt: iso(resetsAt) }
  const ended = async (...order) => (({ type, error, reason, limit }) => ({ type, error, reason, limit }))(await b.last(b.order(...order)))
  const rejected = limitEvent({ status: 'rejected', rateLimitType: 'five_hour', resetsAt })
  assert.deepEqual(await ended(`out(${JSON.stringify(rejected)}); out(${JSON.stringify(errored)})`), { type: 'failed', error: OWN_WORDS, reason: 'plan_limit', limit })
  assert.deepEqual(await ended(`out(${JSON.stringify(errored)})`), { type: 'failed', error: OWN_WORDS, reason: undefined, limit: undefined })
  writeFileSync(join(b.dir, 'codex.limits.json'), JSON.stringify(codexSays({ primary: full(300, resetsAt) }, false)))
  assert.deepEqual(await ended(saying([trouble('Reconnecting... 1/5'), turnFailed('Codex’s own words.')], { code: 1 }), {}, { agent: 'codex' }), { type: 'failed', error: 'Codex’s own words.', reason: 'plan_limit', limit })
})

test('a Codex build on another computer’s account passes on what that computer says of the limit, and an older one says nothing', UNIX, async t => {
  const proof = 'p'.repeat(43)
  let answer
  const other = createServer().on('upgrade', async (_, socket) => {
    t.after(() => socket.destroy())
    socket.resume()
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proof: ${proof}\r\n\r\n`)
    const wire = createWire(socket)
    await wire.put('out', `${JSON.stringify(turnFailed('Codex’s own words.'))}\n`)
    await wire.put('closed', { code: 1, signal: null, ...answer })
  })
  await new Promise(ok => other.listen(0, '127.0.0.1', ok))
  t.after(() => { other.closeAllConnections(); other.close() })
  const address = `127.0.0.1:${other.address().port}`
  const b = await builder(t, { network: { address: async () => '127.0.0.1', allowed: () => true } })
  b.backend.grants.answer = () => ({ proof, address, computer: 'Mac mini' })
  const proxy = { machine: 'mach_x', address, grant: `lgg_${'a'.repeat(43)}` }
  const ended = async given => {
    answer = given
    const { type, error, reason, limit } = await b.last(b.order('Fix it', { proxy }, { agent: 'codex' }))
    assert.deepEqual([type, error], ['failed', 'Codex’s own words.'])
    return { reason, limit }
  }
  const limit = { window: 'seven_day', resetsAt: '2030-01-01T00:00:00.000Z' }
  assert.deepEqual(await ended({ limit }), { reason: 'plan_limit', limit })
  assert.deepEqual(await ended({ limit: { window: '../../x', resetsAt: 'soon', more: 'text' } }), { reason: 'plan_limit', limit: {} })
  assert.deepEqual(await ended({}), { reason: undefined, limit: undefined })
})
