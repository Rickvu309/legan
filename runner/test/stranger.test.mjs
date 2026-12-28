import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { within } from './clock.mjs'
import { LeaseLost, Refused, Revoked, Unreachable, createApi } from '../api.mjs'
import { main } from '../cli.mjs'
import { setup, sleep, types, WIDE } from './harness.mjs'

const html = status => ({ status, type: 'text/html; charset=utf-8', body: '<!doctype html><title>Welcome</title><p>Sign in to use this network.</p>' })
const json = (status, body) => ({ status, type: 'application/json', body: JSON.stringify(body) })
const ANSWERS = {
  'a page with status 200': html(200),
  'a page with status 401': html(401),
  'a page with status 403': html(403),
  'a page with status 404': html(404),
  'an empty 200': { status: 200 },
  'an empty 401': { status: 401 },
  'JSON that is not Legan’s with status 200': json(200, { status: 'login_required' }),
  'JSON with another code and status 401': json(401, { error: { code: 'login_required', message: 'Sign in to use this network.' } }),
  'JSON with another code and status 403': json(403, { error: { code: 'login_required', message: 'Sign in to use this network.' } }),
  'a 401 with a code Legan uses for something else': json(401, { error: { code: 'not_found', message: 'Nothing is here.' } }),
}

const askedInstead = (backend, route) => backend.stranger.sent.filter(sent => sent === route).length

for (const [name, answer] of Object.entries(ANSWERS)) {
  test(`${name} in place of Legan counts as not reaching Legan for every request`, async t => {
    const { backend, config, dir } = await setup(t)
    const file = join(dir, 'report.md')
    writeFileSync(file, 'numbers')
    const api = createApi(config)
    const requests = {
      pair: () => createApi({ server: config.server }).pair({ code: 'ABCD2345', name: 'x', os: 'y' }),
      me: () => api.me(),
      forget: () => api.forget(),
      poll: () => api.poll({ agents: [], running: [] }),
      events: () => api.events('run_1', 'lease', [{ seq: 1, type: 'text', text: 'hi' }]),
      input: () => api.input('run_1', 'fil_1'),
      artifact: () => api.artifact('run_1', 'lease', 'report.md', file, null),
      accounts: () => api.accounts(),
      disconnectAccount: () => api.disconnectAccount('claude'),
      ...Object.fromEntries(Object.entries(api.grants).map(([step, ask]) => [`grants.${step}`, () => ask({ session: 's' })])),
    }
    backend.stranger.now = { ...answer, only: /./ }
    const taken = []
    for (const [request, ask] of Object.entries(requests)) {
      const error = await ask().then(() => null, thrown => thrown)
      if (!(error instanceof Unreachable) || error.status !== answer.status) taken.push(`${request}: ${error ? `${error.constructor.name} ${error.message}` : 'taken as a yes'}`)
    }
    assert.deepEqual(taken, [])
    backend.stranger.now = null
    assert.equal((await api.me()).machineId, config.machineId)
  })

  test(`a run outlasts ${name} in place of Legan and loses nothing, and a removed computer still stops after it`, async t => {
    const { backend, home, start, config } = await setup(t)
    const { lines, ended } = start()
    const run = backend.queueRun({ prompt: '[linger]', folder: 'away-1' })
    await backend.until(() => backend.events(run.id).some(e => e.type === 'started'), WIDE, 'started')
    backend.stranger.now = { ...answer, only: /./ }
    writeFileSync(join(home.tasks, 'away-1/.release'), '')
    for (const route of ['POST /api/runner/poll', 'POST /api/runner/runs/:/events', 'POST /api/runner/runs/:/artifacts']) {
      await backend.until(() => askedInstead(backend, route) >= 7, 5000, `${route} to be tried again and again`)
    }
    assert.equal(home.readConfig().token, config.token)
    backend.stranger.now = null
    await backend.settled(run.id)
    assert.equal(run.status, 'done', backend.events(run.id).at(-1).error)
    assert.deepEqual(run.uploads.map(u => u.path), ['late-1.md'])
    assert.deepEqual(backend.events(run.id).map(e => e.seq), backend.events(run.id).map((_, i) => i + 1))
    const { polls } = backend.machines.get(config.machineId)
    await backend.until(() => backend.machines.get(config.machineId).polls > polls, WIDE, 'a poll after it')
    assert.ok(lines.some(line => line.startsWith("Couldn't poll") && line.includes(`(${answer.status})`)), lines.join('\n'))
    backend.revoke()
    assert.equal(await within(WIDE, ended, 'the runner to stop after its token was revoked'), 'revoked')
  })
}

for (const named of [true, false]) {
  test(`a sign-in page never becomes an input file, ${named ? 'with' : 'without'} a size and hash to hold it against`, async t => {
    const { backend, home, start } = await setup(t)
    start()
    const brief = backend.addFile('brief.md', 'the real bytes\n')
    backend.stranger.now = { ...html(200), only: /\/inputs\// }
    const run = backend.queueRun({ prompt: 'write a note', folder: 'page-1', inputs: [named ? backend.input(brief, 'inputs/brief.md') : { fileId: brief, path: 'inputs/brief.md' }] })
    await backend.until(() => backend.stranger.sent.length >= 2, WIDE, 'the download to be tried again')
    assert.equal(existsSync(join(home.tasks, 'page-1/inputs/brief.md')), false)
    backend.stranger.now = null
    await backend.settled(run.id)
    assert.equal(run.status, 'done', backend.events(run.id).at(-1).error)
    assert.equal(readFileSync(join(home.tasks, 'page-1/inputs/brief.md'), 'utf8'), 'the real bytes\n')
  })
}

test('an input cut off on its way down is fetched again', async t => {
  const { backend, home, start } = await setup(t, { backend: { cutInputs: 1 } })
  start()
  const brief = backend.addFile('brief.md', 'the real bytes\n')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'cut-1', inputs: [backend.input(brief, 'brief.md')] })
  await backend.settled(run.id)
  assert.equal(run.status, 'done', backend.events(run.id).at(-1).error)
  assert.equal(readFileSync(join(home.tasks, 'cut-1/brief.md'), 'utf8'), 'the real bytes\n')
})

test('a stop reaches a run whose result file only ever meets a sign-in page', async t => {
  const { backend, start } = await setup(t)
  start()
  backend.stranger.now = { ...html(403), only: /artifacts$/ }
  const run = backend.queueRun({ prompt: '[linger]', folder: 'stuck-1', agent: 'codex' })
  await backend.until(() => askedInstead(backend, 'POST /api/runner/runs/:/artifacts') >= 1, WIDE, 'the upload')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
})

test('a result file that never gets through while Legan itself can be reached fails the run in the end', async t => {
  const { backend, start } = await setup(t)
  start()
  backend.stranger.now = { ...html(403), only: /artifacts$/ }
  const run = backend.queueRun({ prompt: 'write a note', folder: 'blocked-1' })
  await backend.settled(run.id)
  assert.equal(run.status, 'failed')
  assert.match(backend.events(run.id).at(-1).error, /Couldn't send the result files: Something other than Legan answered/)
})

test('closing the runner ends a download that keeps meeting a sign-in page', async t => {
  const { backend, start } = await setup(t)
  const { runner } = start()
  const brief = backend.addFile('brief.md', 'the real bytes\n')
  backend.stranger.now = { ...html(200), only: /\/(inputs\/|events$)/ }
  backend.queueRun({ prompt: 'write a note', folder: 'close-1', inputs: [backend.input(brief, 'brief.md')] })
  await backend.until(() => askedInstead(backend, 'GET /api/runner/runs/:/inputs/:') >= 2, WIDE, 'the download')
  await runner.close()
  await sleep(100)
  const { length } = backend.stranger.sent
  await sleep(500)
  assert.equal(backend.stranger.sent.length, length)
})

test('what Legan itself refuses still counts, in Legan’s own words', async t => {
  const { backend, config, start } = await setup(t)
  const api = createApi(config)
  const refused = async (request, type, code) => {
    const error = await request.then(() => null, thrown => thrown)
    assert.ok(error instanceof type, `${error?.constructor.name} ${error?.message}`)
    assert.equal(error.code, code)
  }
  await refused(createApi({ server: config.server }).pair({ code: 'WRONG234', name: 'x', os: 'y' }), Refused, 'pairing_code_invalid')
  await refused(api.events('run_none', 'lease', []), Refused, 'not_found')
  backend.grants.refuse.open = ['machine_offline', 'Mac mini is offline.']
  await refused(api.grants.open({}), Refused, 'machine_offline')
  start()
  const run = backend.queueRun({ prompt: '[wait]', folder: 'own-1' })
  await backend.until(() => run.status === 'running', WIDE, 'the run')
  await refused(api.events(run.id, 'another lease', []), LeaseLost)
  backend.revoke()
  await refused(api.me(), Revoked)
  assert.deepEqual(types(backend.events(run.id)).includes('done'), false)
})

test('a refusal and a field this runner does not know count only on an answer that Legan signed', async t => {
  const { backend, config } = await setup(t)
  const api = createApi(config)
  const answered = async (answer, ask, signs) => {
    backend.stranger.now = { ...answer, only: /./, ...(signs && { headers: { 'x-legan-answer': '1' } }) }
    return ask().then(value => value, error => `${error.constructor.name} ${error.code ?? ''}`.trim())
  }
  const events = () => api.events('run_1', 'lease', [])
  const refused = json(422, { error: { code: 'thought_of_later', message: 'Not like this.' } })
  assert.equal(await answered(refused, events, true), 'Refused thought_of_later')
  assert.equal(await answered(refused, events, false), 'Unreachable')
  const more = json(200, { later: 1 })
  assert.deepEqual(await answered(more, events, true), { later: 1 })
  assert.equal(await answered(more, events, false), 'Unreachable')
  assert.equal(await answered(more, () => api.me(), true), 'Unreachable', 'the field a call needs is still asked for')
  const { error } = JSON.parse(refused.body)
  assert.equal(await answered(json(401, { error }), () => api.me(), true), 'Refused thought_of_later', 'no other code removes a computer')
  assert.equal(await answered(html(403), events, true), 'Unreachable')
  assert.equal(await answered(json(503, { error }), events, true), 'Unreachable')
  assert.equal(await answered({ status: 302, to: config.server }, events, true), 'Unreachable')
})

test('a server from before signed answers still gives work, takes its result and removes a computer', async t => {
  const { backend, start } = await setup(t, { backend: { signs: false } })
  const { ended } = start()
  const brief = backend.addFile('brief.md', 'the real bytes\n')
  const run = backend.queueRun({ prompt: '[linger]', folder: 'old-1', agent: 'codex', inputs: [backend.input(brief, 'brief.md')] })
  await backend.settled(run.id)
  assert.equal(run.status, 'done', backend.events(run.id).at(-1).error)
  assert.deepEqual(run.uploads.map(u => u.path), ['late-1.md'])
  const lost = backend.queueRun({ prompt: '[wait]', folder: 'old-2' })
  await backend.until(() => backend.events(lost.id).some(e => e.type === 'started'), WIDE, 'the second run')
  backend.loseLease(lost.id)
  await backend.until(() => lost.refused > 0, WIDE, 'the lost lease')
  backend.revoke()
  assert.equal(await within(WIDE, ended, 'the runner to stop after its token was revoked'), 'revoked')
})

test('pairing through a sign-in page keeps the connection this computer has', async t => {
  const { backend, home, config } = await setup(t)
  backend.stranger.now = { ...html(200), only: /./ }
  const said = t.mock.method(console, 'log', () => {})
  assert.equal(await main(['pair', backend.pairingCode(), '--server', backend.url, '--name', 'Again'], home), 1)
  assert.match(said.mock.calls.map(call => call.arguments[0]).join('\n'), /Couldn't connect this computer: Something other than Legan answered.*Check the internet connection, then run the command again/)
  assert.deepEqual(home.readConfig(), config)
})
