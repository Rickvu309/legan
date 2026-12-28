import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { sendEmail } from './testing/support.ts'
import { MAIL, talking } from './testing/talking.ts'

const newer = { id: 'amber', key: 'AMB', created: '2026-03-01T00:00:00.000Z' }
const older = { id: 'zinc', key: 'ZIN', created: '2026-02-01T00:00:00.000Z' }

type Team = { id: string; key: string; created?: string; archived?: boolean; joined?: boolean }

async function withTeams(t: TestContext, ...teams: Team[]) {
  const c = await talking(t)
  for (const data of teams) {
    const [saved] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: data.id, collection: 'teams', id: data.id, op: 'put', data }])
    assert.equal(saved?.status, 'applied')
  }
  return c
}

async function checkIssue(c: Awaited<ReturnType<typeof talking>>, team: Team | null) {
  await c.settle()
  const issues = await c.records.list(c.accountId, 'issues')
  assert.deepEqual(issues.map(({ id, data }) => [id, data?.team]), [[`${team?.key ?? 'ISS'}-1`, team?.id ?? null]])
}

async function checkMail(t: TestContext, expected: Team | null, ...teams: Team[]) {
  const c = await withTeams(t, ...teams)
  await sendEmail(c.s, MAIL)
  await checkIssue(c, expected)
}

test('mail uses the oldest joined team and its issue key', t => checkMail(t, older, newer, older))

test('work started in a Bot chat uses the oldest joined team and its issue key', async t => {
  const c = await withTeams(t, newer, older)
  await c.write('Draft a memo')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  assert.equal(await turn.done(), 200)
  await checkIssue(c, older)
})

test('mail skips archived teams and teams the person has not joined', t =>
  checkMail(t, newer, { ...older, archived: true }, { ...older, id: 'blue', key: 'BLU', joined: false }, newer))

test('mail treats a month label as older than an ISO time', t => checkMail(t, older, newer, { ...older, created: 'Oct 2026' }))

test('mail treats a missing creation time as oldest', t => checkMail(t, older, newer, { id: older.id, key: older.key }))

test('mail breaks equal creation times by plain id order', t => {
  const first = { ...older, id: 'Zinc', created: newer.created }
  return checkMail(t, first, newer, first)
})

test('without a team mail creates ISS-1 with a null team', t => checkMail(t, null))
