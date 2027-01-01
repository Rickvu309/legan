import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { buildWith } from './testing/grok.ts'
import { account, AGENTS as REPORTED, bench, REPO } from './testing/router.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const PLACES = ['chosen', 'refused', 'waiting']

function plain(value: unknown): unknown {
  const names = new Map<string, string>()
  const text = JSON.stringify(value) ?? 'null'
  return JSON.parse(text.replace(/[0-9a-f]{32}|[0-9a-hjkmnp-tv-z]{26}/gi, found => names.get(found) ?? (names.set(found, `id-${names.size + 1}`), names.get(found) ?? '')))
}

async function answers(agent: 'claude' | 'codex', fingerprint: string | null, word: object) {
  const s = await bench()
  const laptop = await s.pair(s.person.accountId, 'laptop')
  const only = REPORTED.filter(({ id }) => id === agent)
  const report = (now: string | null) => [account(agent, null, { fingerprint: now, ...word })]
  const given = async (now: string | null, running: string[] = []) => (await s.poll(laptop, report(now), running, only)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const page = async () => (await s.records.snapshot(s.person.accountId)).records.flatMap(({ collection, data }) => (collection === 'agentAccounts' ? [data] : []))
  const get = async (path: string) => (await s.request('GET', path, { headers: s.person.headers })).json()
  const ended = async (id: Parameters<typeof s.run>[0]) => {
    const { state, reason, error, queuedCause, queuedReason } = await s.run(id)
    return { state, reason, error, queuedCause, queuedReason }
  }

  const kept: Record<string, unknown> = {}
  await given(fingerprint)
  const [shown, ...more] = await page()
  assert.deepEqual(more, [])
  kept['page'] = shown
  kept['computers'] = await get('/api/machines')
  kept['choices'] = await get(`/api/machines/targets?repository=${encodeURIComponent(REPO)}`)
  const connected = await s.request('POST', `/api/machines/${laptop.machineId}/accounts`, { headers: s.person.headers, body: { agent, method: AGENTS[agent].planSignIn.method, label: shown?.['label'], person: shown?.['person'] ?? null } })
  kept['connecting'] = [connected.status, connected.status === 204 ? null : await connected.json()]
  const { id: signIn } = await s.keyOf(laptop, agent)
  const answer = await s.runs.resolve(s.person.accountId, { kind: 'chat', pick: { agent } }, { person: s.person.accountId })
  assert.deepEqual(Object.keys(answer).toSorted(), PLACES)
  kept['a choice'] = answer

  const chat = await s.start({ pick: { agent } })
  const build = await s.start({ ...buildWith(signIn), pick: { agent }, machineId: laptop.machineId })
  const work = await given(fingerprint)
  assert.ok(work.some(({ id }) => id === chat.id))
  kept['handed out'] = work.map(({ id, agent: by, signIn: with_, source }) => ({ what: id === chat.id ? 'chat' : id === build.id ? 'build' : id, by, with_, source }))
  for (const { id, leaseToken } of work) assert.equal((await s.report(laptop.token, id, leaseToken, [{ seq: 1, type: 'started', sessionId: `session-${id}` }])).status, 200)

  const running = work.map(({ id }) => id)
  for (const now of [fingerprint === null ? A : null, B]) {
    await given(now, running)
    await s.platform.outbox.drain()
    kept[`after ${now === null ? 'no' : now === A ? 'the same' : 'another'} fingerprint`] = [await page(), await ended(chat.id), await ended(build.id)]
  }
  const later = await s.start({ pick: { agent } })
  await given(B)
  await s.settled()
  kept['work after that'] = await ended(later.id)
  return plain(kept)
}

for (const agent of ['claude', 'codex'] as const) {
  for (const fingerprint of [A, null]) {
    test(`the word that Grok Build reports changes no answer about ${AGENTS[agent].name} ${fingerprint ? 'with' : 'without'} a fingerprint`, async () => {
      const without = await answers(agent, fingerprint, {})
      for (const whose of ['team', 'unclear', 'household']) {
        const said = await answers(agent, fingerprint, { whose })
        assert.deepEqual(said, without)
        assert.doesNotMatch(JSON.stringify(said), /whose|household|your own account/)
      }
    })
  }
}
