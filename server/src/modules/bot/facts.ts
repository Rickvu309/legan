import type { Hono } from 'hono'
import { HttpError, newId, ToolRefused, type AccountId, type Env, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { couldBeSeen, type EntryFile, type Origin } from './entries.ts'
import { CAPS, factLine } from './prompt.ts'
import { sentencesOf } from './sentences.ts'
import type { Voice } from './voice.ts'
import { firstWords, tokens } from './words.ts'

const MOST_CHARS = 500
const MOST_LISTED = 40
const START = 'start with “Remember:” or “Nhớ:”.'

export type Fact = { id: string; text: string; savedAt: string }

type Message = { id: string; channel: string }

type Written = Message & { text: string | null; origin: Origin; content: { files?: EntryFile[] } }

export type Facts = {
  isPlain(typed: string): boolean
  canUndo(accountId: AccountId, typed: string): Promise<boolean>
  hear(tx: Tx, accountId: AccountId, message: Written, writtenAt: Date | null): Promise<boolean>
  unsaved(tx: Tx, accountId: AccountId, message: Written, isOn: boolean): Promise<void>
  save(tx: Tx, accountId: AccountId, turnId: string, messageId: string, sentences: readonly number[] | undefined): Promise<string>
  routes(app: Hono<Env>, requireAccount: IdentityHandle['requireAccount']): void
}

function plainIn(text: string | null): { is: 'fact' | 'unclear'; rest: string } | null {
  const [, word, rest] = /^\s*(remember|ghi\s+nhớ|nhớ|ghi\s+nho|nho)\s*[:：]([\s\S]*)$/iu.exec((text ?? '').normalize('NFC')) ?? []
  return word && rest !== undefined ? { is: word.toLowerCase() === 'nho' ? 'unclear' : 'fact', rest: rest.trim() } : null
}

const isUndo = (text: string): boolean => /^\s*\/?(?:undo|hoàn\s+tác)[\s.!]*$/iu.test(text.normalize('NFC'))

export async function factsOf(db: Queryable, accountId: AccountId): Promise<Fact[]> {
  const { rows } = await db.query<{ id: string; text: string; saved_at: Date }>('select id, text, saved_at from bot_facts where account_id = $1 order by saved_at, id', [accountId])
  return rows.map(({ id, text, saved_at }) => ({ id, text, savedAt: saved_at.toISOString() }))
}

export async function deleteMessage(tx: Tx, accountId: AccountId, entryId: string): Promise<boolean> {
  const { rows } = await tx.query<{ id: string }>("delete from bot_entries where account_id = $1 and (id = $2 or key = 'fact:' || $2) returning id", [accountId, entryId])
  return rows.some(row => row.id === entryId)
}

async function whyNot(tx: Tx, accountId: AccountId, text: string): Promise<string | null> {
  if (text.length > MOST_CHARS) return `it is longer than ${MOST_CHARS} characters. Send a shorter one.`
  await tx.query('insert into bot_people (account_id) values ($1) on conflict do nothing', [accountId])
  await tx.query('select 1 from bot_people where account_id = $1 for update', [accountId])
  const lines = [...(await factsOf(tx, accountId)).map(fact => fact.text), text].map(factLine)
  return lines.reduce((sum, line) => sum + tokens(line) + 1, 0) > CAPS.facts ? 'I have no room left for more. Delete something I remember first.' : null
}

const newest = async (tx: Queryable, accountId: AccountId, but: string | null): Promise<{ line: string; entry_id: string } | null> => (await tx.query<{ line: string; entry_id: string }>(
  `select said.id as line, f.entry_id from bot_facts f join bot_entries said on said.account_id = f.account_id and said.key = 'fact:' || f.entry_id
   where f.account_id = $1 and not exists (
     select 1 from bot_entries later where later.account_id = f.account_id and later.kind not in ('card', 'notice') and later.id is distinct from $2
       and (later.at, later.seq) > (said.at, said.seq) and not (later.author = 'legan' and coalesce(later.content->'replies' ? f.entry_id, false)))
   order by said.at desc, said.seq desc limit 1`,
  [accountId, but],
)).rows[0] ?? null

export function createFacts({ db, clock }: Pick<Platform, 'db' | 'clock'>, voice: Voice): Facts {
  async function keep(tx: Tx, accountId: AccountId, message: Message, text: string): Promise<void> {
    const now = clock.now()
    await tx.query('insert into bot_facts (id, account_id, entry_id, text, saved_at) values ($1, $2, $3, $4, $5)', [newId('fact', now.getTime()), accountId, message.id, text, now])
    const line = await voice.say(tx, accountId, { key: `fact:${message.id}`, channel: message.channel, text: `Remembered: “${text}”\n\nSend “undo” to take it back.`, belongsTo: message.id })
    await tx.query('update bot_entries set apart = true where id = $1', [line])
  }

  const say = (tx: Tx, accountId: AccountId, message: Message, text: string) => voice.say(tx, accountId, { key: `unsaved:${message.id}`, channel: message.channel, text, belongsTo: message.id, ownOnly: true })

  return {
    isPlain: typed => plainIn(typed) !== null,

    canUndo: async (accountId, typed) => isUndo(typed) && (await newest(db, accountId, null)) !== null,

    async hear(tx, accountId, message, writtenAt) {
      const text = message.text?.trim() ?? ''
      if (isUndo(text)) {
        const last = await newest(tx, accountId, message.id)
        const taken = last !== null && (await couldBeSeen(tx, last.line, { channel: message.channel, writtenAt }))
        if (taken) await tx.query('delete from bot_facts where account_id = $1 and entry_id = $2', [accountId, last.entry_id])
        await say(tx, accountId, message, taken ? 'All right, I’ve forgotten it.' : 'I took nothing back. Send “undo” again if you mean what I just remembered.')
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
           left join bot_entries said on said.account_id = e.account_id and said.key = 'fact:' || e.id left join bot_facts f on f.entry_id = e.id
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

    routes(app, requireAccount) {
      app.get('/bot/facts', async c => {
        const facts = await factsOf(db, await requireAccount(c))
        return c.json({ facts, count: facts.length }, 200, { 'cache-control': 'no-store' })
      })
      app.delete('/bot/facts/:id', async c => {
        const { rowCount } = await db.query('delete from bot_facts where account_id = $1 and id = $2', [await requireAccount(c), c.req.param('id')])
        if (!rowCount) throw new HttpError(404, 'not_found', 'Legan doesn’t remember this any more.')
        return c.body(null, 204)
      })
    },
  }
}
