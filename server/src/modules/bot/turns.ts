import type { AgentId } from '../../../../shared/index.ts'
import { nameOf } from '../../platform/agents/agentList.ts'
import { newId, shortened, type AccountId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { addressesIn, isUnder, withoutAddresses } from './addresses.ts'
import type { Buttons, Decide, Decided, Question } from './buttons.ts'
import { answersWhen, type Wait } from './computers.ts'
import { messagesOf, writePrompt } from './context.ts'
import { readingOf } from './controls.ts'
import { beforeOpenId, type Shown } from './documentIds.ts'
import { markStart, marksIn, unmarkWith, withoutMarks } from './marks.ts'
import { answer, couldBeSeen, idOf, lockConversation, saidLater, turnWorkspace } from './entries.ts'
import type { Need, NeedsReader } from './needs.ts'
import type { Reader } from './reading.ts'
import { agreeingIn, type Dropped, atHand, type Over, type Steps } from './steps.ts'
import type { Voice } from './voice.ts'
import { clockTime, givenIn, QUESTION_CLOSED, QUESTION_EXPIRED, withNothingStarted } from './words.ts'

const SECOND = 1000
const HOUR = 60 * 60 * SECOND
const DAY = 24 * HOUR

export const WAIT = { quiet: SECOND, longest: 5 * SECOND, item: SECOND } as const
const TYPING_AGAIN_MS = 4 * SECOND
const EXPIRE_EVERY_MS = 60_000
const END_AGAIN_MS = SECOND
const LOOK_AGAIN_MS = 5 * SECOND
const ITEM_AGAIN_MS = SECOND / 4
const NOW_FRESH_MS = 60 * SECOND
const STILL_OFF_MS = HOUR
const MOST_LOST = 3

export type Outcome = { state: 'done' | 'asked'; text: string } | { state: 'failed'; error: string } | { state: 'stopped' } | { state: 'lost' }

export type Thinking = {
  questionPrefix: string
  waits(accountId: AccountId): Promise<Wait | null>
  queue(accountId: AccountId, turnId: string): Promise<Wait | null>
  stop(accountId: AccountId, turnId: string): Promise<void>
  working(accountId?: AccountId): Promise<Array<{ accountId: AccountId; turn: string }>>
}

type Waiting = { id: string; account_id: AccountId; channel: string; first_at: Date; now: { zone: string | null; needs: Need[] } | null; now_at: Date | null }

export type Pressed = { to: string; is: 'yes' | 'no' }

type Heard = { id: string; channel: string; at: Date; writtenAt: Date | null; text: string | null; belongsTo?: string | null; pressed?: Pressed | null }

const answersTo = (message: Heard, question: string): boolean => !message.belongsTo || message.belongsTo === question

export type Turns = {
  hear(tx: Tx, accountId: AccountId, message: Heard): Promise<void>
  waitLonger(tx: Tx, accountId: AccountId, at: Date): Promise<void>
  decide: Decide
  look(): Promise<number>
  begin(tx: Tx, accountId: AccountId, turnId: string): Promise<string | null>
  ended(tx: Tx, accountId: AccountId, turnId: string, outcome: Outcome, agent: AgentId, usedWeb?: boolean | null): Promise<boolean>
  cleaner(accountId: AccountId, turnId: string, written: string): Promise<((text: string, isOpen: boolean, asks?: boolean) => string) | null>
  close(tx: Tx, accountId: AccountId): Promise<{ turns: string[]; dropped: Dropped[] }>
  answering(accountId: AccountId): Promise<{ turn: string; running: boolean } | null>
  stop(tx: Tx, accountId: AccountId, turnId: string): Promise<boolean>
  endStopped(accountId: AccountId): Promise<void>
  lock(tx: Tx, accountId: AccountId): Promise<void>
  without(tx: Tx, accountId: AccountId, entryIds: readonly string[]): Promise<string[]>
  closeAsked(tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<void>
  closeUnsent(tx: Tx, accountId: AccountId, question: string): Promise<void>
  restart(tx: Tx, accountId: AccountId, written?: Date): Promise<string[]>
}

export type TurnDeps = { platform: Platform; records: Pick<WorkspaceHandle, 'closedThen' | 'list' | 'isOutside' | 'leganMayRead' | 'closedIssues' | 'closedDocuments' | 'closedRefs' | 'withOrigins' | 'unknownOrigin' | 'madeAgainAt' | 'past' | 'trueSince' | 'everyId' | 'versions'>; work: Pick<RunsHandle, 'closedRuns' | 'givenTo' | 'latest' | 'cleanSessions'>; documents: Pick<DocumentsHandle, 'unjudged'>; names: Pick<Reader, 'named'>; steps: Steps; buttons: Pick<Buttons, 'settle'>; computers: Pick<MachinesHandle, 'list'>; voice: Voice; isOn(accountId: AccountId): boolean; thinking(): Thinking | null; needs(): NeedsReader; typing(accountId: AccountId, channel: string): void; over: Over; shown: Shown }

const MOST_NAMED = 20

const madeFrom = ({ behind, given }: { behind: string[] | null; given: string[] }, named: readonly string[]) => (behind && !given.length ? { behind: [...behind, ...named] } : { behind: null, given: [...new Set([...(behind ?? []), ...given, ...named])] })

const after = (at: Date, ms: number) => new Date(at.getTime() + ms)

async function lockTurns(tx: Tx, accountId: AccountId): Promise<void> {
  await lockConversation(tx, accountId)
  await tx.query("select 1 from bot_turns where account_id = $1 and state in ('waiting', 'running') order by state for update", [accountId])
}

async function stillWaiting(tx: Tx, turnId: string): Promise<boolean> {
  return (await tx.query("select 1 from bot_turns where id = $1 and state = 'waiting' and held_by is null for update", [turnId])).rowCount === 1
}

export function createTurns({ platform, records, work, documents, names, steps, buttons, computers, voice, isOn, thinking, needs, typing, over, shown }: TurnDeps): Turns {
  const { db, clock, log } = platform

  async function sourceClosed(accountId: AccountId, turn: { behind: string[] | null; given: string[]; first_at: Date }, tx?: Tx) {
    const ids = turn.behind && !turn.given.length ? turn.behind : [records.unknownOrigin, ...turn.given]
    const sources = ids.map(id => ({ id, at: turn.first_at }))
    return sources.some(await records.closedThen({ workspace: accountId, person: accountId }, sources, tx ? { tx } : {}))
  }

  async function waitingTurn(tx: Tx, accountId: AccountId, channel: string, at: Date, quietAt: Date): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `insert into bot_turns (id, account_id, channel, first_at, look_at, used_web) values ($1, $2, $3, $4, $5, false)
       on conflict (account_id) where state = 'waiting' do update set
         channel = case when excluded.first_at >= bot_turns.first_at then excluded.channel else bot_turns.channel end,
         look_at = least(excluded.look_at, bot_turns.first_at + $6 * interval '1 millisecond'),
         first_at = least(bot_turns.first_at, excluded.first_at)
       returning id`,
      [newId('turn', clock.now().getTime()), accountId, channel, at, quietAt, WAIT.longest],
    )
    const turn = rows[0]
    if (!turn) throw new Error('The waiting turn was not written.')
    return turn.id
  }

  async function end(tx: Tx, turnId: string, state: Outcome['state'], usedWeb: boolean | null = null): Promise<void> {
    const { rows } = await tx.query<{ account_id: AccountId }>('update bot_turns set state = $2, ended_at = $3, used_web = case when used_web or $4::boolean then true when not $4 then used_web end, held_by = null, now = null, now_at = null, tools_hash = null, marks = array[]::text[] where id = $1 returning account_id', [turnId, state, clock.now(), usedWeb])
    if (rows[0]) await over(tx, rows[0].account_id)
  }

  async function letGo(tx: Tx, accountId: AccountId, message: Pick<Heard, 'id' | 'channel' | 'at'>, held: { id: string; held_by: string }, given: string | null): Promise<void> {
    await buttons.settle(tx, accountId, held.held_by, given)
    if (given === 'no') {
      await end(tx, held.id, 'stopped')
      await voice.say(tx, accountId, { key: `turn:${held.id}:left`, channel: message.channel, text: 'All right, I’ll leave them.', belongsTo: message.id, workspace: await turnWorkspace(tx, accountId, held.id, message.id), ownOnly: true })
      return
    }
    await tx.query('update bot_turns set held_by = null, first_at = $2, look_at = $2, channel = $3 where id = $1', [held.id, message.at, message.channel])
  }

  async function release(tx: Tx, accountId: AccountId, message: Heard): Promise<boolean> {
    const { rows } = await tx.query<{ id: string; held_by: string }>("select id, held_by from bot_turns where account_id = $1 and state = 'waiting' and held_by is not null for update", [accountId])
    const held = rows[0]
    if (!held) return false
    const given = answersTo(message, held.held_by) && (await couldBeSeen(tx, held.held_by, message)) ? givenIn(message.text) : null
    await answer(tx, accountId, held.held_by, given ?? message.id, message.at)
    await letGo(tx, accountId, message, held, given)
    return given !== null
  }

  async function sayOf(tx: Tx, turn: Pick<Waiting, 'id' | 'account_id' | 'channel'>, what: string, text: string, { asks, origin = 'legan', ownOnly = true, behind, given }: { asks?: { reason: string; expiresAt: Date }; origin?: 'legan' | 'outside'; ownOnly?: boolean; behind?: string[] | null; given?: string[] } = {}): Promise<string | null> {
    const last = (await messagesOf(tx, turn.id)).at(-1)
    if (!last) return null
    return voice.say(tx, turn.account_id, {
      key: `turn:${turn.id}:${what}`, channel: turn.channel, text, origin, ownOnly, ...(behind !== undefined && { behind }), ...(given && { given }), belongsTo: last.id, workspace: await turnWorkspace(tx, turn.account_id, turn.id),
      ...(asks && { question: { ...asks, answers: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] } }),
    })
  }

  const inTurn = (turn: Waiting, act: (tx: Tx) => Promise<unknown>) => db.tx(async tx => {
    if (await stillWaiting(tx, turn.id)) await act(tx)
  })

  async function itemIsBeingMade(turn: Waiting, now: Date): Promise<boolean> {
    if (now >= after(turn.first_at, WAIT.longest + WAIT.item)) return false
    const { rowCount } = await db.query(
      `select 1 from bot_entries where account_id = $1 and at >= $2 and kind = 'message' and author = 'person' and origin = 'outside' and item_id is null and not content ? 'unread' limit 1`,
      [turn.account_id, after(turn.first_at, -WAIT.longest)],
    )
    return rowCount > 0
  }

  async function readNow(accountId: AccountId): Promise<Waiting['now']> {
    const reader = needs()
    try {
      const [list, zone] = await Promise.all([reader.list(accountId), reader.zone(accountId)])
      return { zone, needs: list.map(({ id, reason, title, key, step, issue, place, hidden, behind }) => ({ id, reason, title, key, step, issue: issue ?? null, ...(place && { place }), ...(hidden && { hidden }), ...(behind && { behind }) })) }
    } catch (error) {
      log.warn('bot.needs_unread', { accountId, error })
      return null
    }
  }

  async function saysWait(turn: Waiting, wait: Wait, now: Date): Promise<void> {
    const accountId = turn.account_id
    if ('refused' in wait) {
      const { reason, text } = wait.refused
      return inTurn(turn, tx => sayOf(tx, turn, reason, text))
    }
    const when = answersWhen(wait, await computers.list(accountId), platform.config.windowsTries.has(accountId))
    if (!when) return
    const { about, until, since } = when
    const still = since && now >= after(turn.first_at, STILL_OFF_MS) ? `Still off since ${clockTime(since, now, await needs().zone(accountId))}.` : null
    await inTurn(turn, async tx => {
      await sayOf(tx, turn, about, `I’ll answer when ${until}.`)
      if (still) await sayOf(tx, turn, 'still_off', still)
    })
  }

  async function lookAt(turn: Waiting, mind: Thinking): Promise<void> {
    const accountId = turn.account_id
    const now = clock.now()
    if (!isOn(accountId)) {
      return inTurn(turn, async tx => {
        await sayOf(tx, turn, 'closed', 'I can’t answer here right now. Send it again, and I’ll make it a piece of work.')
        await end(tx, turn.id, 'stopped')
      })
    }
    const wait = await mind.waits(accountId)
    if (wait) {
      await saysWait(turn, wait, now)
      if (!('refused' in wait)) return
    }
    if (now >= after(turn.first_at, DAY)) {
      return inTurn(turn, async tx => {
        const question = await sayOf(tx, turn, `wanted:${now.getTime()}`, 'Still want these answered? Answer yes or no.', { asks: { reason: 'still_wanted', expiresAt: after(now, 7 * DAY) } })
        if (question) await tx.query('update bot_turns set held_by = $2 where id = $1', [turn.id, question])
        else await end(tx, turn.id, 'stopped')
      })
    }
    if (wait) return
    const perHour = platform.config.channels.perHour.chat
    const started = await db.query<{ n: number }>('select count(*)::int as n from bot_turns where account_id = $1 and started_at > $2', [accountId, after(now, -HOUR)])
    if ((started.rows[0]?.n ?? 0) >= perHour) return inTurn(turn, tx => sayOf(tx, turn, 'limit', `That is more than ${perHour} answers in one hour. I’ll go on by myself as soon as I can. You do not need to send it again.`))
    if (await itemIsBeingMade(turn, now)) {
      await db.query("update bot_turns set look_at = $2 where id = $1 and state = 'waiting'", [turn.id, after(now, ITEM_AGAIN_MS)])
      return
    }
    if (!turn.now_at || now >= after(turn.now_at, NOW_FRESH_MS)) {
      const read = await readNow(accountId)
      await db.query("update bot_turns set now = $2, now_at = $3 where id = $1 and state = 'waiting'", [turn.id, read && JSON.stringify(read), read && now])
    }
    const waits = await mind.queue(accountId, turn.id)
    if (waits) await saysWait(turn, waits, now)
    else typing(accountId, turn.channel)
  }

  const canAnswer = async (accountId: AccountId): Promise<boolean> => (await thinking()?.waits(accountId)) === null

  let expiredAt = 0

  async function letExpire(): Promise<void> {
    const now = clock.now().getTime()
    if (now - expiredAt < EXPIRE_EVERY_MS) return
    expiredAt = now
    await steps.expire()
  }

  type StoppedTurn = { turnId: string; accountId: AccountId }

  async function stoppedAtWork(accountId?: AccountId): Promise<StoppedTurn[]> {
    const working = (await thinking()?.working(accountId)) ?? []
    if (!working.length) return []
    return (await db.query<StoppedTurn>(`select id as "turnId", account_id as "accountId" from bot_turns where id = any($1) and state = 'stopped'`, [working.map(({ turn }) => turn)])).rows
  }

  async function endWork({ turnId, accountId }: StoppedTurn): Promise<void> {
    await thinking()?.stop(accountId, turnId)
    log.info('bot.stopped_turn_ended', { turnId, accountId })
  }

  const notEnded = (error: unknown, turn?: StoppedTurn) => log.warn('bot.end_stopped_failed', { ...turn, error })

  let endedAt = 0

  async function endStoppedAgain(now: Date): Promise<void> {
    if (now.getTime() - endedAt < END_AGAIN_MS) return
    endedAt = now.getTime()
    try {
      for (const turn of await stoppedAtWork()) await endWork(turn).catch((error: unknown) => notEnded(error, turn))
    } catch (error) {
      notEnded(error)
    }
  }

  let typedAt = 0

  async function typeOn(now: Date): Promise<void> {
    if (now.getTime() - typedAt < TYPING_AGAIN_MS) return
    typedAt = now.getTime()
    const { rows } = await db.query<{ account_id: AccountId; channel: string }>("select account_id, channel from bot_turns where state = 'running'")
    await Promise.all(rows.map(async turn => { if (await canAnswer(turn.account_id)) typing(turn.account_id, turn.channel) }))
  }

  const openQuestion = async (tx: Tx, accountId: AccountId): Promise<{ id: string; reason: string; turn: string } | null> => (await tx.query<{ id: string; reason: string; turn: string }>(
    "select id, reason, split_part(key, ':', 2) as turn from bot_entries where account_id = $1 and kind = 'question' and reason in ('turn', 'step') and answered_at is null and expires_at > $2 order by at desc, seq desc limit 1",
    [accountId, clock.now()],
  )).rows[0] ?? null

  async function closeQuestion(tx: Tx, accountId: AccountId, by: (question: string) => Promise<string>): Promise<{ turn: string | null; carried: string[] }> {
    const question = await openQuestion(tx, accountId)
    if (!question) return { turn: null, carried: [] }
    await answer(tx, accountId, question.id, question.reason === 'step' ? 'no' : await by(question.id), clock.now())
    if (question.reason === 'step') await buttons.settle(tx, accountId, question.id, null)
    await steps.drop(tx, accountId, question.turn)
    return { turn: question.turn, carried: await atHand(tx, question.turn) }
  }

  async function decided(tx: Tx, accountId: AccountId, message: Heard): Promise<boolean> {
    const given = givenIn(message.text)
    const question = given && await openQuestion(tx, accountId)
    if (!question || question.reason !== 'step') return false
    const pointed = !!message.belongsTo && (message.belongsTo === question.id || message.belongsTo === await idOf(tx, accountId, `turn:${question.turn}:answer`))
    if ((message.belongsTo && !pointed) || !(await couldBeSeen(tx, question.id, message))) return false
    const { rowCount } = await tx.query(
      `select 1 from bot_entries q join bot_entries later on ${saidLater('$3::text')} where q.id = $1
       union all select 1 from bot_turns where account_id = $2 and state in ('waiting', 'running') limit 1`,
      [question.id, accountId, message.channel],
    )
    if ((rowCount && !pointed) || !(await answer(tx, accountId, question.id, given, message.at)).taken) return false
    await buttons.settle(tx, accountId, question.id, given)
    await steps.decide(tx, accountId, message, question.turn, given === 'yes')
    return true
  }

  async function choose(tx: Tx, accountId: AccountId, question: Pick<Question, 'id' | 'reason' | 'turn'>, given: string, message: Pick<Heard, 'id' | 'channel' | 'at'>): Promise<Decided> {
    await lockConversation(tx, accountId)
    const { rows } = await tx.query<{ id: string; held_by: string }>("select id, held_by from bot_turns where account_id = $1 and state = 'waiting' and held_by = $2 for update", [accountId, question.id])
    const held = rows[0]
    const step = question.reason === 'step'
    if (!step && !held) return 'closed'
    const taken = await answer(tx, accountId, question.id, given, message.at)
    if (!taken.taken) {
      if (taken.why !== 'expired') return 'closed'
      await buttons.settle(tx, accountId, question.id, null)
      return 'expired'
    }
    if (held) await letGo(tx, accountId, message, held, given)
    else {
      await buttons.settle(tx, accountId, question.id, given)
      await steps.decide(tx, accountId, message, question.turn, given === 'yes')
    }
    return 'taken'
  }

  async function press(tx: Tx, accountId: AccountId, message: Heard, { to, is }: Pressed): Promise<void> {
    const { rows } = await tx.query<Pick<Question, 'id' | 'reason' | 'turn'>>("select id, reason, split_part(key, ':', 2) as turn from bot_entries where account_id = $1 and id = $2 and kind = 'question'", [accountId, to])
    const outcome = rows[0] ? await choose(tx, accountId, rows[0], is, message) : 'closed'
    if (outcome !== 'taken') await voice.say(tx, accountId, { key: `pressed:${message.id}`, channel: message.channel, text: outcome === 'expired' ? QUESTION_EXPIRED : QUESTION_CLOSED, belongsTo: message.id, ownOnly: true })
  }

  async function clean(tx: Tx, accountId: AccountId, text: string, marks: readonly string[]): Promise<string> {
    const named = [...new Set(addressesIn(text))]
    const { rows } = named.length ? await tx.query<{ text: string }>(
      "select text from bot_entries e where account_id = $1 and kind = 'message' and author = 'person' and origin = 'own' and exists (select 1 from unnest($2::text[]) as address where strpos(e.text, address) > 0)",
      [accountId, named],
    ) : { rows: [] }
    const written = new Set(rows.flatMap(row => addressesIn(row.text)))
    const ours = isUnder(platform.config.ownOrigins)
    const cleaned = (said: string) => withoutAddresses(said, address => written.has(address) || ours(address), '[link removed]')
    const plain = cleaned(text)
    const unmarked = withoutMarks(plain, marks)
    return unmarked === plain ? plain : cleaned(unmarked)
  }

  async function passTo(tx: Tx, accountId: AccountId, channel: string, entries: ReadonlyArray<{ entry_id: string; at: Date }>): Promise<void> {
    if (!entries.length) return
    const now = clock.now()
    const next = await waitingTurn(tx, accountId, channel, entries.reduce((first, row) => (row.at < first ? row.at : first), now), now)
    await tx.query('update bot_turn_entries set turn_id = $1 where entry_id = any($2)', [next, entries.map(row => row.entry_id)])
  }

  async function passOn(tx: Tx, accountId: AccountId, turnId: string, channel: string): Promise<void> {
    const { rows } = await tx.query<{ entry_id: string; lost: number; at: Date }>(
      'update bot_turn_entries t set lost = t.lost + 1 from bot_entries e where e.id = t.entry_id and t.turn_id = $1 returning t.entry_id, t.lost, e.at',
      [turnId],
    )
    const again = rows.filter(row => row.lost < MOST_LOST)
    await passTo(tx, accountId, channel, again)
    if (again.length < rows.length) await sayOf(tx, { id: turnId, account_id: accountId, channel }, 'lost', `I lost contact with your computer ${MOST_LOST} times while I was answering this, so I stopped. Send it again to try once more.`)
  }

  return {
    async hear(tx, accountId, message) {
      if (message.pressed) return press(tx, accountId, message, message.pressed)
      if ((await release(tx, accountId, message)) || (await decided(tx, accountId, message))) return
      const turn = await waitingTurn(tx, accountId, message.channel, message.at, after(message.at, WAIT.quiet))
      await tx.query('insert into bot_turn_entries (entry_id, turn_id, account_id, written_at) values ($1, $2, $3, $4) on conflict do nothing', [message.id, turn, accountId, message.writtenAt])
      const { channel } = message
      tx.afterCommit(() => void canAnswer(accountId).then(can => can && typing(accountId, channel), (error: unknown) => log.debug('bot.typing_failed', { accountId, error })))
    },

    async waitLonger(tx, accountId, at) {
      await tx.query(
        `update bot_turns set look_at = greatest(look_at, least($2::timestamptz + $3 * interval '1 millisecond', first_at + $4 * interval '1 millisecond'))
         where account_id = $1 and state = 'waiting' and held_by is null`,
        [accountId, at, WAIT.quiet, WAIT.longest],
      )
    },

    decide: (tx, accountId, question, given) => choose(tx, accountId, question, given, { id: question.id, channel: question.channel, at: clock.now() }),

    async look() {
      await letExpire()
      const mind = thinking()
      if (!mind) return 0
      const now = clock.now()
      await endStoppedAgain(now)
      await typeOn(now)
      const { rows } = await db.query<Waiting>(
        `update bot_turns set look_at = $2 where id in (
           select t.id from bot_turns t where t.state = 'waiting' and t.held_by is null and t.look_at <= $1
             and not exists (select 1 from bot_turns r where r.account_id = t.account_id and r.state = 'running')
           order by t.look_at limit 20 for update skip locked)
         returning id, account_id, channel, first_at, now, now_at`,
        [now, after(now, LOOK_AGAIN_MS)],
      )
      await Promise.all(rows.map(turn => lookAt(turn, mind).catch((error: unknown) => log.warn('bot.look_failed', { turnId: turn.id, accountId: turn.account_id, error }))))
      return rows.length
    },

    async begin(tx, accountId, turnId) {
      const mind = thinking()
      if (!mind || !isOn(accountId)) return null
      const { rows } = await tx.query<Waiting>("select id, account_id, channel, first_at, now, now_at from bot_turns where id = $1 and account_id = $2 and state = 'waiting' and held_by is null for update", [turnId, accountId])
      const turn = rows[0]
      if (!turn) return null
      const mayRead = await readingOf(tx, accountId)
      const now = clock.now()
      if (now >= after(turn.first_at, DAY)) return null
      if ((await tx.query("select 1 from bot_turns where account_id = $1 and state = 'running'", [accountId])).rowCount) return null
      const answering = await messagesOf(tx, turnId)
      const [first] = answering
      if (!first) {
        await end(tx, turnId, 'stopped')
        return null
      }
      const { turn: before, carried } = await closeQuestion(tx, accountId, async question => (await agreeingIn(tx, turnId, question)) ?? first.id)
      await tx.query("update bot_turns set state = 'running', started_at = $2, carried = $3, has_read = has_read is true or $4 where id = $1", [turnId, now, carried, mayRead])
      const answered = await steps.plainAnswer(tx, accountId, turnId, answering)
      const { prompt, ownOnly, behind, usedWeb } = await writePrompt(tx, { records, documents, work }, accountId, { at: now, mayRead, zone: turn.now?.zone ?? null, answering, carried, answered, now: turn.now && turn.now_at ? { at: turn.now_at, needs: turn.now.needs } : null, questionPrefix: mind.questionPrefix })
      const { rows: [earlier] } = await tx.query<{ lost: boolean; strange: boolean }>(
        `select exists (select 1 from bot_turn_entries where turn_id = $1 and lost > 0) as lost,
           exists (select 1 from bot_turns where id = $2 and own_only is not true) as strange`,
        [turnId, carried.length ? before : null],
      )
      const strangeBefore = earlier!.lost || (earlier!.strange && !(await steps.asksAnew(tx, accountId, turnId)))
      await tx.query('update bot_turns set own_only = $2, behind = $3, marks = $4, used_web = used_web or $5 where id = $1', [turnId, ownOnly && !strangeBefore, behind, marksIn(prompt), usedWeb])
      return prompt
    },

    async ended(tx, accountId, turnId, outcome, agent, usedWeb = null) {
      const { rows } = await tx.query<{ channel: string; outside: boolean; outside_read: boolean; used_web: boolean | null; own_only: boolean | null; behind: string[] | null; given: string[]; first_at: Date; marks: string[] }>(
        `select channel, outside, outside_read, used_web, own_only, behind, given, first_at, marks from bot_turns where id = $1 and account_id = $2 and (state = 'running' or (state = 'waiting' and $3 in ('failed', 'stopped'))) for update`,
        [turnId, accountId, outcome.state],
      )
      const turn = rows[0]
      if (!turn) return false
      if (outcome.state !== 'lost' && outcome.state !== 'stopped' && await sourceClosed(accountId, turn, tx)) outcome = { state: 'stopped' }
      const isNoted = (await tx.query("select 1 from bot_steps where turn_id = $1 and state = 'proposed'", [turnId])).rowCount > 0
      const written = 'text' in outcome ? (await clean(tx, accountId, outcome.text, turn.marks)).trim() : null
      const text = written && isNoted && outcome.state === 'asked' ? withNothingStarted(written) : written
      if (outcome.state === 'asked') await steps.dropUnhanded(tx, accountId, turnId)
      const proposed = outcome.state === 'done' && isNoted
      await end(tx, turnId, text === '' && !proposed ? 'failed' : outcome.state, usedWeb)
      const origin = turn.outside ? 'outside' : 'legan'
      const said = { id: turnId, account_id: accountId, channel: turn.channel }
      if (outcome.state === 'lost') await passOn(tx, accountId, turnId, turn.channel)
      else if (outcome.state === 'stopped') await sayOf(tx, said, 'stopped', 'This answer was stopped.')
      else if (outcome.state === 'failed' || (!text && !proposed)) {
        const why = 'error' in outcome ? shortened((await clean(tx, accountId, outcome.error, turn.marks)).trim(), 300) : `${nameOf(agent)} ended without an answer.`
        await sayOf(tx, said, 'failed', `I could not answer this. ${why}`, { origin, ownOnly: !('error' in outcome), ...madeFrom(turn, await names.named(tx, accountId, why)) })
      } else {
        const answers = (await messagesOf(tx, turnId)).map(message => message.id)
        const named = text ? await names.named(tx, accountId, text) : []
        if (text) await voice.say(tx, accountId, {
          key: `turn:${turnId}:answer`, channel: turn.channel, text, markdown: true, ...(turn.outside && { items: named.slice(0, MOST_NAMED) }), ...madeFrom(turn, named), belongsTo: answers.at(-1) ?? null, workspace: await turnWorkspace(tx, accountId, turnId), answers, origin, ownOnly: turn.own_only === true, usedWeb: usedWeb || turn.used_web !== false,
          ...(outcome.state === 'asked' && { question: { reason: 'turn', answers: null, expiresAt: after(clock.now(), DAY) } }),
        })
        if (proposed && await steps.settle(tx, accountId, { turnId, channel: turn.channel, belongsTo: answers.at(-1) ?? null }, turn.outside) && turn.outside) log.info('bot.steps_asked', { turnId, accountId, onlyTitles: !turn.outside_read })
      }
      if (!proposed) await steps.drop(tx, accountId, turnId)
      log.info('bot.turn_ended', { turnId, accountId, state: outcome.state })
      return true
    },

    async cleaner(accountId, turnId, written) {
      const { rows } = await db.query<{ marks: string[]; noted: boolean; behind: string[] | null; given: string[]; first_at: Date }>("select marks, behind, given, first_at, exists (select 1 from bot_steps s where s.turn_id = bot_turns.id and s.state = 'proposed') as noted from bot_turns where id = $1 and account_id = $2 and state = 'running'", [turnId, accountId])
      const [turn] = rows
      if (!turn || await sourceClosed(accountId, turn)) return null
      const { marks, noted } = turn
      const show = await shown(accountId, [written])
      const unmark = unmarkWith(marks)
      return (said, isOpen, asks) => {
        const text = asks && noted ? withNothingStarted(said) : said
        return show(unmark(isOpen ? beforeOpenId(text.slice(0, markStart(text, marks))) : text))
      }
    },

    async close(tx, accountId) {
      await lockConversation(tx, accountId)
      const { rows } = await tx.query<{ id: string; held_by: string | null }>("select id, held_by from bot_turns where account_id = $1 and state in ('waiting', 'running') order by state for update", [accountId])
      for (const { id, held_by: heldBy } of rows) {
        if (heldBy) await buttons.settle(tx, accountId, heldBy, null)
        await end(tx, id, 'stopped')
        await steps.drop(tx, accountId, id)
      }
      const question = await openQuestion(tx, accountId)
      if (question?.reason !== 'step') return { turns: rows.map(row => row.id), dropped: [] }
      await answer(tx, accountId, question.id, 'no', clock.now())
      await buttons.settle(tx, accountId, question.id, null)
      return { turns: rows.map(row => row.id), dropped: await steps.drop(tx, accountId, question.turn) }
    },

    async answering(accountId) {
      const { rows } = await db.query<{ turn: string; running: boolean }>("select id as turn, state = 'running' as running from bot_turns where account_id = $1 and state in ('waiting', 'running') and held_by is null order by state limit 1", [accountId])
      return rows[0] ?? null
    },

    async stop(tx, accountId, turnId) {
      const { rows } = await tx.query<{ channel: string }>("select channel from bot_turns where id = $1 and account_id = $2 and state in ('waiting', 'running') and held_by is null for update", [turnId, accountId])
      const turn = rows[0]
      if (!turn) return (await tx.query("select 1 from bot_turns where id = $1 and account_id = $2 and state = 'stopped'", [turnId, accountId])).rowCount > 0
      await end(tx, turnId, 'stopped')
      await steps.drop(tx, accountId, turnId)
      await sayOf(tx, { id: turnId, account_id: accountId, channel: turn.channel }, 'stopped', 'This answer was stopped.')
      return true
    },

    async endStopped(accountId) {
      for (const turn of await stoppedAtWork(accountId)) await endWork(turn)
    },

    lock: lockTurns,

    async without(tx, accountId, entryIds) {
      await lockTurns(tx, accountId)
      const { rows } = await tx.query<{ id: string; channel: string; state: string; held: boolean }>(
        `select id, channel, state, coalesce(held_by = any($2), false) as held from bot_turns where account_id = $1 and state in ('waiting', 'running')
           and (held_by = any($2) or exists (select 1 from bot_turn_entries m where m.turn_id = bot_turns.id and m.entry_id = any($2))) order by state for update`,
        [accountId, entryIds],
      )
      const ended: string[] = []
      for (const { id, channel, state, held } of rows) {
        const { rows: others } = await tx.query<{ entry_id: string; at: Date }>('select t.entry_id, e.at from bot_turn_entries t join bot_entries e on e.id = t.entry_id where t.turn_id = $1 and t.entry_id <> all($2)', [id, entryIds])
        if (state === 'waiting' && others.length && !held) continue
        await end(tx, id, 'stopped')
        await steps.drop(tx, accountId, id)
        if (state === 'running') await passTo(tx, accountId, channel, others)
        ended.push(id)
      }
      return ended
    },

    async closeAsked(tx, accountId, ids) {
      const question = await openQuestion(tx, accountId)
      if (!question || !ids.includes(question.id)) return
      const { carried: asked } = await closeQuestion(tx, accountId, async () => 'no')
      if (!asked.some(id => ids.includes(id))) return
      const { rows } = await tx.query<{ entry_id: string; channel: string; at: Date }>('select id as entry_id, channel, at from bot_entries where account_id = $1 and id = any($2) and id <> all($3) order by at, seq', [accountId, asked, ids])
      const last = rows.at(-1)
      if (last) await passTo(tx, accountId, last.channel, rows)
    },

    async closeUnsent(tx, accountId, question) {
      const open = await openQuestion(tx, accountId)
      if (open?.id !== question) return
      await closeQuestion(tx, accountId, async () => 'no')
      await tx.query('update bot_entries set expires_at = $2, changed_at = $2 where id = $1 and answered_at is null', [question, clock.now()])
    },

    async restart(tx, accountId, written) {
      await lockConversation(tx, accountId)
      const { rows } = await tx.query<{ id: string; channel: string; state: string; started_at: Date | null }>("select id, channel, state, started_at from bot_turns where account_id = $1 and state in ('waiting', 'running') order by state for update", [accountId])
      const running = rows.filter(turn => turn.state === 'running' && (!written || (turn.started_at && turn.started_at >= written)))
      for (const { id, channel } of running) {
        const { rows: entries } = await tx.query<{ entry_id: string; at: Date }>('select t.entry_id, e.at from bot_turn_entries t join bot_entries e on e.id = t.entry_id where t.turn_id = $1', [id])
        await end(tx, id, 'stopped')
        await steps.drop(tx, accountId, id)
        await passTo(tx, accountId, channel, entries)
      }
      return running.map(turn => turn.id)
    },
  }
}

export async function wordsOf(db: Queryable, turnIds: readonly string[]): Promise<Array<{ id: string; text: string }>> {
  const { rows } = await db.query<{ id: string; text: string }>('select e.id, e.text from bot_turn_entries t join bot_entries e on e.id = t.entry_id where t.turn_id = any($1) and e.text is not null order by e.at, e.seq', [turnIds])
  return rows
}
