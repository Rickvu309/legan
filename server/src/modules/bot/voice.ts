import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { record, type Choice } from './entries.ts'
import { firstWords } from './words.ts'

const SAY_TOPIC = 'bot.say'

export type Spoken = { accountId: AccountId; key: string; channel: string; text: string; origin: 'legan' | 'outside'; replyTo: string[] }

export type Speak = (spoken: Spoken) => Promise<void>

type Say = { key: string; channel: string; text: string; belongsTo?: string | null; answers?: string[]; items?: string[]; origin?: 'legan' | 'outside'; question?: { reason: string; answers: Choice[] | null; expiresAt: Date } }

export type Voice = { say(tx: Tx, accountId: AccountId, say: Say): Promise<string> }

export function createVoice(platform: Platform, speak: () => Speak | null): Voice {
  const { db, clock, outbox } = platform

  outbox.on<{ accountId: AccountId; key: string }>(SAY_TOPIC, async ({ payload: { accountId, key } }) => {
    const { rows } = await db.query<{ channel: string; text: string; origin: 'legan' | 'outside'; refs: string[] | null; quoted: string[] }>(
      `select e.channel, e.text, e.origin, b.refs,
         array(select a.text from bot_entries a where a.account_id = e.account_id and e.content->'replies' ? a.id and a.text is not null order by a.at, a.seq) as quoted
       from bot_entries e left join bot_entries b on b.id = e.belongs_to
       where e.account_id = $1 and e.key = $2`,
      [accountId, key],
    )
    const entry = rows[0]
    if (!entry || entry.channel === 'app') return
    const quotes = entry.quoted.length > 1 ? `${entry.quoted.map(text => `“${firstWords(text)}”`).join('\n')}\n\n` : ''
    await speak()?.({ accountId, key, channel: entry.channel, text: quotes + entry.text, origin: entry.origin, replyTo: entry.refs ?? [] })
  })

  return {
    async say(tx, accountId, { key, channel, text, belongsTo = null, answers = [], items, origin = 'legan', question }) {
      const said = { key, channel, text, belongsTo, author: 'legan' as const, origin, at: clock.now() }
      const id = question
        ? await record(tx, accountId, { ...said, kind: 'question', reason: question.reason, content: { answers: question.answers, replies: answers, ...(items && { items }) }, expiresAt: question.expiresAt })
        : await record(tx, accountId, { ...said, kind: 'message', content: { files: [], ...(answers.length > 0 && { replies: answers }), ...(items && { items }) } })
      await outbox.add(tx, SAY_TOPIC, key, { accountId, key })
      return id
    },
  }
}
