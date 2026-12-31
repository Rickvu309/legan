import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markRun } from './modules/runs/testing/chosen.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { oneWorkspace, pickOf } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { owner, member, platform, runs, send, fresh } = place
const desk = await standInComputer(place, owner, 'owner desk')
const pick = await pickOf(place, owner, desk)
await owner.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })

const slides = (id: string) => owner.ask('GET', { path: `/decks/runs/${id}` })

async function drawn(source: string) {
  await member.put('documents', source, { title: 'Data', owner: member.accountId, body: [], visibility: 'Workspace' })
  const { run } = await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Make slides', sources: [source], pick })
  const { tools } = await desk.next(({ id }) => id === run.id)
  assert.ok(tools)
  const call = async (name: string, given: Record<string, unknown>): Promise<string> => {
    const { status, text } = await send('POST', {
      path: tools.path.replace(/^\/api/, ''),
      headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } },
    })
    assert.equal(status, 200, text)
    return text
  }
  const deck = /deck\\?":\s*\\?"([^"\\]+)/.exec(await call('airdesign_get_app_state', {}))?.[1]
  await call('airdesign_execute', { deck, script: 'update({ target: "s:4", text: "Falmouth numbers" })' })
  return run
}

test('the slides of a run in a shared workspace answer only the person who started it', async () => {
  const run = await drawn('source')
  const own = await slides(run.id)
  assert.equal(own.status, 200)
  assert.match(own.text, /Falmouth numbers/)

  await markRun(platform.db, run.id, { startedBy: member.accountId })
  const joined = () => member.ask('GET', { path: `/decks/runs/${run.id}`, headers: { 'x-legan-workspace': owner.accountId } })
  const preview = await joined()
  assert.equal(preview.status, 200)
  assert.match(preview.text, /Falmouth numbers/)
  const [closed, missing] = [await slides(run.id), await slides('run_01M9Z4PS80CE0GRYBCFTZJ1G60')]
  assert.deepEqual([closed.status, missing.status], [404, 404])
  assert.equal(closed.text, missing.text)

  await markRun(platform.db, run.id, { startedBy: owner.accountId })
  assert.equal((await slides(run.id)).status, 200)
  assert.equal((await joined()).status, 404)
  await member.patch('documents', 'source', { visibility: 'Restricted' })
  const gated = await slides(run.id)
  assert.equal(gated.status, 404)
  assert.equal(gated.text, missing.text)
})

test('slides whose source closes while they are drawn are not shown', async t => {
  const run = await drawn('closing')
  const { openToStarter } = runs
  let asked = 0
  t.mock.method(runs, 'openToStarter', async (...given: Parameters<typeof openToStarter>) => {
    const isOpen = await openToStarter(...given)
    asked += 1
    if (asked === 1) {
      assert.equal(isOpen, true)
      await member.patch('documents', 'closing', { visibility: 'Restricted' })
    }
    return isOpen
  })
  const answer = await slides(run.id)
  assert.equal(answer.status, 404)
  assert.doesNotMatch(answer.text, /Falmouth numbers/)
  assert.equal(asked, 2)
})

test('a run and its slides stay open to the person who started it when a private project has the id of its source', async () => {
  const run = await drawn('pair')
  const read = async () => [(await slides(run.id)).status, (await owner.ask('GET', { path: `/runs/${run.id}` })).status]
  await member.put('teams', 'closed', { id: 'closed', name: 'Closed', access: 'invite', members: [member.accountId] })
  await member.put('projects', 'pair', { name: 'Another', team: 'closed', members: [member.accountId] })
  assert.ok(!(await owner.all('projects')).some(({ id }) => id === 'pair'))
  assert.deepEqual(await read(), [200, 200])
  await member.patch('documents', 'pair', { visibility: 'Restricted' })
  assert.deepEqual(await read(), [404, 404])
})
