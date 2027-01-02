import { createHash, randomBytes } from 'node:crypto'
import type { Hono } from 'hono'
import { z } from 'zod'
import { answerTools, HttpError, tool, ToolRefused, takesUpTo, type AccountId, type Env, type Platform, type Queryable, type Tool, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { SAID_NOW, type Facts } from './facts.ts'
import { listOf } from './hidden.ts'
import { mark, marksIn } from './marks.ts'
import type { Reader, Shown } from './reading.ts'
import { partAround, wantedIn } from './searching.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Steps } from './steps.ts'
import { folded } from '../../platform/whole.ts'
import { clockTime, idsIn, tokens } from './words.ts'

const MAX_REQUEST_BYTES = 64 * 1024
const MESSAGES = { rows: 40, tokens: 1000 } as const

const words = z.string().max(200)
const workId = z.string().trim().min(1).max(128)
const change = workId.optional().describe('To edit one document named in the person’s words, give its id. For other work give "none"; a document they name in their own words, outside quotation marks, goes along to read.')
const asking = z.array(workId).min(1).max(5).describe('The ids of the messages that ask for it, for example ent_1.')

type Turn = { id: string; account_id: AccountId; hash: string; zone: string | null; may_read: boolean }

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const closed = () => new HttpError(401, 'tools_closed', 'These tools are closed, because the answer that used them has ended.')

export async function findMessages(db: Queryable, turn: Pick<Turn, 'id' | 'account_id' | 'zone'>, asked: string, now: Date, reader: Pick<Reader, 'closedParts' | 'unknownOrigin'>): Promise<Shown> {
  const wanted = wantedIn(asked)
  if (!wanted.length) throw new ToolRefused('Say which words to look for.')
  const { rows: all } = await db.query<{ author: 'person' | 'legan'; at: Date; text: string; own_only: boolean | null; used_web: boolean | null; item_id: string | null; items: string[]; behind: string[] | null }>(
    `select author, at, ${SAID_NOW} as text, own_only, e.item_id, e.content->'behind' as behind, e.content->'usedWeb' as used_web, array_remove(array_append(array(select jsonb_array_elements_text(coalesce(e.content->'items', '[]'))), e.item_id), null) as items from bot_entries e
     where account_id = $1 and folded is not null and not apart
       and not exists (select 1 from unnest($2::text[]) as word where strpos(e.folded, word) = 0)
       and not exists (select 1 from bot_turn_entries t where t.entry_id = e.id and t.turn_id = $3)
     order by at desc, seq desc limit $4`,
    [turn.account_id, wanted, turn.id, MESSAGES.rows],
  )
  const written = all.map(row => ({ row, at: row.at, ids: row.author === 'legan' ? [...listOf(reader, row.behind), ...row.items, ...idsIn(row.text)] : [] }))
  const isClosed = await reader.closedParts(turn.account_id, written)
  const rows = written.filter(one => !one.ids.some(id => isClosed(one, id))).map(({ row }) => row)
  const kept: string[] = []
  let usedWeb = false
  const given = new Set<string>()
  let left: number = MESSAGES.tokens - 60
  for (const row of rows) {
    const plain = folded(row.text)
    if (!wanted.every(word => plain.includes(word))) continue
    const said = `${row.author === 'person' ? 'Person' : 'You'}, ${clockTime(row.at, now, turn.zone)}: ${partAround(row.text, wanted)}`
    left -= tokens(said) + 1
    if (left < 0) break
    kept.push(said)
    usedWeb ||= row.author === 'legan' && row.used_web === true
    for (const id of row.author === 'legan' ? listOf(reader, row.behind) : []) given.add(id)
  }
  return { outside: false, usedWeb, given: [...given], ownOnly: rows.every(row => row.author === 'person' || (row.own_only === true && row.item_id === null)), text: kept.length ? `Newest first:\n${mark('earlier messages', kept.join('\n'))}` : 'No earlier message has all these words. Try fewer or other words.' }
}

export function createTools({ db, clock }: Platform, runs: Pick<RunsHandle, 'chatTools' | 'chatToolsPath'>, records: Pick<WorkspaceHandle, 'withOrigins'>, reader: Reader, steps: Pick<Steps, 'propose'>, facts: Pick<Facts, 'save'>): { routes(app: Hono<Env>): void } {
  async function shown(turn: Turn, reading: Promise<Shown>, readsWords = false): Promise<string> {
    const { text, outside, ownOnly = !outside, usedWeb = false, given = [], opened = [] } = await reading
    const behind = await records.withOrigins(turn.account_id, given)
    await db.tx(async (tx: Tx) => {
      const { rowCount } = await tx.query("update bot_turns set has_read = true, used_web = used_web or $9, outside = outside or $3, outside_read = outside_read or ($3 and $4), own_only = own_only and $5, behind = case when behind is not null then array(select distinct unnest(behind || $6::text[])) end, marks = marks || $7::text[], opened = opened || array(select id from unnest($8::text[]) as id where id <> all(opened)) where id = $1 and tools_hash = $2 and state = 'running'", [turn.id, turn.hash, outside, readsWords, ownOnly, behind, marksIn(text), opened, usedWeb])
      if (!rowCount) throw closed()
      const { rows } = await tx.query<{ on: boolean }>('insert into bot_people (account_id, last_read_at) values ($1, $2) on conflict (account_id) do update set last_read_at = excluded.last_read_at returning may_read as on', [turn.account_id, clock.now()])
      if (!rows[0]?.on) throw new ToolRefused('The person has just turned reading off.')
    })
    return text
  }

  const whileOpen = (turn: Turn, act: (tx: Tx) => Promise<string>): Promise<string> => db.tx(async tx => {
    const { rowCount } = await tx.query("select 1 from bot_turns where id = $1 and tools_hash = $2 and state = 'running' for update", [turn.id, turn.hash])
    if (!rowCount) throw closed()
    return act(tx)
  })

  const noted = (turn: Turn, item: string | null, messages: readonly string[], edit?: string) => whileOpen(turn, tx => steps.propose(tx, turn.account_id, turn.id, item, messages, edit))

  const steering = (turn: Turn): Tool[] => [
    tool('start_work', 'Start one new piece of work from the person’s own messages. Legan copies their words. A yes to what you proposed is new work too, unless an open item is already about that same document or matter.', {
      reads: false,
      input: z.strictObject({ messages: asking, change }),
      use: given => noted(turn, null, given.messages, given.change),
    }),
    tool('continue_work', 'Add the person’s own messages to an open item, so that work on it goes on. Legan copies their words. Use it only for what that item is already about, or to answer a question from that item. If they name the item and no document, give change "none" and look for no document: the work starts with what the item has. A yes to a proposal about another document or matter is new work: call start_work, even if this item waits for an answer or asked for something similar.', {
      reads: false,
      input: z.strictObject({ item: workId.describe('The id of the item, for example ISS-1.'), messages: asking, change }),
      use: given => noted(turn, given.item, given.messages, given.change),
    }),
    tool('save_fact', 'Remember one of the person’s own messages for every later answer. Legan copies their words. If the words mean nothing on their own, such as “yes, always do that”, ask for one full sentence and save that instead.', {
      reads: false,
      input: z.strictObject({ message: workId.describe('The id of the message, for example ent_1.'), sentences: z.array(z.number().int().min(1)).min(1).max(40).optional().describe('The numbers of the sentences to save. Leave it out first, and Legan shows the numbers if there are several.') }),
      use: given => whileOpen(turn, tx => facts.save(tx, turn.account_id, turn.id, given.message, given.sentences)),
    }),
  ]

  const reading = (turn: Turn): Tool[] => [
    tool('find_work', 'Find the person’s work by words in its title or id: items, documents, decks and projects, newest first. Empty words list the newest work.', {
      reads: true,
      input: z.strictObject({ words }),
      use: given => shown(turn, reader.find(turn.account_id, given.words)),
    }),
    tool('read_work', 'Read one item with its comments and how its newest work ended, one document or deck, or one project. Give file as well to read a file named there. Long texts come in parts.', {
      reads: true,
      input: z.strictObject({ id: workId.describe('The id that find_work gave, for example ISS-1.'), file: workId.optional().describe('The id of a file that read_work named in this work.'), from: z.number().int().min(0).default(0).describe('Where to go on in a long text.') }),
      use: ({ id, file = null, from }) => shown(turn, reader.read({ workspace: turn.account_id, person: turn.account_id }, id, { file, from }).then(read => {
        if (!read) throw new ToolRefused(`${file ?? id} is not here. Use find_work to see what is.`)
        return read
      }), true),
    }),
    tool('find_messages', 'Find earlier messages of this conversation that have all these words, with or without accents.', {
      reads: true,
      input: z.strictObject({ words }),
      use: given => shown(turn, findMessages(db, turn, given.words, clock.now(), reader)),
    }),
  ]

  const toolsOf = (turn: Turn): Tool[] => [...(turn.may_read ? reading(turn) : []), ...steering(turn)]

  runs.chatTools(async (tx, run) => {
    const token = `bot_${randomBytes(32).toString('base64url')}`
    const { rows } = await tx.query<Turn>(
      `update bot_turns set tools_hash = $3 where id = $1 and account_id = $2 and state = 'running'
       returning id, account_id, tools_hash as hash, coalesce((select p.may_read from bot_people p where p.account_id = $2), true) as may_read`,
      [run.sessionId, run.accountId, sha256(token)],
    )
    return rows[0] ? { path: `/api${runs.chatToolsPath}`, token, allow: toolsOf(rows[0]).map(({ name }) => `mcp__legan__${name}`) } : null
  })

  async function turnOf(authorization: string | undefined): Promise<Turn> {
    const token = /^Bearer (bot_[\w-]{43})$/.exec(authorization ?? '')?.[1]
    const { rows } = token ? await db.query<Turn>(
      `select t.id, t.account_id, t.tools_hash as hash, t.now->>'zone' as zone, coalesce(p.may_read, true) as may_read from bot_turns t left join bot_people p on p.account_id = t.account_id
       where t.tools_hash = $1 and t.state = 'running'`,
      [sha256(token)],
    ) : { rows: [] }
    if (!rows[0]) throw closed()
    return rows[0]
  }

  return {
    routes(app) {
      app.all(runs.chatToolsPath, takesUpTo(MAX_REQUEST_BYTES), async c => {
        if (c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) throw closed()
        const turn = await turnOf(c.req.header('authorization'))
        if (c.req.method !== 'POST') return c.body(null, 405)
        const reply = await answerTools(await c.req.text(), toolsOf(turn))
        c.header('cache-control', 'no-store')
        return reply ? c.json(reply) : c.body(null, 202)
      })
    },
  }
}
