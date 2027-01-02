import assert from 'node:assert/strict'
import type { Mutation, MutationResult } from '../modules/workspace/index.ts'
import type { AccountId } from '../platform/index.ts'
import type { Person } from './addresses.ts'
import { oneWorkspace } from './twoPeople.ts'

export type Data = Record<string, unknown>
type Collection = 'issues' | 'activity' | 'teams' | 'projects' | 'documents' | 'storeOrder'
type More = Partial<Pick<Mutation, 'baseRev' | 'from'>>
export type Way = { name: string; send: (who: Person, changes: readonly Mutation[]) => Promise<MutationResult[]> }

const item = (data: Data = {}): Data => ({ title: 'Plan the visit', description: '', status: 'todo', team: null, project: null, parent: null, priority: 'none', assignee: null, creator: null, labels: [], ...data })

const AGENT = { id: 'grant-1', name: 'Claude' }
const isTeam = ({ collection }: Mutation) => collection === 'teams'

const unmarked = <T>(value: T): T => JSON.parse(JSON.stringify(value, (key, inner: unknown) => (key === 'agent' || key === 'agentWords' || (key === 'outside' && inner === true) ? undefined : inner))) as T

export async function workItems() {
  const place = await oneWorkspace()
  const { records, fresh, owner, admin, member, colleague, guest } = place
  const workspace = owner.accountId
  const everyone = [owner, admin, member, colleague, guest]

  const change = (op: Mutation['op'], collection: Collection, id: string, data?: Data, more: More = {}) =>
    ({ mutationId: fresh(), op, collection, id, ...(data && { data }), ...more }) as Mutation

  async function store(collection: Collection, id: string, data: Data | null): Promise<string> {
    const [answer] = await records.mutate(workspace, 'browser', [data ? change('put', collection, id, data) : change('delete', collection, id)])
    assert.equal(answer?.status, 'applied', `${collection} ${id}`)
    return id
  }

  const byAgent = new Set<string>()
  const stored = async (collection: string, id: string) => {
    const record = (await records.get(workspace, collection, id)) as { data: Data; rev: number } | null
    return byAgent.has(id) ? unmarked(record) : record
  }

  const ways: readonly Way[] = [
    {
      name: 'through the address',
      send: async (who, mutations) => (await who.ok<{ results: MutationResult[] }>('POST', '/sync/mutations', { mutations })).results,
    },
    { name: 'as a person', send: (who, mutations) => records.mutate({ workspace, person: who.accountId as AccountId }, 'browser', mutations) },
    {
      name: 'by an agent for a person',
      send: async (who, mutations) => {
        for (const { id } of mutations) byAgent.add(id)
        const answers: MutationResult[] = []
        for (const batch of mutations.some(isTeam) ? mutations.map(one => [one]) : [mutations])
          answers.push(...(await records.mutate({ workspace, person: who.accountId as AccountId }, 'browser', batch, batch.some(isTeam) ? {} : { agent: AGENT })))
        return unmarked(answers)
      },
    },
  ]

  async function told(way: Way, who: Person, ...changes: Mutation[]): Promise<string[]> {
    const now = () => Promise.all(changes.map(async ({ collection, id }) => JSON.stringify(await stored(collection, id))))
    const before = await now()
    const answers = await way.send(who, changes)
    const after = await now()
    return answers.map((answer, at) => {
      const isChanged = before[at] !== after[at]
      if (answer.status === 'applied') return isChanged ? 'done' : 'applied and not stored'
      const reason = answer.status === 'refused' ? answer.reason : answer.status
      return isChanged ? `${reason} and stored` : reason
    })
  }

  async function whoDoes(way: Way, people: readonly Person[], one: (who: Person) => Promise<Mutation>): Promise<string[]> {
    const names: string[] = []
    for (const who of people) {
      const [answer] = await told(way, who, await one(who))
      if (answer === 'done') names.push(who.name)
      else if (answer?.includes('stored')) names.push(`${who.name}: ${answer}`)
    }
    return names
  }

  await store('teams', 'studio', { id: 'studio', name: 'Studio', access: 'open', members: [workspace], lead: null })
  await store('teams', 'quiet', { id: 'quiet', name: 'Quiet', access: 'invite', members: [member.accountId, colleague.accountId], lead: null })
  await store('projects', 'launch', { id: 'launch', name: 'Launch', team: 'studio', members: [guest.accountId], lead: null })
  await store('projects', 'porch', { id: 'porch', name: 'Porch', team: 'studio', members: [guest.accountId], lead: null })
  await store('projects', 'hush', { id: 'hush', name: 'Hush', team: 'quiet', members: [member.accountId], lead: null })

  const next = (name: string) => `${name}-${fresh()}`
  const holds = (data: Data) => store('issues', next('item'), item(data))
  const reads = (who: Person, id: string) => records.get({ workspace, person: who.accountId as AccountId }, 'issues', id)

  return { ...place, workspace, everyone, insiders: [owner, admin, member, colleague], change, store, stored, ways, told, whoDoes, item, next, holds, reads }
}

export const names = (people: readonly Person[]): string[] => people.map(({ name }) => name)
