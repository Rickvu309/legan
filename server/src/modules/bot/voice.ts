import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { APP, holdBack, keepInApp, lockConversation, type Choice, type EntryWorkspace, type RecordEntry } from './entries.ts'
import type { Button, Buttons } from './buttons.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { endsItsSend, type DropRest } from './ending.ts'
import type { Kind } from './controls.ts'
import { isClosedNow, madeThen, MOST_BEHIND, notedIn, type Noted } from './hidden.ts'
import type { Behind } from './needs.ts'
import type { StopKind, StopLink, Stops } from './stops.ts'
import { CANT_SEND, firstWords, QUESTION_DROPPED } from './words.ts'

const SAY_TOPIC = 'bot.say'

export type Spoken = { accountId: AccountId; key: string; channel: string; text: string; titled?: readonly string[]; origin: 'legan' | 'outside'; replyTo: string[]; answer: { quoted: string[]; markdown: string } | null; itemId?: string | null; notice?: { subject: string; stop(): Promise<StopLink> }; buttons?: () => Promise<Button[]>; again?: () => Promise<string>; open?: string | null; closed?: true; isClosed?: () => Promise<boolean> }

export type About = { subject: string; kind: StopKind | null }

export type Waiting = { kind: Kind; needId: string; entryId: string | null; about?: Behind }

export type MayGo = (accountId: AccountId, key: string, channel: string, told: readonly Waiting[], more?: { alone?: Kind; items?: readonly string[] | null; tried?: boolean }) => Promise<boolean>

export type Partly = (spoken: Spoken) => Promise<boolean>

export type Speak = (spoken: Spoken) => Promise<'may_have_arrived' | 'cut' | void>

type Say = { key: string; channel: string; text: string; markdown?: boolean; belongsTo?: string | null; workspace?: EntryWorkspace; answers?: string[]; quotes?: string[]; items?: string[]; behind?: string[] | null; given?: string[]; origin?: 'legan' | 'outside'; ownOnly?: boolean; usedWeb?: boolean; unasked?: boolean; told?: Waiting[]; question?: { reason: string; answers: Choice[] | null; expiresAt: Date }; notice?: About }

export type Voice = { say(tx: Tx, accountId: AccountId, say: Say): Promise<string> }

type Asked = { accountId: AccountId; key: string; markdown?: boolean; unasked?: boolean; told?: Waiting[]; notice?: About }

type CloseUnsent = (tx: Tx, accountId: AccountId, question: string) => Promise<void>

export function createVoice(platform: Platform, record: RecordEntry, records: Pick<WorkspaceHandle, 'closedRefs' | 'withOrigins' | 'unknownOrigin'>, speak: () => Speak | null, partly: () => Partly | null, dropRest: () => DropRest | null, mayGo: () => MayGo, stops: () => Pick<Stops, 'add'>, buttons: Pick<Buttons, 'add'>, closeUnsent: () => CloseUnsent): Voice {
  const { db, clock, outbox, config } = platform

  const tell = async (asked: Asked, cut = false): Promise<void> => {
    const { accountId, key, markdown, unasked, told = [], notice } = asked
    if (unasked && !config.bot.notices) return keepInApp(db, accountId, key, clock.now())
    const { rows } = await db.query<Noted & { id: string; kind: string; at: Date; channel: string; text: string; origin: 'legan' | 'outside'; tried: boolean; held: boolean; items: string[] | null; refs: string[] | null; quoted: string[]; asks: boolean }>(
      `select e.id, e.kind, e.at, ${notedIn('e')}, e.channel, e.text, e.origin, e.refs <> '{}' as tried, e.held_back is not distinct from 'not_readable' as held, e.content->'items' as items, b.refs, (jsonb_typeof(e.content->'answers') = 'array' or e.content ? 'undo') as asks,
         array(select a.text from bot_entries a where a.account_id = e.account_id and e.content->'replies' ? a.id and a.text is not null order by a.at, a.seq) as quoted
       from bot_entries e left join bot_entries b on b.id = e.belongs_to
       where e.account_id = $1 and e.key = $2`,
      [accountId, key],
    )
    const entry = rows[0]
    if (!entry || entry.channel === APP) return
    if (unasked && !(await mayGo()(accountId, key, entry.channel, told, { items: entry.items, tried: entry.tried }))) return
    const isClosed = () => isClosedNow(records, accountId, [{ at: entry.at, ids: [...madeThen(entry), ...(entry.items ?? [])] }])
    const quoted = entry.quoted.length > 1 ? entry.quoted.map(text => `“${firstWords(text)}”`) : []
    const spoken: Spoken = { accountId, key, channel: entry.channel, text: [quoted.join('\n'), entry.text].filter(Boolean).join('\n\n'), origin: entry.origin, replyTo: entry.refs ?? [], answer: markdown ? { quoted, markdown: entry.text } : null }
    if (!unasked && (cut || entry.held || (await isClosed()))) {
      const asks = entry.kind === 'question'
      const isPart = asks && !!(await partly()?.(spoken))
      if (entry.tried && !entry.held && !isPart) return
      let first: Awaited<ReturnType<Speak>> = undefined
      await holdBack(db, accountId, key, 'not_readable')
      try {
        if (!entry.tried && !isPart) first = await speak()?.({ accountId, key, channel: entry.channel, text: asks ? QUESTION_DROPPED : CANT_SEND, origin: entry.origin, replyTo: entry.refs ?? [], answer: null, closed: true })
      } finally {
        if (first !== 'may_have_arrived') await db.tx(async tx => {
          await lockConversation(tx, accountId)
          await holdBack(tx, accountId, key, 'not_readable')
          if (asks) await closeUnsent()(tx, accountId, entry.id)
        })
      }
      return
    }
    const went = await speak()?.({ ...spoken, ...(notice && { notice: { subject: notice.subject, stop: () => stops().add(accountId, notice.kind, entry.channel) } }), ...(entry.asks && { buttons: () => buttons.add(accountId, key) }), ...(!unasked && { isClosed }) })
    if (went === 'cut' && !unasked) await tell(asked, true)
  }

  outbox.on<Asked>(SAY_TOPIC, endsItsSend(({ payload }) => tell(payload), ({ key }) => [key], dropRest), ({ markdown }) => (markdown ? ['chat'] : []))

  return {
    async say(tx, accountId, { key, channel, text, belongsTo = null, workspace, answers = [], quotes = [], items, origin = 'legan', behind: madeFrom = items ?? (origin === 'legan' ? [] : null), given, usedWeb, ownOnly = false, unasked = false, told, question, markdown = false, notice }) {
      const all = madeFrom && await records.withOrigins(accountId, madeFrom, { tx })
      const behind = all && all.length > MOST_BEHIND ? [records.unknownOrigin] : all
      const said = { key, channel, text, belongsTo, author: 'legan' as const, origin, ownOnly, at: clock.now(), ...(workspace !== undefined && { workspace }) }
      const details = { ...(quotes.length > 0 && { quotes }), ...(items && { items }), ...(behind && { behind }), ...(given && { given }), ...(usedWeb && { usedWeb }) }
      const id = question
        ? await record(tx, accountId, { ...said, kind: 'question', reason: question.reason, content: { answers: question.answers, replies: answers, ...details }, expiresAt: question.expiresAt })
        : await record(tx, accountId, { ...said, kind: 'message', content: { files: [], ...(answers.length > 0 && { replies: answers }), ...details } })
      if (channel === APP) await tx.query('update bot_entries set sent_at = at where id = $1 and sent_at is null', [id])
      else await outbox.add(tx, SAY_TOPIC, key, { accountId, key, ...(markdown && { markdown }), ...(unasked && { unasked }), ...(told && { told }), ...(notice && { notice }) })
      return id
    },
  }
}
