import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { choosing, GROK, grokAccount, grokBench, WITH_GROK } from './testing/grok.ts'
import { account, MARK } from './testing/router.ts'
import { endsUnnamed } from './waits.ts'

type Reported = 'own' | 'team' | 'organization' | 'unclear' | 'nothing'

const reported = (whose: Reported) => [
  account('claude', MARK),
  { ...grokAccount(), label: 'grok.com account', ...(whose !== 'own' && { fingerprint: null, refused: false }), ...(whose !== 'own' && whose !== 'nothing' && { whose }) },
]

const TEAM_WAITS = 'Grok Build on “laptop” is signed in as a team or an organization. Legan doesn’t support that yet. Sign in with your own account there, or send this again with another agent.'
const UNCLEAR_WAITS = 'Legan can’t tell if Grok Build on “laptop” is signed in with your own account, or as a team or an organization. Sign in again with your own account there, or send this again with another agent.'
const WAITS = { team: TEAM_WAITS, organization: TEAM_WAITS, unclear: UNCLEAR_WAITS, nothing: 'Grok Build on “laptop” doesn’t say which account it uses, so Legan starts no work with it. Check the sign-in there, or send this again with another agent.' }

const TEAM_ENDED = 'Grok Build on “laptop” is now signed in as a team or an organization. Legan doesn’t support that yet, so this work ended. Sign in with your own account there, then try again.'
const UNCLEAR_ENDED = 'Legan can’t tell any more if Grok Build on “laptop” is signed in with your own account, or as a team or an organization, so this work ended. Sign in again with your own account there, then try again.'
const ENDED = { team: TEAM_ENDED, organization: TEAM_ENDED, unclear: UNCLEAR_ENDED, nothing: 'Grok Build on “laptop” no longer says which account it uses, so this work ended. Check the sign-in there, then try again.' }

async function world(router: boolean, whose: Reported) {
  const s = await grokBench({ router })
  const laptop = await s.pair(s.person.accountId, 'laptop')
  const given = async (now: Reported, running: string[] = []) => (await s.poll(laptop, reported(now), running, WITH_GROK)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  await given(whose)
  return { ...s, laptop, given }
}

for (const router of [true, false]) {
  const how = router ? 'router on' : 'ROUTER=off'

  for (const whose of ['team', 'organization', 'unclear', 'nothing'] as const) {
    test(`${how}: work for a Grok Build account reported as ${whose} waits with that sentence, and starts once the account is the person’s own`, async () => {
      const s = await world(router, whose)
      const { id } = await s.start(choosing(router))
      assert.deepEqual(await s.given(whose), [])
      await s.settled()
      const { state, agent, queuedCause, queuedReason } = await s.run(id)
      assert.deepEqual([state, agent, queuedCause, queuedReason], ['queued', GROK, 'sign_in', WAITS[whose]])
      assert.deepEqual((await s.given('own')).map(run => run.id), [id])
    })

    test(`${how}: running work ends with that sentence when the account changes from the person’s own to ${whose}`, async () => {
      const s = await world(router, 'own')
      const { id } = await s.start(choosing(router))
      const [run] = await s.given('own')
      assert.equal(run?.id, id)
      assert.equal((await s.report(s.laptop.token, id, run.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
      await s.given(whose, [id])
      await s.platform.outbox.drain()
      const { state, reason, error } = await s.run(id)
      assert.deepEqual([state, reason, error], ['failed', 'account_unnamed', ENDED[whose]])
    })

    test(`${how}: work handed out just before ends with that sentence when the account changes to ${whose}`, async () => {
      const s = await world(router, 'own')
      const { id } = await s.start(choosing(router))
      assert.deepEqual((await s.given('own')).map(run => run.id), [id])
      s.platform.clock.advance(60_000)
      assert.deepEqual(await s.given(whose), [])
      await s.platform.outbox.drain()
      const { state, reason, error } = await s.run(id)
      assert.deepEqual([state, reason, error], ['failed', 'account_unnamed', ENDED[whose]])
    })
  }
}

const talks = (t: TestContext) => {
  t.after(() => Object.assign(AGENTS.grok.can, { botConversation: false }))
  Object.assign(AGENTS.grok.can, { botConversation: true })
}

for (const [whose, unnamed] of [['team', 'team'], ['organization', 'organization'], ['unclear', 'unclear'], ['nothing', 'account']] as const) {
  test(`the conversation that waits for a Grok Build account reported as ${whose} hears why`, async t => {
    talks(t)
    const s = await world(true, whose)
    await s.set({ routes: { thread: { agent: GROK, source: null, model: null } } })
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
    assert.deepEqual(await turns.waits(s.person.accountId), { agent: GROK, state: 'agent_not_ready', computer: 'laptop', unnamed })
  })
}

const ends = (unnamed?: 'team' | 'organization' | 'unclear') => endsUnnamed(unnamed, 'Grok Build on “laptop”', 'build', 'build again')

test('a build that ends because the account is no longer the person’s own says to build again', () => {
  assert.deepEqual([ends('team'), ends('organization'), ends('unclear'), ends()], [ENDED.team, ENDED.organization, ENDED.unclear, ENDED.nothing].map(text => text.replace('this work ended', 'this build ended').replace('then try again', 'then build again')))
})
