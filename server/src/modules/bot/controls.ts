import { z } from 'zod'
import { HttpError, type AccountId, type Clock, type Queryable, type Tx } from '../../platform/index.ts'
import { clockText, DAY_MINUTES, inQuiet, isZone, localAt, minuteOf, noteDay, restWaitsFor, takesOver, type Local } from './day.ts'
import { APP } from './entries.ts'

export const KINDS = ['needs_you', 'finished', 'failed', 'due'] as const
export type Kind = (typeof KINDS)[number]
export type Mode = 'at_once' | 'morning' | 'off'
export type Way = { name: string; connected: boolean; chats: boolean; linkedAt: Date | null; carriesNotices: boolean }
export type Reached = Readonly<Record<string, Way>>
export type Held = 'kind_off' | 'not_connected' | 'mail_not_ready' | 'morning_only' | 'paused' | 'quiet_hours' | 'daily_limit'
export type Verdict = { channel: string; heldBack: Held | null; until: 'morning' | 'evening' | null }

export type Person = Record<Kind, Mode> & {
  quiet_from: number
  quiet_to: number
  daily_limit: number
  paused_at: Date | null
  paused_until: Date | null
  destination: string | null
  chosen_at: Date | null
  zone: string | null
  zone_asked_at: Date | null
  sent_on: string | null
  sent: number
  morning_on: string | null
  note_at: number | null
  note_on: string | null
  note_told: Date | null
  hub_off: boolean
}

const COLUMNS = 'needs_you, finished, failed, due, quiet_from, quiet_to, daily_limit, paused_at, paused_until, destination, chosen_at, zone, zone_asked_at, sent_on, sent, morning_on, note_at, note_on, note_told, hub_off'
const WEEK_MS = 7 * 24 * 60 * 60_000
const FALLBACK_ZONE = 'UTC'

export async function enrol(db: Queryable, accountIds: readonly AccountId[], now: Date): Promise<number> {
  return (await db.query('insert into bot_notice_people (account_id, look_at) select id, $2 from unnest($1::text[]) as id on conflict do nothing', [accountIds, now])).rowCount
}

export async function lockPerson(tx: Tx, accountId: AccountId, now: Date): Promise<Person> {
  await enrol(tx, [accountId], now)
  const { rows } = await tx.query<Person>(`select ${COLUMNS} from bot_notice_people where account_id = $1 for update`, [accountId])
  const person = rows[0]
  if (!person) throw new Error('The notice controls were not written.')
  return person
}

export const quietOf = (person: Person) => ({ from: person.quiet_from, to: person.quiet_to })

export const noteTakesOver = (person: Person): boolean => person.note_at !== null && takesOver(quietOf(person), person.note_at)

export const zoneFor = (person: Pick<Person, 'zone'>, workspace: string | null): string => person.zone ?? workspace ?? FALLBACK_ZONE

export const ownZone = async (db: Queryable, accountId: AccountId): Promise<string | null> =>
  (await db.query<{ zone: string | null }>('select zone from bot_notice_people where account_id = $1', [accountId])).rows[0]?.zone ?? null

export type ZoneShown = { zone: string; isAsked: boolean }

export const zoneIn = async (db: Queryable, accountId: AccountId, workspace: string | null): Promise<string> => zoneFor({ zone: await ownZone(db, accountId) }, workspace)

export function askedZone(asked: string): string {
  if (!/^[A-Za-z][\w+/-]{0,63}$/.test(asked) || !isZone(asked)) throw new HttpError(400, 'invalid_zone', 'That is not a time zone.')
  return asked
}

export const isPaused = (person: Person, now: Date): boolean => person.paused_at !== null && (person.paused_until === null || person.paused_until > now)

export const sentToday = (person: Person, day: string): number => (person.sent_on === day ? person.sent : 0)

export function destinationOf(person: Person, reached: Reached): string {
  const linked = Object.entries(reached).find(([, { linkedAt }]) => linkedAt && (!person.chosen_at || linkedAt > person.chosen_at))
  if (linked) return linked[0]
  return person.destination && reached[person.destination]?.connected ? person.destination : APP
}

export function verdictOn(kind: Kind, person: Person, reached: Reached, local: Local, now: Date, { silent = false, inMessage = false, counted = false } = {}): Verdict {
  const destination = destinationOf(person, reached)
  const carried = destination !== APP && reached[destination]?.carriesNotices === true
  const channel = carried ? destination : APP
  const held = (heldBack: Held, until: Verdict['until'] = 'morning'): Verdict => ({ channel, heldBack, until })
  if (person[kind] === 'off') return held('kind_off', null)
  if (silent) return { channel: APP, heldBack: null, until: null }
  if (destination !== APP && !carried) return held('mail_not_ready', null)
  if (!carried) return person.destination && person.destination !== APP ? held('not_connected', null) : { channel, heldBack: null, until: null }
  if (isPaused(person, now)) return held('paused')
  if (inMessage) return { channel, heldBack: null, until: null }
  if (person[kind] === 'morning') return held('morning_only')
  if (inQuiet(quietOf(person), local.minute)) return held('quiet_hours')
  if (!counted && sentToday(person, local.day) >= person.daily_limit) return held('daily_limit', restWaitsFor(quietOf(person), local.minute))
  return { channel, heldBack: null, until: null }
}

export type Pause = 'off' | 'tomorrow' | 'week' | 'until_on'

export async function pause(tx: Tx, accountId: AccountId, wanted: Pause, now: Date, zone: string): Promise<void> {
  const midnight = () => new Date(Math.floor(now.getTime() / 60_000) * 60_000 + (DAY_MINUTES - localAt(now, zone).minute) * 60_000)
  const until = wanted === 'tomorrow' ? midnight() : wanted === 'week' ? new Date(now.getTime() + WEEK_MS) : null
  await lockPerson(tx, accountId, now)
  await tx.query('update bot_notice_people set paused_at = $2, paused_until = $3 where account_id = $1', [accountId, wanted === 'off' ? null : now, until])
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const mode = z.enum(['at_once', 'morning', 'off'])

export const changeBody = z.strictObject({
  kinds: z.strictObject({ needs_you: mode, finished: mode, failed: mode, due: z.enum(['morning', 'off']) }).partial().optional(),
  quiet: z.strictObject({ from: time, to: time }).optional(),
  dailyLimit: z.int().min(1).max(100).optional(),
  pause: z.enum(['off', 'tomorrow', 'week', 'until_on']).optional(),
  destination: z.string().max(31).optional(),
  note: time.nullable().optional(),
  zone: z.string().max(64).refine(isZone, 'Not a time zone.').nullable().optional(),
  mayRead: z.boolean().optional(),
  hubOff: z.boolean().optional(),
})

function noteAfter(person: Person, note: string | null | undefined, now: Date, zone: string): Pick<Person, 'note_at' | 'note_on'> {
  const at = note ? minuteOf(note) : null
  if (note === undefined || at === person.note_at) return person
  const toldToday = person.note_told && localAt(person.note_told, zone).day === localAt(now, zone).day
  return { note_at: at, note_on: toldToday ? person.note_on : at === null ? null : noteDay(now, zone, at) }
}

export async function change(tx: Tx, accountId: AccountId, wanted: z.infer<typeof changeBody>, reached: Reached, workspace: string | null, now: Date): Promise<void> {
  const person = await lockPerson(tx, accountId, now)
  const { destination, zone } = wanted
  if (destination && destination !== APP) {
    const way = Object.hasOwn(reached, destination) ? reached[destination] : undefined
    if (!way) throw new HttpError(400, 'invalid_destination', 'Notices can’t go there.')
    if (!way.connected) throw new HttpError(409, 'not_connected', `${way.name} is not connected to Legan.`)
    if (!way.carriesNotices) throw new HttpError(409, 'cannot_carry', `${way.name} can’t send notices yet.`)
  }
  const next: Person = {
    ...person,
    ...wanted.kinds,
    ...(wanted.quiet && { quiet_from: minuteOf(wanted.quiet.from), quiet_to: minuteOf(wanted.quiet.to) }),
    ...(wanted.dailyLimit && { daily_limit: wanted.dailyLimit }),
    ...(destination && { destination, chosen_at: now }),
    ...(zone !== undefined && { zone }),
  }
  const { note_at, note_on } = noteAfter(person, wanted.note, now, zoneFor(next, workspace))
  await tx.query(
    `update bot_notice_people set needs_you = $2, finished = $3, failed = $4, due = $5, quiet_from = $6, quiet_to = $7, daily_limit = $8, destination = $9, chosen_at = $10, zone = $11, look_at = $12, note_at = $13, note_on = $14, hub_off = $15
     where account_id = $1`,
    [accountId, next.needs_you, next.finished, next.failed, next.due, next.quiet_from, next.quiet_to, next.daily_limit, next.destination, next.chosen_at, next.zone, now, note_at, note_on, wanted.hubOff ?? person.hub_off],
  )
  if (wanted.pause) await pause(tx, accountId, wanted.pause, now, zoneFor(next, workspace))
}

export type Reads = { on: boolean; lastAt: string | null }

export async function readsOf(db: Queryable, accountId: AccountId): Promise<Reads> {
  const { rows } = await db.query<{ may_read: boolean; last_read_at: Date | null }>('select may_read, last_read_at from bot_people where account_id = $1', [accountId])
  return { on: rows[0]?.may_read ?? true, lastAt: rows[0]?.last_read_at?.toISOString() ?? null }
}

export async function lockReading(tx: Tx, accountId: AccountId): Promise<void> {
  await tx.query('insert into bot_people (account_id) values ($1) on conflict do nothing', [accountId])
  await tx.query('select 1 from bot_people where account_id = $1 for update', [accountId])
}

export async function allowReading(tx: Tx, accountId: AccountId, on: boolean, clock: Pick<Clock, 'now'>): Promise<void> {
  await lockReading(tx, accountId)
  await tx.query("update bot_people set may_read = $2, read_off_at = case when $2 then null when may_read then greatest($3, (select max(at) from bot_entries where account_id = $1 and origin = 'legan')) else read_off_at end where account_id = $1", [accountId, on, clock.now()])
}

export async function readingOf(tx: Tx, accountId: AccountId): Promise<boolean> {
  await lockReading(tx, accountId)
  return (await readsOf(tx, accountId)).on
}

export const stillRecalled = (entry: string): string => `(${entry}.origin <> 'legan' or not exists (
  select 1 from bot_people p where p.account_id = ${entry}.account_id and not p.may_read and case
    when starts_with(${entry}.key, 'turn:') then not exists (select 1 from bot_turns t where t.id = split_part(${entry}.key, ':', 2) and t.account_id = p.account_id and t.has_read is false)
    else ${entry}.at <= p.read_off_at end))`

export function shown(person: Person, reached: Reached, workspace: string | null, reads: Reads, now: Date) {
  return {
    kinds: { needs_you: person.needs_you, finished: person.finished, failed: person.failed, due: person.due },
    quiet: { from: clockText(person.quiet_from), to: clockText(person.quiet_to) },
    dailyLimit: person.daily_limit,
    note: person.note_at === null ? null : clockText(person.note_at),
    noteTakesOver: noteTakesOver(person),
    pause: isPaused(person, now) ? { since: person.paused_at?.toISOString(), until: person.paused_until?.toISOString() ?? null } : null,
    destination: destinationOf(person, reached),
    connected: Object.fromEntries(Object.entries(reached).map(([id, { connected }]) => [id, connected])),
    carries: Object.fromEntries(Object.entries(reached).map(([id, { carriesNotices }]) => [id, carriesNotices])),
    zone: { own: person.zone, workspace, used: zoneFor(person, workspace) },
    reads,
    hubOff: person.hub_off,
  }
}

export const KIND_WORDS: Record<Kind, string> = { needs_you: '“Needs you” notices', finished: '“Finished” notices', failed: '“Failed” notices', due: '“Due” notices' }

export const lessText = (kind: Kind, now: Mode, inNote: boolean): string => (now === 'off' ? `${KIND_WORDS[kind]} are off now. You can turn them on again in the Bot settings.` : `${KIND_WORDS[kind]} now come only in the ${inNote ? 'daily note' : 'morning message'}.`)

export const keyOf = (accountId: AccountId, fact: string): string => `notice:${accountId}:${fact}`

export const takeOver = (tx: Tx, accountId: AccountId, { fact, entryIds }: { fact?: string; entryIds?: readonly string[] } = {}) =>
  tx.query(
    `insert into bot_notice_told (account_id, fact, entry_id, kind, less, at)
     select account_id, substr(key, length($2) + 1), id, subkind, content->>'less', at from bot_entries
     where account_id = $1 and kind = 'notice' and starts_with(key, $2) and ($3::text is null or key = $3) and ($4::text[] is null or id = any($4)) on conflict do nothing`,
    [accountId, keyOf(accountId, ''), fact === undefined ? null : keyOf(accountId, fact), entryIds ?? null],
  )

export async function less(tx: Tx, accountId: AccountId, entryId: string, now: Date): Promise<{ kind: Kind; now: Mode; inNote: boolean; first: boolean; shown: boolean } | null> {
  const person = await lockPerson(tx, accountId, now)
  await takeOver(tx, accountId, { entryIds: [entryId] })
  const { rows } = await tx.query<{ kind: Kind; less: Mode | null }>('select kind, less from bot_notice_told where entry_id = $2 and account_id = $1', [accountId, entryId])
  const [told] = rows
  if (!told) return null
  const { kind } = told
  const inNote = noteTakesOver(person)
  if (told.less) return { kind, now: told.less, inNote, first: false, shown: false }
  const next: Mode = person[kind] === 'at_once' ? 'morning' : 'off'
  await tx.query(`update bot_notice_people set ${kind} = $2 where account_id = $1`, [accountId, next])
  await tx.query('update bot_notice_told set less = $3 where entry_id = $2 and account_id = $1', [accountId, entryId, next])
  const { rowCount } = await tx.query(`update bot_entries set content = content || jsonb_build_object('less', $3::text), changed_at = $4 where id = $2 and account_id = $1`, [accountId, entryId, next, now])
  return { kind, now: next, inNote, first: true, shown: rowCount > 0 }
}
