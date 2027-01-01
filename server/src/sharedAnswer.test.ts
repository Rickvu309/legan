import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asBeforeTheMark } from './modules/runs/testing/defaultModel.ts'
import { parseId } from './platform/index.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, SHARED_REPORT, standInComputer } from './testing/standInComputer.ts'

const LUNA = 'gpt-6-luna'
const place = await invitedWorkspace()
const { platform, owner, member, named, computers, runs, fresh } = place
Object.assign(member.headers, named(member))
platform.config.factoryMembersFor = new Set([owner.accountId])
await owner.put('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
await owner.ok('PATCH', `/members/${member.accountId}`, { factory: true })
await owner.put('teams', 'team-studio', { access: 'open', members: ['mv'], name: 'Studio' })
await owner.put('projects', 'portal', { name: 'Portal', team: 'team-studio' })

const ASTRA = 'gpt-6-astra'
const reports = (model: string | null) => SHARED_REPORT.sources.map(one => ({ ...one, model }))

for (const [which, own, usual, old, then, later] of [
  ['a chosen model stays chosen', LUNA, false, false, [LUNA, true]],
  ['a default stays a default', LUNA, true, false, [LUNA, false]],
  ['a chosen model stays at an address without a model of its own', null, false, false, [LUNA, true]],
  ['a build from before the mark keeps its model there', null, false, true, [LUNA, true]],
  ['a default follows the address to its new model', LUNA, true, false, [ASTRA, false], ASTRA],
  ['a chosen model is refused when the address has another one now', LUNA, false, false, '“Codex” doesn’t have GPT-6 Luna. Choose another model or another account.', ASTRA],
] as const) test(`a build on a shared computer that goes on after an answer: ${which}`, async () => {
  const report = { ...SHARED_REPORT, sources: reports(own) }
  const desk = await standInComputer(place, owner, fresh(), report, 'api_key')
  const machineId = parseId('mach', desk.machineId)!
  await computers.setAudience(owner.accountId, machineId, 'workspace', null)
  const address = (await owner.all('aiSources')).find(({ data }) => data['machine'] === machineId)!
  const pick = { source: String(address.data['source']), machine: machineId, model: LUNA, ...(usual && { usualModel: true as const }) }
  const asked = await runs.start(owner.accountId, { startedBy: member.accountId, projectId: 'portal', sessionId: fresh(), requestId: fresh(), machineId, model: LUNA, message: 'Build it', prompt: 'Build it', pick, work: { action: 'build', order: fresh(), key: 'WO-1', attempt: 1, title: 'Build it', repository: REPO, from: null, account: address.id, proxy: null } })
  if (old) await asBeforeTheMark(platform.db, asked.id)
  await desk.report(await desk.next(({ id }) => id === asked.id), { type: 'started', sessionId: fresh() }, { type: 'question', text: 'Which one?' })
  if (later) {
    report.sources = reports(later)
    await desk.claim()
  }
  const { text } = await member.ask('POST', { path: `/runs/${asked.id}/answer`, body: { requestId: fresh(), text: 'This one.' } })
  const { run, error } = JSON.parse(text) as { run?: { requestedModel: string | null; choice?: { modelChosen?: true } }; error?: { message: string } }
  assert.deepEqual(run ? [run.requestedModel, !!run.choice?.modelChosen] : error?.message, then)
})
