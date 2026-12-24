import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { APP, keepInApp, record, type Choice } from './entries.ts'
import type { Button, Buttons } from './buttons.ts'
import type { Kind } from './controls.ts'
import type { StopLink, Stops } from './stops.ts'
import { firstWords } from './words.ts'

const SAY_TOPIC = 'bot.say'

export type Spoken = { accountId: AccountId; key: string; channel: string; text: string; origin: 'legan' | 'outside'; replyTo: string[]; answer: { quoted: string[]; markdown: string } | null; itemId?: string | null; notice?: { subject: string; stop(): Promise<StopLink> }; buttons?: () => Promise<Button[]>; again?: () => Promise<string>; open?: string | null }

export type About = { subject: string; kind: Kind | null }

export type Speak = (spoken: Spoken) => Promise<void>

type Say = { key: string; channel: string; text: string; markdown?: boolean; belongsTo?: string | null; answers?: string[]; items?: string[]; origin?: 'legan' | 'outside'; ownOnly?: boolean; unasked?: boolean; question?: { reason: string; answers: Choice[] | null; expiresAt: Date }; notice?: About }

export type Voice = { say(tx: Tx, accountId: AccountId, say: Say): Promise<string> }

export function createVoice(platform: Platform, speak: () => Speak | null, stops: () => Pick<Stops, 'add'>, buttons: Pick<Buttons, 'add'>): Voice {
  const { db, clock, outbox, config } = platform

  outbox.on<{ accountId: AccountId; key: string; markdown?: boolean; unasked?: boolean; notice?: About }>(SAY_TOPIC, async ({ payload: { accountId, key, markdown, unasked, notice } }) => {
    if (unasked && !config.bot.notices) return keepInApp(db, accountId, key, clock.now())
    const { rows } = await db.query<{ channel: string; text: string; origin: 'legan' | 'outside'; refs: string[] | null; quoted: string[]; asks: boolean }>(
      `select e.channel, e.text, e.origin, b.refs, (jsonb_typeof(e.content->'answers') = 'array' or e.content ? 'undo') as asks,
         array(select a.text from bot_entries a where a.account_id = e.account_id and e.content->'replies' ? a.id and a.text is not null order by a.at, a.seq) as quoted
       from bot_entries e left join bot_entries b on b.id = e.belongs_to
       where e.account_id = $1 and e.key = $2`,
      [accountId, key],
    )
    const entry = rows[0]
    if (!entry || entry.channel === APP) return
    const quoted = entry.quoted.length > 1 ? entry.quoted.map(text => `“${firstWords(text)}”`) : []
    await speak()?.({ accountId, key, channel: entry.channel, text: [quoted.join('\n'), entry.text].filter(Boolean).join('\n\n'), origin: entry.origin, replyTo: entry.refs ?? [], answer: markdown ? { quoted, markdown: entry.text } : null, ...(notice && { notice: { subject: notice.subject, stop: () => stops().add(accountId, notice.kind, entry.channel) } }), ...(entry.asks && { buttons: () => buttons.add(accountId, key) }) })
  })

  return {
    async say(tx, accountId, { key, channel, text, belongsTo = null, answers = [], items, origin = 'legan', ownOnly = false, unasked = false, question, markdown = false, notice }) {
      const said = { key, channel, text, belongsTo, author: 'legan' as const, origin, ownOnly, at: clock.now() }
      const id = question
        ? await record(tx, accountId, { ...said, kind: 'question', reason: question.reason, content: { answers: question.answers, replies: answers, ...(items && { items }) }, expiresAt: question.expiresAt })
        : await record(tx, accountId, { ...said, kind: 'message', content: { files: [], ...(answers.length > 0 && { replies: answers }), ...(items && { items }) } })
      if (channel === APP) await tx.query('update bot_entries set sent_at = at where id = $1 and sent_at is null', [id])
      else await outbox.add(tx, SAY_TOPIC, key, { accountId, key, ...(markdown && { markdown }), ...(unasked && { unasked }), ...(notice && { notice }) })
      return id
    },
  }
}
