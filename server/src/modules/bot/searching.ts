import type { Hono } from 'hono'
import { z } from 'zod'
import type { BotFound, BotHit } from '../../../../shared/index.ts'
import { HttpError, takesUpTo, type AccountId, type Env, type Queryable } from '../../platform/index.ts'
import { nfc } from '../../platform/whole.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Shown } from './documentIds.ts'
import { cursorOf, PAGE, placeOf, UNKNOWN_PLACE, type Place } from './entries.ts'
import { SAID_NOW } from './facts.ts'
import { resting } from './resting.ts'
import { folded, oneLine } from './words.ts'

const AROUND = { before: 80, after: 240 } as const
const BATCH = 500
const MOST_WEIGHED = 8

const body = z.strictObject({ words: z.string().max(200), before: z.string().max(40).nullable().default(null) })

export const wantedIn = (asked: string): string[] => [...new Set(folded(asked).split(/\s+/).filter(Boolean))]

export function partAround(text: string, words: readonly string[]): string {
  const wanted = words.slice(0, MOST_WEIGHED)
  const letters = [...nfc(text)]
  const known = new Map<string, string>()
  const plainOf = (letter: string) => {
    const plain = known.get(letter) ?? (folded(letter).slice(0, 1) || ' ')
    known.set(letter, plain)
    return plain
  }
  const plain = letters.map(plainOf).join('')
  const score = (place: number) => wanted.filter(word => plain.slice(Math.max(0, place - AROUND.before), place + AROUND.after).includes(word)).length
  let at = 0
  let best = 0
  for (const word of wanted) {
    for (let place = plain.indexOf(word), tries = 0; place >= 0 && tries < 50; place = plain.indexOf(word, place + 1), tries++) {
      if (score(place) >= best) [at, best] = [place, score(place)]
    }
  }
  const from = Math.max(0, at - AROUND.before)
  const to = at + AROUND.after
  return `${from > 0 ? '…' : ''}${letters.slice(from, to).join('')}${to < letters.length ? '…' : ''}`
}

type Row = { id: string; seq: string; kind: BotHit['kind']; subkind: string | null; author: BotHit['author']; origin: BotHit['origin']; channel: string; item_id: string | null; at: Date; text: string }

const PATHS = ['$.title', '$.subject', '$.from.name', '$.from.address', '$.to', '$.files[*] ? (@.type() == "string")', '$.files[*].name', '$.answers[*].label']
const pathsOf = (paths: readonly string[]): string => `array[${paths.map(path => `'${path}'`).join(', ')}]::jsonpath[]`

const CONTENT = `(select string_agg(part #>> '{}', E'\\n' order by path.n, found.n)
  from unnest(case when e.kind = 'notice' then ${pathsOf(PATHS.filter(path => path !== '$.to'))} else ${pathsOf(PATHS)} end) with ordinality as path (steps, n),
    jsonb_path_query(e.content, path.steps) with ordinality as found (part, n))`

const NEXT = `select e.id, seq, kind, subkind, author, origin, channel, item_id, at, concat_ws(E'\\n', ${SAID_NOW}, ${CONTENT}) as text from bot_entries e
  where account_id = $1 and ($2::timestamptz is null or (at, seq) < ($2, $3)) and subkind is distinct from 'deleted'
    and not (apart and exists (select 1 from bot_entries old where old.account_id = $1 and old.corrected_from is not null and old.id in (e.id, e.belongs_to)))
  order by at desc, seq desc limit ${BATCH}`

async function search(db: Queryable, shown: Shown, accountId: AccountId, wanted: readonly string[], before: Place | null, most: number): Promise<Row[]> {
  const found: Row[] = []
  const rest = resting()
  let from = before
  for (;;) {
    const { rows } = await db.query<Row>(NEXT, [accountId, from?.at ?? null, from?.seq ?? null])
    const show = await shown(accountId, rows.flatMap(({ author, text }) => (author === 'legan' ? [text] : [])))
    for (const stored of rows) {
      await rest(stored.text)
      const row = stored.author === 'legan' ? { ...stored, text: show(stored.text) } : stored
      const plain = folded(`${row.text}\n${row.item_id ?? ''}`)
      if (wanted.every(word => plain.includes(word)) && found.push(row) === most) return found
    }
    from = rows.at(-1) ?? null
    if (rows.length < BATCH) return found
  }
}

const TOO_LONG = 'Search for at most 200 characters.'

export function searchRoute(app: Hono<Env>, db: Queryable, requireAccount: IdentityHandle['requireAccount'], shownAs: Shown): void {
  app.post('/bot/search', takesUpTo(4096, TOO_LONG, 'invalid_search'), async ctx => {
    const accountId = await requireAccount(ctx)
    const given = body.safeParse(await ctx.req.json().catch(() => null))
    if (!given.success) throw new HttpError(400, 'invalid_search', TOO_LONG)
    const wanted = wantedIn(given.data.words.replaceAll('\0', ' '))
    if (!wanted.length) throw new HttpError(400, 'no_words', 'Write what to search for.')
    const before = given.data.before === null ? null : placeOf(given.data.before)
    if (given.data.before !== null && !before) throw new HttpError(400, 'invalid_cursor', UNKNOWN_PLACE)
    const rows = await search(db, shownAs, accountId, wanted, before, PAGE + 1)
    const shown = rows.slice(0, PAGE)
    const last = shown.at(-1)
    const rest = resting()
    const hits: BotHit[] = []
    for (const row of shown) {
      await rest(row.text)
      hits.push({
        id: row.id, at: row.at.toISOString(), kind: row.kind, subkind: row.subkind, author: row.author, origin: row.origin, channel: row.channel, itemId: row.item_id,
        text: oneLine(partAround(row.text, wanted)),
      })
    }
    return ctx.json({ hits, before: last && rows.length > PAGE ? cursorOf(last) : null } satisfies BotFound, 200, { 'cache-control': 'no-store' })
  })
}
