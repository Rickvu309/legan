import type { Hono } from 'hono'
import type { AccountId, Env, Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { ZoneShown } from './controls.ts'
import type { Shown } from './documentIds.ts'
import { COLUMNS, entryOf, shownEntries, type Choice, type Entry, type EntryFile, type EntryRow, type MailCard } from './entries.ts'
import { closedFactsOf, factsOf } from './facts.ts'
import { CHARS_A_TURN, resting } from './resting.ts'

const PAGE = 500
const LINE_ENDS = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/u
const CONTROLS = /[^\P{Cc}\t]/gu

const capital = (word: string): string => word.slice(0, 1).toUpperCase() + word.slice(1)

const spaced = (code: string): string => code.replaceAll('_', ' ')

const indented = (text: string): string[] => text.split(LINE_ENDS).map(line => `  ${line.replace(CONTROLS, '')}`.trimEnd())

const filesIn = (files: readonly (EntryFile | string)[] = []): string[] => (files.length ? [`Files: ${files.map(file => (typeof file === 'string' ? file : file.name)).join(', ')}`] : [])

function mailLines({ subject, from, to, files }: MailCard): string[] {
  return [
    ...(from ? [`From: ${from.name ? `${from.name} <${from.address}>` : from.address}`] : []),
    ...(to ? [`To: ${to}`] : []),
    `Subject: ${subject ?? '(none)'}`,
    ...filesIn(files),
  ]
}

function answerIn({ answer, content }: Entry): string {
  if (answer === null) return 'Not answered.'
  const choice = (content['answers'] as Choice[] | null | undefined)?.find(({ id }) => id === answer)
  return choice ? `Answer: ${choice.label}` : 'Answered in a message.'
}

function whoIn({ kind, subkind, author, origin }: Entry): string {
  const who = author === 'person' ? 'You' : 'Legan'
  if (kind === 'card') return subkind === 'mail' ? `${who}, mail` : `Card, ${spaced(subkind ?? '')}`
  if (kind === 'notice') return 'Legan, notice'
  if (kind === 'question') return 'Legan, question'
  return author === 'person' && origin === 'outside' ? 'You, with words that may be someone else’s' : who
}

function linesOf(entry: Entry): string[] {
  const { kind, subkind, text, content, heldBack } = entry
  return [
    ...(text ? [text] : []),
    ...(kind === 'card' && subkind === 'mail' ? mailLines(content as MailCard) : []),
    ...(kind === 'message' ? filesIn(content['files'] as EntryFile[] | undefined) : []),
    ...(typeof content['unread'] === 'string' ? [`Legan could not read this: ${content['unread']}`] : []),
    ...(kind === 'question' ? [answerIn(entry)] : []),
    ...(heldBack ? [`Not sent: ${spaced(heldBack)}`] : []),
  ].flatMap(indented)
}

export async function* conversationText({ db, clock }: Pick<Platform, 'db' | 'clock'>, accountId: AccountId, zone: string, shown: Shown): AsyncGenerator<string> {
  const began = clock.now()
  const dayOf = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: zone })
  const timeOf = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone })
  const dateOf = (at: string) => dayOf.format(new Date(at))
  yield `Your conversation with Legan\nSaved on ${dayOf.format(began)} at ${timeOf.format(began)}. All times are in ${zone}.\n\nOf a mail, this file has the sender, the subject and the names of its files. Its text is in the item it belongs to.\nFiles are listed by name only.\n`
  let at = new Date(0)
  let seq = '0'
  let day = ''
  let count = 0
  for (;;) {
    const { rows } = await db.query<EntryRow>(`select ${COLUMNS} from bot_entries where account_id = $1 and (at, seq) > ($2, $3) and at <= $4 order by at, seq limit ${PAGE}`, [accountId, at, seq, began])
    let page = ''
    const entries = await shownEntries(shown, accountId, rows.map(entryOf))
    const rest = resting()
    for (const [i, row] of rows.entries()) {
      const entry = entries[i]!
      await rest(entry.text)
      if (page.length > CHARS_A_TURN) {
        yield page
        page = ''
      }
      const today = dayOf.format(row.at)
      if (today !== day) page += `\n==== ${today} ====\n`
      day = today
      page += `\n${[`[${timeOf.format(row.at)}] ${whoIn(entry)} (${[capital(entry.channel), entry.itemId].filter(Boolean).join(', ')})`, ...linesOf(entry)].join('\n')}\n`
      ;({ at, seq } = row)
    }
    count += rows.length
    if (page) yield page
    if (rows.length < PAGE) break
  }
  const [facts, closed] = await Promise.all([factsOf(db, accountId), closedFactsOf(db, accountId)])
  if (facts.length) yield `\n==== What Legan remembers ====\n${facts.map(fact => `\nSaved on ${dateOf(fact.savedAt)}\n${indented(fact.text).join('\n')}\n`).join('')}`
  if (closed.length) yield `\n==== What Legan remembered before you corrected it ====\n${closed.map(fact => `\nSaved on ${dateOf(fact.savedAt)}, closed on ${dateOf(fact.closedAt)}\n${indented(fact.text).join('\n')}\n`).join('')}`
  yield `\n==== End: ${count} ${count === 1 ? 'message' : 'messages'} ====\n`
}

function streamed(text: AsyncGenerator<string>, failed: (error: unknown) => void): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await text.next()
        if (done) controller.close()
        else controller.enqueue(encoder.encode(value))
      } catch (error) {
        failed(error)
        controller.error(new Error('The export was cut off.'))
      }
    },
    async cancel() {
      await text.return(undefined)
    },
  }, { highWaterMark: 0 })
}

export function exportRoute(app: Hono<Env>, platform: Pick<Platform, 'db' | 'clock' | 'log'>, requireAccount: IdentityHandle['requireAccount'], zoneShown: (accountId: AccountId, asked: string | undefined) => Promise<ZoneShown>, shown: Shown): void {
  app.get('/bot/export', async ctx => {
    const accountId = await requireAccount(ctx)
    const { zone } = await zoneShown(accountId, ctx.req.query('zone'))
    const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: zone }).format(platform.clock.now())
    const text = conversationText(platform, accountId, zone, shown)
    return ctx.body(streamed(text, error => platform.log.warn('bot.export_failed', { accountId, error: error instanceof Error ? error.name : typeof error })), 200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': `attachment; filename="legan-conversation-${day}.txt"`,
      'cache-control': 'no-store, no-transform',
      'x-content-type-options': 'nosniff',
    })
  })
}
