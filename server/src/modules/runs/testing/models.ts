import type { SourcePick } from '../../../../../shared/index.ts'
import { orderBench } from './order.ts'
import { account, AGENTS, MARK, OTHER, type Paired } from './router.ts'

export const LUNA = 'gpt-6-luna'
export const ASTRA = 'gpt-6-astra'
export const ONE = `codex/mark/${MARK}`
export const TWO = `codex/mark/${OTHER}`
const THIRD = 'e'.repeat(64)
export const THREE = `codex/mark/${THIRD}`
export const PICK: SourcePick = { agent: 'codex', model: LUNA }

type Lists = { laptop: string[]; desktop: string[] | null; studio?: string[] | null }

const reports = (models: string[] | null) => [AGENTS[0], { ...AGENTS[1], model: null, ...(models && { models }) }]

export async function modelBench(lists: Lists, { same = false, sources = [] }: { same?: boolean; sources?: object[] } = {}) {
  const s = await orderBench()
  const studio = lists.studio === undefined ? null : await s.pair(s.person.accountId, 'Studio')
  const all: Paired[] = [s.laptop, s.desktop, ...(studio ? [studio] : [])]
  const marks = [MARK, same ? MARK : OTHER, THIRD]
  const left = new Map<Paired, object[]>()
  const now = new Map<Paired, string[] | null>([[s.laptop, lists.laptop], [s.desktop, lists.desktop], ...(studio ? [[studio, lists.studio ?? null] as const] : [])])
  const codexBeat = async (on: Paired, running: string[] = []) => (await s.poll(on, [account('codex', marks[all.indexOf(on)]!)], running, reports(now.get(on) ?? null), { left: left.get(on) ?? [], ...(on === s.laptop && sources.length && { sources }) })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const beatAll = async () => { for (const on of [...all, ...all]) await codexBeat(on) }
  const limited = async (...of: Paired[]) => {
    const resetsAt = new Date(s.platform.clock.now().getTime() + 3 * 60 * 60_000).toISOString()
    for (const on of of) left.set(on, [{ agent: 'codex', window: 'five_hour', used: 100, resetsAt, agoMs: 0, reached: true }])
    await beatAll()
  }
  const write = async (pick: SourcePick | null, sessionId = 'talk') => {
    s.platform.clock.advance(1)
    const run = await s.start({ sessionId, message: 'Next', pick })
    await s.settled()
    return s.run(run.id)
  }
  const jobOf = async (id: string) => {
    for (const on of all) {
      const job = (await codexBeat(on)).find(one => one.id === id)
      if (job) return { job, on }
    }
    return null
  }
  const finish = async (id: string) => {
    const given = await jobOf(id)
    if (given) await s.finish(given.on, id, given.job.leaseToken, { type: 'done', text: 'Done.' })
    return given
  }
  await beatAll()
  const ordered = [ONE, ...(same ? [] : [TWO]), ...(studio ? [THREE] : [])]
  const saved = await s.save({ codex: ordered.map(source => ({ source })) })
  if (saved !== 'applied') throw new Error(String(saved))
  return { ...s, studio, codexBeat, limited, write, jobOf, finish, reportsNow: (on: Paired, models: string[] | null) => void now.set(on, models) }
}
