import type { Hono } from 'hono'
import { z } from 'zod'
import { HttpError, newId, ToolRefused, whole, type AccountId, type Env, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import { nfc } from '../../platform/whole.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader } from '../workspace/index.ts'
import { lockReading } from './controls.ts'
import { APP, couldBeSeen, lockConversation, type EntryFile, type Origin, type RecordEntry } from './entries.ts'
import { CAPS, factLine } from './prompt.ts'
import { sentencesOf } from './sentences.ts'
import type { Voice } from './voice.ts'
import { firstWords, tokens } from './words.ts'

const MOST_CHARS = 500
const MOST_LISTED = 40
const START = 'start with “Remember:” or “Nhớ:”.'
const CORRECT = 'correct:'
const GONE = 'I don’t remember this any more. To have me remember it again, write “Remember:” and the text in the conversation.'
const NOTHING_BACK = 'I took nothing back. Send “undo” again if you mean what I just remembered.'

const PAUSED = 'remembering is paused. I don’t save new things, but I still use what I remembered before. You can turn it on again in the Bot settings.'

const correctBody = z.strictObject({ id: z.string().regex(/^[\w-]{8,64}$/), text: z.string().max(20_000).refine(text => !text.includes('\0'), 'This has a character that can’t be saved.').transform(whole) })
const pauseBody = z.strictObject({ on: z.boolean() })

export type Fact = { id: string; text: string; savedAt: string }

export type ClosedFact = Fact & { closedAt: string; replacedBy: string | null }

type FactRow = { id: string; entry_id: string; text: string; saved_at: Date; closed_at: Date | null; replaced_by: string | null }

type Message = { id: string; channel: string }

type Written = Message & { belongsTo?: string | null; text: string | null; origin: Origin; content: { files?: EntryFile[] } }

export type Facts = {
  isPlain(typed: string): boolean
  canUndo(accountId: AccountId, typed: string): Promise<boolean>
  hear(tx: Tx, accountId: AccountId, message: Written, writtenAt: Date | null): Promise<boolean>
  unsaved(tx: Tx, accountId: AccountId, message: Written, isOn: boolean): Promise<void>
  save(tx: Tx, accountId: AccountId, turnId: string, messageId: string, sentences: readonly number[] | undefined): Promise<string>
  routes(app: Hono<Env>, { requireAccount, requireReader }: Pick<IdentityHandle, 'requireAccount' | 'requireReader'>, isOn: (accountId: AccountId) => boolean): void
}

function plainIn(text: string | null): { is: 'fact' | 'unclear'; rest: string } | null {
  const [, word, rest] = /^\s*(remember|ghi\s+nhớ|nhớ|ghi\s+nho|nho)\s*[:：]([\s\S]*)$/iu.exec(nfc(text ?? '')) ?? []
  return word && rest !== undefined ? { is: word.toLowerCase() === 'nho' ? 'unclear' : 'fact', rest: rest.trim() } : null
}

export const noteIn = (text: string): string => {
  const plain = plainIn(text)
  return plain?.is === 'fact' && plain.rest ? plain.rest : text
}

const isUndo = (text: string): boolean => /^\s*\/?(?:undo|hoàn\s+tác)[\s.!]*$/iu.test(nfc(text))

export const SAID_NOW = `coalesce(replace(e.text, substr(e.text, e.corrected_from, e.corrected_chars), '…'), e.text)`

const factOf = ({ id, text, saved_at }: FactRow): Fact => ({ id, text, savedAt: saved_at.toISOString() })

const closedOf = (row: FactRow & { closed_at: Date }): ClosedFact => ({ ...factOf(row), closedAt: row.closed_at.toISOString(), replacedBy: row.replaced_by })

export async function factsOf(db: Queryable, accountId: AccountId): Promise<Fact[]> {
  const { rows } = await db.query<FactRow>('select id, text, saved_at from bot_facts where account_id = $1 and closed_at is null order by saved_at, id', [accountId])
  return rows.map(factOf)
}

export async function closedFactsOf(db: Queryable, accountId: AccountId): Promise<ClosedFact[]> {
  const { rows } = await db.query<FactRow & { closed_at: Date }>('select id, text, saved_at, closed_at, replaced_by from bot_facts where account_id = $1 and closed_at is not null order by closed_at desc, id', [accountId])
  return rows.map(closedOf)
}

async function pausedSince(db: Queryable, accountId: AccountId): Promise<string | null> {
  const { rows } = await db.query<{ at: Date | null }>('select remembering_paused_at as at from bot_people where account_id = $1', [accountId])
  return rows[0]?.at?.toISOString() ?? null
}

async function hasRoom(tx: Tx, accountId: AccountId, text: string, without: string | null): Promise<boolean> {
  const lines = [...(await factsOf(tx, accountId)).filter(fact => fact.id !== without).map(fact => fact.text), text].map(factLine)
  return lines.reduce((sum, line) => sum + tokens(line) + 1, 0) <= CAPS.facts
}

async function whyNot(tx: Tx, accountId: AccountId, text: string, without: string | null = null): Promise<string | null> {
  await lockReading(tx, accountId)
  if (await pausedSince(tx, accountId)) return PAUSED
  if (text.length > MOST_CHARS) return `it is longer than ${MOST_CHARS} characters. Send a shorter one.`
  return (await hasRoom(tx, accountId, text, without)) ? null : 'I have no room left for more. Delete something I remember in the Bot settings first.'
}

const newest = async (tx: Queryable, accountId: AccountId, but: string | null): Promise<{ line: string; entry_id: string } | null> => (await tx.query<{ line: string; entry_id: string }>(
  `select said.id as line, f.entry_id from bot_facts f join bot_entries said on said.account_id = f.account_id and said.key = 'fact:' || f.entry_id
   where f.account_id = $1 and f.closed_at is null and not exists (
     select 1 from bot_entries later where later.account_id = f.account_id and later.kind not in ('card', 'notice') and later.id is distinct from $2
       and (later.at, later.seq) > (said.at, said.seq) and not (later.author = 'legan' and coalesce(later.content->'replies' ? f.entry_id, false))
       and not exists (select 1 from bot_entries kept where kept.account_id = f.account_id and kept.key = 'unsaved:' || coalesce(substring(later.key from '^unsaved:(.*)$'), later.id) and kept.text = $3))
   order by said.at desc, said.seq desc limit 1`,
  [accountId, but, NOTHING_BACK],
)).rows[0] ?? null

async function pointsTo(tx: Tx, accountId: AccountId, to: string, last: { line: string; entry_id: string }): Promise<boolean> {
  if (to === last.line || to === last.entry_id) return true
  return (await tx.query("select 1 from bot_entries where account_id = $1 and id = $2 and author = 'legan' and key like 'unsaved:%' and text = $3", [accountId, to, NOTHING_BACK])).rowCount === 1
}

async function takeBack(tx: Tx, accountId: AccountId, entryId: string): Promise<string> {
  await lockReading(tx, accountId)
  const { rows } = await tx.query<{ now: string; id: string | null; entry_id: string; text: string; key: string; said: string | null }>(
    `select f.id as now, o.id, o.entry_id, o.text, e.key, e.text as said from bot_facts f left join bot_facts o on o.replaced_by = f.id left join bot_entries e on e.id = o.entry_id
     where f.account_id = $1 and f.entry_id = $2 and f.closed_at is null`,
    [accountId, entryId],
  )
  const fact = rows[0]
  if (!fact) return NOTHING_BACK
  if (fact.id !== null) {
    if (!(await hasRoom(tx, accountId, fact.text, fact.now))) return 'I took nothing back, because I have no room for what I remembered before. Delete something I remember in the Bot settings first.'
    await tx.query('update bot_facts set closed_at = null, replaced_by = null where id = $1', [fact.id])
    await tx.query('update bot_entries set apart = $2, corrected_from = null, corrected_chars = null where id = $1', [fact.entry_id, fact.key.startsWith(CORRECT) || plainIn(fact.said) !== null])
  }
  await tx.query('delete from bot_facts where id = $1', [fact.now])
  return fact.id === null ? 'All right, I’ve forgotten it.' : 'All right, I remember what I did before that change.'
}

export function createFacts({ db, clock }: Pick<Platform, 'db' | 'clock'>, record: RecordEntry, voice: Voice): Facts {
  async function keep(tx: Tx, accountId: AccountId, message: Message, text: string, said = `Remembered: “${text}”\n\nSend “undo” to take it back.`): Promise<Fact> {
    const now = clock.now()
    const id = newId('fact', now.getTime())
    await tx.query('insert into bot_facts (id, account_id, entry_id, text, saved_at) values ($1, $2, $3, $4, $5)', [id, accountId, message.id, text, now])
    const line = await voice.say(tx, accountId, { key: `fact:${message.id}`, channel: message.channel, text: said, belongsTo: message.id })
    await tx.query('update bot_entries set apart = true where id = $1', [line])
    return { id, text, savedAt: now.toISOString() }
  }

  async function correct(tx: Tx, { person: accountId, workspace }: Reader, factId: string, { id, text: typed }: z.infer<typeof correctBody>): Promise<{ fact: Fact; closed: ClosedFact }> {
    const text = typed.trim()
    const key = `${CORRECT}${id}`
    await lockConversation(tx, accountId)
    await lockReading(tx, accountId)
    const { rows: made } = await tx.query<{ id: string }>('select id from bot_entries where account_id = $1 and key = $2', [accountId, key])
    const { rows } = await tx.query<FactRow>('select id, entry_id, text, saved_at, closed_at, replaced_by from bot_facts where account_id = $1 and (id = $2 or entry_id = $3)', [accountId, factId, made[0]?.id ?? null])
    const old = rows.find(row => row.id === factId)
    const repeated = made[0] && rows.find(row => row.entry_id === made[0]?.id)
    if (!old || (made[0] && !repeated)) throw new HttpError(404, 'not_found', GONE)
    if (repeated && old.closed_at && old.replaced_by === repeated.id) return { fact: factOf(repeated), closed: closedOf({ ...old, closed_at: old.closed_at }) }
    if (old.closed_at || made[0]) throw new HttpError(409, 'already_corrected', 'This was corrected already. Press Cancel to see what I remember now.')
    if (text === old.text) throw new HttpError(422, 'not_saved', 'I remember exactly this already. Change the text, or press Cancel.')
    const why = text ? await whyNot(tx, accountId, text, old.id) : 'nothing is written. Write what to remember.'
    if (why) throw new HttpError(why === PAUSED ? 409 : 422, why === PAUSED ? 'remembering_paused' : 'not_saved', `I didn’t change this, because ${why}`)
    const now = clock.now()
    const message = await record(tx, accountId, { key, kind: 'message', author: 'person', origin: 'own', channel: APP, text, content: { files: [] }, workspace, at: now })
    const fact = await keep(tx, accountId, { id: message, channel: APP }, text, `Corrected: “${text}”\n\nSend “undo” to go back to what I remembered before.`)
    await tx.query('update bot_facts set closed_at = $2, replaced_by = $3 where id = $1', [old.id, now, fact.id])
    await tx.query('update bot_entries set apart = true where id = $1', [message])
    const { rows: from } = await tx.query<{ text: string | null }>('select text from bot_entries where id = $1', [old.entry_id])
    const isWhole = from[0]?.text?.trim() === old.text
    await tx.query('update bot_entries set apart = apart or $3, corrected_from = nullif(strpos(text, $2), 0), corrected_chars = char_length($2) where id = $1', [old.entry_id, old.text, isWhole])
    return { fact, closed: closedOf({ ...old, closed_at: now, replaced_by: fact.id }) }
  }

  const say = (tx: Tx, accountId: AccountId, message: Message, text: string) => voice.say(tx, accountId, { key: `unsaved:${message.id}`, channel: message.channel, text, belongsTo: message.id, ownOnly: true })

  return {
    isPlain: typed => plainIn(typed) !== null,

    canUndo: async (accountId, typed) => isUndo(typed) && (await newest(db, accountId, null)) !== null,

    async hear(tx, accountId, message, writtenAt) {
      const text = message.text?.trim() ?? ''
      if (isUndo(text)) {
        const last = await newest(tx, accountId, message.id)
        const taken = last !== null && (!message.belongsTo || (await pointsTo(tx, accountId, message.belongsTo, last))) && (await couldBeSeen(tx, last.line, { channel: message.channel, writtenAt }))
        await say(tx, accountId, message, taken ? await takeBack(tx, accountId, last.entry_id) : NOTHING_BACK)
        return true
      }
      const plain = plainIn(text)
      if (!plain) return false
      if (plain.is === 'unclear') {
        await say(tx, accountId, message, 'I saved nothing, because “Nho:” can mean something else. To have me remember it, write “Ghi nho: …”. If you meant something else, send it again without “Nho:” in front.')
        return true
      }
      const why = plain.rest ? await whyNot(tx, accountId, text) : 'nothing comes after the colon. Write what to remember in the same message.'
      if (why) {
        await say(tx, accountId, message, `I didn’t remember this, because ${why}`)
        return true
      }
      await keep(tx, accountId, message, text)
      await tx.query('update bot_entries set apart = true where id = $1', [message.id])
      return true
    },

    async unsaved(tx, accountId, message, isOn) {
      if (!plainIn(message.text)) return
      const why = message.content.files?.length ? `it came with a file. Type it as a message of its own, and ${START}`
        : message.origin === 'outside' ? `it is forwarded or quotes someone. Type it yourself, and ${START}`
        : isOn ? null : 'I can’t remember things for this account yet. It became a piece of work.'
      if (why) await say(tx, accountId, message, `I didn’t remember this, because ${why}`)
    },

    async save(tx, accountId, turnId, messageId, sentences) {
      const { rows } = await tx.query<Message & { text: string; outside: boolean; line: string | null; fact: string | null }>(
        `select e.id, e.channel, e.text, t.outside, said.id as line, f.text as fact
         from bot_turns t join bot_turn_entries m on m.turn_id = t.id join bot_entries e on e.id = m.entry_id
           left join bot_entries said on said.account_id = e.account_id and said.key = 'fact:' || e.id left join bot_facts f on f.entry_id = e.id and f.closed_at is null
         where t.id = $1 and t.account_id = $2 and e.id = $3 and e.kind = 'message' and e.author = 'person' and e.origin = 'own' and e.text is not null and e.content->'files' = '[]'`,
        [turnId, accountId, messageId],
      )
      const message = rows[0]
      if (!message) throw new ToolRefused(`${messageId} can’t be used. Use only a message under “Answer these now” that the person typed.`)
      const said = message.text
      const parts = sentencesOf(said)
      const listed = `Call save_fact again with the numbers of the sentences, next to each other:\n${parts.slice(0, MOST_LISTED).map(({ from, to }, n) => `${n + 1}. ${firstWords(said.slice(from, to))}`).join('\n')}`
      if (parts.length > 1 && !sentences) return `Nothing is saved yet. ${listed}`
      const chosen = [...new Set(sentences ?? [1])].toSorted((a, b) => a - b)
      const first = parts[(chosen[0] ?? 0) - 1]
      const last = parts[(chosen.at(-1) ?? 0) - 1]
      if (!first || !last || chosen.some((n, i) => i > 0 && n !== (chosen[i - 1] ?? 0) + 1)) throw new ToolRefused(`These numbers don’t fit. ${listed}`)
      const text = said.slice(first.from, last.to)
      if (message.fact === text) return 'Remembered already, and the person was told.'
      if (message.fact !== null) throw new ToolRefused('One part of this message is remembered already. Ask the person to send the rest as “Remember: …”.')
      if (message.line !== null) throw new ToolRefused('The person took this back. Don’t save it again.')
      if (message.outside) throw new ToolRefused('Nothing can be saved in this answer, because it read text from someone else. Ask the person to send it as “Remember: …”.')
      const why = await whyNot(tx, accountId, text)
      if (why) throw new ToolRefused(`Not saved, because ${why} Tell the person.`)
      await keep(tx, accountId, message, text)
      return 'Remembered. Legan has told the person, so don’t repeat it.'
    },

    routes(app, { requireAccount, requireReader }, isOn) {
      app.get('/bot/facts', async c => {
        const accountId = await requireAccount(c)
        const [facts, closed, paused] = await Promise.all([factsOf(db, accountId), closedFactsOf(db, accountId), pausedSince(db, accountId)])
        return c.json({ facts, count: facts.length, closed, pausedSince: paused }, 200, { 'cache-control': 'no-store' })
      })
      app.put('/bot/facts/pause', async c => {
        const accountId = await requireAccount(c)
        const { on } = pauseBody.parse(await c.req.json())
        const paused = await db.tx(async tx => {
          await lockReading(tx, accountId)
          await tx.query('update bot_people set remembering_paused_at = case when $2 then coalesce(remembering_paused_at, $3) end where account_id = $1', [accountId, on, clock.now()])
          return pausedSince(tx, accountId)
        })
        return c.json({ pausedSince: paused })
      })
      app.post('/bot/facts/:id/correct', async c => {
        const reader = await requireReader(c)
        if (!isOn(reader.person)) throw new HttpError(403, 'conversation_off', 'Legan can’t remember things for this account yet.')
        const wanted = correctBody.parse(await c.req.json())
        return c.json(await db.tx(tx => correct(tx, reader, c.req.param('id'), wanted)), 201)
      })
      app.delete('/bot/facts/:id', async c => {
        const accountId = await requireAccount(c)
        const { rowCount } = await db.tx(async tx => {
          await lockConversation(tx, accountId)
          return tx.query('delete from bot_facts where account_id = $1 and id = $2', [accountId, c.req.param('id')])
        })
        if (!rowCount) throw new HttpError(404, 'not_found', GONE)
        return c.body(null, 204)
      })
    },
  }
}
