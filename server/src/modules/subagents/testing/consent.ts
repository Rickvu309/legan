import assert from 'node:assert/strict'
import type { SubagentsChat, SubagentsWish, SubagentsWishAnswer, SubagentsWishKind } from '../../../../../shared/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { askRun, asker, office, oldChat, send, wakesOf } from './asks.ts'
import type { Bench } from './bench.ts'
import { calm, PRICES, TO, turnsOf } from './work.ts'

export const SAYS: Record<Exclude<SubagentsWishKind, 'read'>, string> = { ask: 'What does it cost?', work: 'Write the offer' }

export async function agreeing(message = 'Compare them') {
  const s = await office()
  await oldChat(s, TO, [['How much is it?', 'It costs 700.']])
  await s.settings({}, { otherChats: 'ask' })
  const main = await asker(s, { message })
  return { s, main, ...hands(s, main.sessionId) }
}

export function hands(s: Bench, session: string) {
  const at = `/api/subagents/chats/${session}`
  const tell = (from: RunSpec, name: string, input: object) => send(s, from, name, input).told()
  const read = (from: RunSpec, chat = PRICES) => tell(from, 'read_chat', { chat })
  const write = (from: RunSpec, kind: Exclude<SubagentsWishKind, 'read'>, message = SAYS[kind], chat = PRICES) => tell(from, 'message_chat', { messages: [{ chat, message, kind }] })
  const use = (from: RunSpec, kind: SubagentsWishKind) => (kind === 'read' ? read(from) : write(from, kind))
  const open = async (): Promise<readonly SubagentsWish[]> => {
    const res = await s.app.request(at, { headers: s.person.headers })
    if (res.status === 404) return []
    assert.equal(res.status, 200)
    const chat = await res.json() as SubagentsChat
    return ('wishes' in chat && chat.wishes) || []
  }
  const press = async (answer: 'yes' | 'no', on: Pick<Bench, 'app'> = s, id?: string, shows?: string | null): Promise<SubagentsWishAnswer> => {
    const all = await open()
    const wish = id ?? all[0]?.id
    const value = shows === undefined ? all.find(one => one.id === wish)?.shows : shows
    assert.ok(wish, 'nothing waits for the person')
    const res = await on.app.request(`${at}/wishes/${wish}/${answer}`, { method: 'POST', headers: s.person.headers, ...(value && { body: JSON.stringify({ shows: value }) }) })
    assert.equal(res.status, 200)
    return await res.json() as SubagentsWishAnswer
  }
  const rows = async () => (await s.platform.db.query<{ kind: string; state: string; reason: string | null; message: string }>('select kind, state, reason, message from subagents_wishes where main_session = $1 order by n', [session])).rows
  const states = async () => (await rows()).map(({ kind, state }) => `${kind} ${state}`)
  const woken = async (): Promise<RunSpec[]> => {
    await calm(s)
    return Promise.all((await wakesOf(s, { sessionId: session } as RunSpec)).map(({ id }) => s.works(id)))
  }
  const there = async () => {
    await calm(s)
    return (await turnsOf(s)).map(({ message }) => message)
  }
  const copies = async () => (await s.platform.db.query<{ n: number }>(`select count(*)::int as n from subagents_asks where main_session = $1`, [session])).rows[0]!.n
  return { tell, read, write, use, open, press, rows, states, woken, there, copies, copy: (not: readonly string[] = []) => askRun(s, not) }
}
