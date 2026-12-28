import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { modules } from '../modules.ts'
import { identity, type IdentityHandle } from '../modules/identity/index.ts'
import { Secret, type AccountId, type Module } from '../platform/index.ts'
import { NO_MIGRATIONS, type TestPlatformOptions } from '../platform/testing/index.ts'
import { asForNobody, listening, twoAccounts, type Ask, type Person } from './addresses.ts'
import type { StandIn } from './standInComputer.ts'

type Joined = ReadonlyMap<AccountId, { workspace: AccountId; role: 'Admin' | 'Member' | 'Guest' }>

const standInMembers = (joined: Joined, workspaceOf = (person: AccountId) => joined.get(person)?.workspace ?? person): Module => ({
  name: 'joined',
  migrations: NO_MIGRATIONS,
  start(_platform, use) {
    const handle = use(identity)
    const { requireAccount, requireReader, membershipIn } = handle
    Object.assign(handle, {
      requireAccount: async c => workspaceOf(await requireAccount(c)),
      async requireReader(c) {
        const { person } = await requireReader(c)
        return { workspace: workspaceOf(person), person }
      },
      async membershipIn(tx, reader) {
        const member = joined.get(reader.person)
        if (member) return member.workspace === reader.workspace ? { role: member.role, sole: false } : null
        const own = await membershipIn(tx, reader)
        return own && { ...own, sole: own.sole && ![...joined.values()].some(({ workspace }) => workspace === reader.workspace) }
      },
    } satisfies Pick<IdentityHandle, 'requireAccount' | 'requireReader' | 'membershipIn'>)
    return {}
  },
})

export async function oneWorkspace(options: TestPlatformOptions = {}) {
  const joined = new Map<AccountId, { workspace: AccountId; role: 'Admin' | 'Member' | 'Guest' }>()
  const two = await twoAccounts(options, modules.flatMap(one => (one.name === identity.name ? [one, standInMembers(joined)] : [one])))
  const { first: owner, second: stranger, person, platform } = two
  platform.config.edgeSecret = new Secret('test-key')
  await owner.ok('POST', '/auth/workspace', { name: 'Kestrel', slug: 'kestrel' })
  const joins = async (name: string, role: 'Admin' | 'Member' | 'Guest') => {
    const who = await person(name)
    joined.set(who.accountId, { workspace: owner.accountId, role })
    return who
  }
  return { ...two, owner, admin: await joins('admin', 'Admin'), member: await joins('member', 'Member'), colleague: await joins('colleague', 'Member'), guest: await joins('guest', 'Guest'), stranger, leaves: (who: Person) => joined.delete(who.accountId) }
}

export type Workspace = Awaited<ReturnType<typeof oneWorkspace>>

export async function pageOf(who: Person): Promise<{ text: string; goesOn: string; resume: string | undefined }> {
  const { status, text } = await who.ask('GET', { path: '/sync/snapshot' })
  assert.equal(status, 200, text)
  const { seq, resume } = JSON.parse(text) as { seq: number; resume?: string }
  return { text, resume, goesOn: `/sync/stream?${resume ? `resume=${resume}` : `after=${seq}`}` }
}

const pages = new WeakMap<Person, string>()

export async function recordsOf(place: Workspace, who: Person): Promise<string> {
  const { text, goesOn, resume } = await pageOf(who)
  const from = resume ? pages.get(who) ?? goesOn : '/sync/stream?after=0'
  pages.set(who, goesOn)
  return text + await listening(place, who, from, async () => {}, 'event: ready', !!resume)
}

export async function pickOf(place: Workspace, who: Person, { machineId, signIn: { agent, method, label } }: StandIn) {
  const shown = [...await who.all('agentAccounts'), ...await place.owner.all('agentAccounts')].find(({ data }) => data['machine'] === machineId)
  assert.ok(shown, `the computer of ${who.name} shows no agent account`)
  const { account } = await who.ok<{ account: { id: string } }>('POST', `/machines/${machineId}/accounts`, { agent, method, label, person: shown.data['person'] ?? null })
  return { source: `${account.id}/1`, machine: machineId, model: 'haiku' }
}

export async function whoFinds(people: readonly Person[], words: readonly string[], read: (who: Person) => Promise<string>): Promise<string[]> {
  const found: string[] = []
  for (const who of people) {
    const text = await read(who)
    found.push(...words.filter(word => text.includes(word)).map(word => `${who.name}: ${word}`))
  }
  return found
}

export const eachFinds = (people: readonly Person[], words: readonly string[]) => people.flatMap(({ name }) => words.map(word => `${name}: ${word}`))

export async function whoIsTold(people: readonly Person[], id: string, asks: ReadonlyArray<(id: string) => Ask>): Promise<string[]> {
  const told: string[] = []
  for (const who of people) {
    for (const ask of asks) {
      const { theirs, none } = await asForNobody(who, id, ask)
      assert.ok(none.status >= 400, `${ask('<nowhere>').path} answered ${none.status}`)
      if (JSON.stringify(theirs) !== JSON.stringify(none)) told.push(`${who.name}: ${ask('<asked>').path} answered ${theirs.status}, not ${none.status}`)
    }
  }
  return told
}

export async function waitsFor(t: TestContext, piece: string, holds: () => Promise<void>): Promise<void> {
  t.todo(piece)
  await holds()
  t.diagnostic(`${t.name}: holds already, and it waits for ${piece}`)
}
