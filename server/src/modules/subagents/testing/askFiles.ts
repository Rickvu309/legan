import type { FileId } from '../../../platform/index.ts'
import { fixtureOf, markOutside } from '../../files/testing/marks.ts'
import type { RunSpec } from '../../machines/index.ts'
import { asker, office, oldChat, send } from './asks.ts'
import type { Bench } from './bench.ts'
import { makes } from './makes.ts'
import { copyOf } from './reviews.ts'
import { PRICES, TO } from './work.ts'

export const ASKS = 'Is the plan right?'
export type Body = string | Uint8Array
export type Given = { fileId: FileId; path: string; document?: string }

export async function put(s: Pick<Bench, 'files' | 'me' | 'platform'>, name: string, body: Body, document?: string): Promise<Given> {
  const { id } = await s.files.put(s.me, { name, body: typeof body === 'string' ? new TextEncoder().encode(body) : body, source: 'upload' })
  await s.files.text(s.me, id)
  await markOutside(s.platform.db, id, false)
  return { fileId: id, path: `inputs/${name}`, ...(document && { document }) }
}

export const fixture = async (s: Bench, name: string): Promise<Given> => put(s, name, await fixtureOf(name))

export async function withFiles(files: Record<string, Body> = { 'plan.md': 'The plan: 700.' }, more: { document?: string } = {}) {
  const s = await office()
  await oldChat(s, TO)
  const inputs: Given[] = []
  for (const [name, body] of Object.entries(files)) inputs.push(await put(s, name, body, more.document))
  return { s, main: await asker(s, { inputs }), inputs }
}

export async function withMade(name: string, body: string) {
  const s = await office()
  await oldChat(s, TO)
  const main = await asker(s)
  const made: Given = { fileId: await makes(s, main, name, body) as FileId, path: name }
  return { s, main, made }
}

type Kind = 'ask' | 'review' | 'work'
export const sendWith = (s: Bench, main: RunSpec, files: readonly string[], kind: Kind = 'ask', message = ASKS, chat = PRICES) => send(s, main, 'message_chat', { messages: [{ chat, message, kind, files }] })

export async function roundWith(s: Bench, main: RunSpec, files: readonly string[], text: string, kind: Kind = 'review', message = ASKS): Promise<{ copy: RunSpec; told: string }> {
  const reply = sendWith(s, main, files, kind, message).told()
  const copy = await Promise.race([copyOf(s), reply.then(({ text: early }) => { throw new Error(early) })])
  await s.done(copy, { text })
  return { copy, told: (await reply).text }
}

export const mark = (s: Pick<Bench, 'platform'>, { fileId }: Given) => markOutside(s.platform.db, fileId)

export const askedWith = async (s: Pick<Bench, 'platform'>, main: RunSpec) => (await s.platform.db.query<{ run: string; tries: number; files: { name: string; carried?: true }[] }>('select run_id as run, tries, files from subagents_asks where main_session = $1 order by n', [main.sessionId])).rows.map(({ run, tries, files }) => ({ run, tries, names: files.filter(({ carried }) => !carried).map(({ name }) => name) }))

export async function untilAsked(s: Bench, main: RunSpec, nth = 1): Promise<string> {
  for (let i = 0; i < 300; i++) {
    const row = (await askedWith(s, main))[nth - 1]
    if (row) return row.run
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('The question never came.')
}
