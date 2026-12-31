import assert from 'node:assert/strict'
import type { OrderEntry, SourcePick } from '../../../../../shared/index.ts'
import { orderIn, setupPresses } from './presses.ts'

const costly = (letter: string) => ({ agent: 'claude', method: 'claude.ai', plan: 'max', label: `${letter}•••@e•••.com`, fingerprint: 'a'.repeat(64), mark: letter.repeat(64), expiresAt: null, address: { host: 'ai.example.net', custom: false } })
const FIRST = `claude/mark/${'a'.repeat(64)}`
const OTHER = `claude/mark/${'b'.repeat(64)}`
const GONE = `claude/mark/${'9'.repeat(64)}`

const shown = (source: string): SourcePick => ({ source })
const clicked = (source: string): SourcePick => ({ source, pickedAccount: true })

const EARLIER: Record<string, { builds: SourcePick[]; shown: string | null; unnamed: string | null }> = {
  'one build at a picked account': { builds: [clicked(FIRST)], shown: FIRST, unnamed: FIRST },
  'two builds, the first at a picked account': { builds: [clicked(FIRST), shown(FIRST)], shown: FIRST, unnamed: FIRST },
  'one build at an account that nobody picked': { builds: [shown(FIRST)], shown: null, unnamed: null },
  'two builds at an account that nobody picked': { builds: [shown(FIRST), shown(FIRST)], shown: null, unnamed: null },
  'a build at a picked account, then one at another picked account': { builds: [clicked(FIRST), clicked(OTHER)], shown: null, unnamed: OTHER },
  'a build at a picked account, then one at another account that nobody picked': { builds: [clicked(FIRST), shown(OTHER)], shown: null, unnamed: null },
}

async function bench() {
  const s = await setupPresses()
  const laptop = await s.computer(s.person, 'Laptop')
  const beats = [() => s.desk.claim([], { accounts: [costly('a')] }), () => laptop.claim([], { accounts: [costly('b')] })]
  const claim = async () => {
    const [here = [], there = []] = [await beats[0]!(), await beats[1]!()]
    return [...here.map(spec => ({ spec, on: s.desk })), ...there.map(spec => ({ spec, on: laptop }))]
  }
  let n = 0
  const orderIs = async (list: OrderEntry[]) => {
    const [answer] = await s.records.mutate(s.person.accountId, 'server:runs', [{ mutationId: `runs:later-${++n}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, order: list.length ? { claude: list } : {} } }])
    assert.equal(answer?.status, 'applied')
  }
  const start = (id: string, pick: SourcePick | null) => s.post<{ error?: { code: string } }>(`/factory/work-orders/${id}/attempts`, { ...(pick && { pick }), anyway: true })
  const sent = new Map<string | null, string[]>()
  const drain = async () => {
    for (let jobs = await claim(); jobs.length; jobs = await claim()) for (const { spec, on } of jobs) {
      sent.set(orderIn(spec), [...sent.get(orderIn(spec)) ?? [], on === s.desk ? FIRST : OTHER])
      await on.report(spec, [{ seq: 1, type: 'failed', reason: 'failed', error: 'It broke.' }])
    }
  }
  await s.limit(null)
  await claim()
  return { ...s, claim, orderIs, start, drain, sentTo: (id: string) => sent.get(id) ?? [] }
}
type Bench = Awaited<ReturnType<typeof bench>>

type Way = { fresh?: true; blocked?: true; go: (s: Bench, ids: string[], pick: SourcePick | null) => Promise<unknown> }

const WAYS = {
  'started at once from the work order': { go: (s, [id], pick) => s.start(id!, pick) },
  'pressed alone': { go: (s, ids, pick) => s.pressAll(ids, { pick: pick ?? undefined }) },
  'pressed with a work order that was never built': { fresh: true, go: (s, ids, pick) => s.pressAll(ids, { pick: pick ?? undefined }) },
  'waiting in line': { blocked: true, go: (s, ids, pick) => s.pressAll(ids, { pick: pick ?? undefined }) },
} satisfies Record<string, Way>

export const laterBuild = (way: keyof typeof WAYS): [name: string, check: () => Promise<void>] => [`a later build ${way} goes on at the account that the person picked for the work order, and at no other one that costs`, async () => {
  const { fresh, blocked, go }: Way = WAYS[way]
  const s = await bench()
  const cells: { name: string; id: string; at: string | null; builds: SourcePick[] }[] = []
  for (const [earlier, { builds, ...ends }] of Object.entries(EARLIER)) for (const named of [true, false]) {
    await s.orderIs([])
    const id = await s.add(blocked && [s.id])
    for (const pick of builds) {
      const { status, body } = await s.start(id, pick)
      assert.equal(status, 200, JSON.stringify(body))
      await s.drain()
    }
    const never = fresh && await s.add()
    await s.orderIs([{ source: GONE }])
    cells.push({ name: `${earlier}, then ${named ? 'the first account as the page shows it' : 'no account named'}`, id, at: named ? ends.shown : ends.unnamed, builds })
    await go(s, never ? [id, never] : [id], named ? shown(FIRST) : null)
    if (!blocked) await s.drain()
    if (never) assert.deepEqual([s.sentTo(never), await s.attemptOf(never)], [[], undefined])
  }
  if (blocked) {
    await s.see(await s.open(), 'merged')
    const inLine = async () => (await Promise.all(cells.map(({ id }) => s.why(id)))).some(why => why && why.kind !== 'refused')
    for (let round = 0; await inLine(); round++) {
      assert.ok(round < 30, 'the line never ended')
      await s.minuteLater()
      await s.look()
      await s.drain()
    }
  }
  const seen = cells.map(({ name, id }) => [name, s.sentTo(id)])
  const wanted = cells.map(({ name, at, builds }) => [name, [...builds.flatMap(({ source }) => source ?? []), ...(at ? [at] : [])]])
  assert.deepEqual(seen, wanted)
}]
