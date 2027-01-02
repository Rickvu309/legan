import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Computer, Team } from '../../../../shared/index.ts'
import * as facts from './sharingFacts.ts'

const base: Computer = { id: 'mach_box', name: 'Build box', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: '2027-01-01T00:00:00.000Z', agents: [], runnerVersion: '0.3.0', updateAvailable: false }
const work = { id: 'mach_desk', name: 'Team desk', status: 'online', agents: [] } as unknown as Computer
const team = (id: string, name: string, changes: Partial<Team> = {}): Team => ({ id, name, key: id, icon: '', description: '', lead: null, members: [], joined: false, pinned: false, created: '', ...changes })
const may = { share: true, pause: true, limit: true, remove: true, answer: false }

test('a computer for one person in a workspace of one shows nothing new', () => {
  assert.equal(facts.showsWhoFor(base), false)
  assert.equal(facts.showsWhoFor({ ...base, may, audience: { kind: 'person', teamName: null }, shareMode: 'set' }), true)
})

test('the line says who a computer is for in plain words', () => {
  assert.equal(facts.whoFor({ kind: 'person', teamName: null }, 'Kestrel Co', null), 'Only you')
  assert.equal(facts.whoFor({ kind: 'person', teamName: null }, 'Kestrel Co', 'Lan Phạm'), 'Only Lan Phạm')
  assert.equal(facts.whoFor({ kind: 'workspace', teamName: null }, 'Kestrel Co', null), 'Everyone in Kestrel Co')
  assert.equal(facts.whoFor({ kind: 'team', teamName: 'Design' }, 'Kestrel Co', null), 'The Design team')
  assert.equal(facts.whoFor({ kind: 'team', teamName: null }, 'Kestrel Co', null), 'A team you’re not on')
  assert.equal(facts.listLine({ kind: 'team', team: null, teamName: null }), 'For a team you’re not on')
  assert.equal(facts.listLine({ kind: 'workspace', teamName: null }), 'For everyone')
  assert.equal(facts.listLine({ kind: 'team', teamName: 'Design' }), 'For the Design team')
  assert.equal(facts.listLine(undefined), null)
})

test('only a computer for a team or everyone sits among the shared ones', () => {
  assert.equal(facts.isShared(base), false)
  assert.equal(facts.isShared({ ...base, audience: { kind: 'person', teamName: null } }), false)
  assert.equal(facts.isShared({ ...base, audience: { kind: 'team', teamName: 'Design' } }), true)
  assert.equal(facts.isShared({ ...work, audience: { kind: 'workspace', teamName: null } }), true)
  assert.equal(facts.detailsMine(base), true)
  assert.equal(facts.detailsMine({ ...work, audience: { kind: 'workspace', teamName: null } }), false)
  assert.equal(facts.detailsMine(work), true)
})

test('an open request of somebody else waits for an answer, and one of your own does not', () => {
  const asked = { ...work, audience: { kind: 'person' as const, teamName: null }, connectedBy: 'lan', may: { ...may, answer: true }, shareRequest: { kind: 'team' as const, team: 'design', teamName: 'Design', requestedAt: '2027-01-01T00:00:00.000Z' } }
  assert.equal(facts.isShared(asked), false)
  assert.equal(facts.asksAnswer(asked), true)
  assert.equal(facts.asksAnswer({ ...asked, may }), false)
  assert.equal(facts.requestLine('Lan Phạm', 'Team desk', asked.shareRequest, 'Kestrel Co'), 'Lan Phạm wants to share Team desk with the Design team')
  assert.equal(facts.requestLine('Lan Phạm', 'Team desk', { ...asked.shareRequest, kind: 'workspace', team: null, teamName: null }, 'Kestrel Co'), 'Lan Phạm wants to share Team desk with everyone in Kestrel Co')
  assert.equal(facts.askedLine(asked.shareRequest, 'Kestrel Co'), 'You asked to share this with the Design team.')
})

test('a refusal that names a command shows it as a line to copy', () => {
  assert.equal(facts.commandIn('A shared computer needs an AI address with a key or a local model. The person who connected it can run ~/.legan/bin/legan source add on this computer.'), '~/.legan/bin/legan source add')
  assert.equal(facts.commandIn('Update Legan on this computer first.'), null)
  assert.equal(facts.commandIn('Run legan update.'), 'legan update')
})

test('a Member chooses among their own open teams, the Owner and Admins among all open teams', () => {
  const teams = [team('design', 'Design', { members: ['me'] }), team('ops', 'Ops', { lead: 'me' }), team('sales', 'Sales'), team('old', 'Old', { members: ['me'], archived: true })]
  assert.deepEqual(facts.teamChoices(teams, 'me', 'Member').map(({ id }) => id), ['design', 'ops'])
  assert.deepEqual(facts.teamChoices(teams, 'me', 'Admin').map(({ id }) => id), ['design', 'ops', 'sales'])
  assert.deepEqual(facts.teamChoices(teams, 'me', undefined).map(({ id }) => id), ['design', 'ops', 'sales'])
})

test('the dialog offers one person only to the person who connected it', () => {
  assert.deepEqual(facts.choicesFor({ ...base, may, audience: { kind: 'person', teamName: null }, shareMode: 'request' }), ['person', 'team', 'workspace'])
  assert.deepEqual(facts.choicesFor({ ...work, may, audience: { kind: 'team', teamName: 'Design' }, shareMode: 'set', mayMakePersonal: false }), ['team', 'workspace'])
  assert.deepEqual(facts.choicesFor({ ...base, may, audience: { kind: 'team', teamName: 'Design' }, shareMode: 'set', mayMakePersonal: true }), ['person', 'team', 'workspace'])
})

test('the button says what it does', () => {
  const personal = { ...base, may, audience: { kind: 'person' as const, teamName: null } }
  assert.equal(facts.openLabel(personal), 'Share')
  assert.equal(facts.openLabel({ ...personal, audience: { kind: 'team', teamName: 'Design' } }), 'Change')
  assert.equal(facts.sendLabel({ ...personal, shareMode: 'request' }, 'team'), 'Ask to share')
  assert.equal(facts.sendLabel({ ...personal, shareMode: 'set' }, 'team'), 'Share')
  assert.equal(facts.sendLabel({ ...personal, shareMode: 'set', audience: { kind: 'team', teamName: 'Design' } }, 'workspace'), 'Save')
  assert.equal(facts.sendLabel({ ...personal, shareMode: 'set', audience: { kind: 'team', teamName: 'Design' } }, 'person'), 'Use it only for me')
})

test('the second warning shows only when it is news', () => {
  assert.equal(facts.buildsOnlyNews({ kind: 'person', teamName: null }), true)
  assert.equal(facts.buildsOnlyNews({ kind: 'team', teamName: 'Design' }), false)
})

test('what a shared computer runs is named by its AI', () => {
  assert.deepEqual(facts.aiWords([{ agent: 'claude', kind: 'key', ready: true }, { agent: 'codex', kind: 'local', ready: true }, { agent: 'codex', kind: 'key', ready: false }]), ['API key', 'Local model'])
  assert.deepEqual(facts.aiWords(undefined), [])
})

test('the Owner or an Admin reads the same risk before allowing a request', () => {
  const request = { kind: 'team' as const, team: 'mkt', teamName: 'Advisory', requestedAt: '2027-01-01T00:00:00.000Z' }
  assert.equal(facts.allowRisk(request, 'Kestrel Co'), 'People on the Advisory team can run builds here.')
  assert.equal(facts.allowRisk({ ...request, kind: 'workspace', team: null, teamName: null }, 'Kestrel Co'), 'Everyone in Kestrel Co can run builds here.')
  assert.equal(facts.allowRisk({ ...request, team: null, teamName: null }, 'Kestrel Co'), 'People on a team you’re not on can run builds here.')
  assert.deepEqual(facts.RISKS, [
    'Their builds use this computer’s AI key and charge its account.',
    'They can send work to GitHub and open pull requests using this computer’s GitHub account.',
    'GitHub’s own checks may run their code.',
  ])
})

test('only split commands from known sharing instructions, including older servers', () => {
  const text = 'A shared computer needs an AI address with a key or a local model. The person who connected it can run ~/.legan/bin/legan source add on this computer.'
  assert.deepEqual(facts.shareFix({ code: 'shared_account', text }, false), { text: 'The person who connected this computer needs to add an AI address with a key or a local model.', command: '~/.legan/bin/legan source add' })
  assert.deepEqual(facts.shareFix({ code: 'shared_account', text }, true), { text: 'Add an AI address with a key or a local model. Run this on the computer.', command: '~/.legan/bin/legan source add' })
  assert.deepEqual(facts.shareFix({ code: 'shared_update', text: 'Run legan update.' }, true), { text: 'Update Legan on this computer first.', command: 'legan update' })
  for (const [code, message] of [
    ['shared_platform', 'Only Linux computers can be shared.'],
    ['shared_update', 'Update Legan on this computer first.'],
    ['shared_sandbox', 'A shared computer needs a working safety sandbox.'],
    ['shared_addresses', 'This workspace can’t use AI addresses yet.'],
    ['shared_agent', 'Use Claude Code or Codex for builds on a shared computer.'],
    ['shared_agent', 'Update Codex to 0.177.3 or newer on this shared computer.'],
    ['unknown', text],
  ] as const) assert.deepEqual(facts.shareFix({ code, text: message }, true), { text: message, command: null })
})
