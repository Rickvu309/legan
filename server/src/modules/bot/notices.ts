import type { Hono } from 'hono'
import type { Need, NeedReason } from '../../../../shared/index.ts'
import { HttpError, shortened, type AccountId, type Env, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { Buttons, ShowChoice, Step } from './buttons.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { NeedsHandle } from '../needs/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { allowReading, change, changeBody, enrol, keyOf, less, lessText, lockPerson, noteTakesOver, pause, quietOf, readsOf, sentToday, shown, takeOver, verdictOn, zoneFor, type Kind, type Pause, type Person, type Reached, type Verdict } from './controls.ts'
import { createDailyNote } from './dailyNote.ts'
import { EVENING, inQuiet, isMorning, localAt, nextLook, NOTE_MINUTES, noteDay, restWaitsFor, type Local } from './day.ts'
import { endsItsSend, type DropRest } from './ending.ts'
import { APP, holdBack, keepInApp, type RecordEntry } from './entries.ts'
import { dueText, HAS_ENDED, hiddenText, itemsIn, MESSAGE_SUBJECT, messageText, noticeText, replyHint, stoppedByPerson, ZONE_TEXT, type Told } from './noticeWords.ts'
import { behindNeeds, closedAmong, type Behind, type FullReader, type Records } from './needs.ts'
import { pressPage } from './pages.ts'
import type { Stops } from './stops.ts'
import type { MayGo, Speak, Voice, Waiting } from './voice.ts'
import { SUBJECT_CHARS } from './words.ts'

const ZONE_KEY = 'zone:'
const CHANGED_TOPIC = 'runs.changed.bot'
const SEND_TOPIC = 'bot.notice'
const PRESSED_TOPIC = 'bot.notice.pressed'
const SECOND = 1000
const HOUR = 60 * 60 * SECOND
const SETTLE_MS = 30 * SECOND
const LOOK_EVERY_MS = 5 * SECOND
const LOOK_AGAIN_MS = 5 * 60 * SECOND
const DUE_WITHIN_MS = 48 * HOUR
const LOST_AGAIN_MS = HOUR
const PAGE = 500
const NOTHING: Behind = { issues: [], documents: [] }
const AT_ONCE = 20
const AGAIN_PATH = '/bot/again'
const AGAIN_FOR_MS = 7 * 24 * HOUR

export type Tells = (accountId: AccountId, run: RunView) => Promise<boolean>

export type Reach = (accountId: AccountId) => Promise<Reached>

export type Begun = (accountId: AccountId, key: string) => Promise<boolean>

type Send = { accountId: AccountId; key: string; needId: string; runId: RunId; state: RunView['state']; about?: Behind }

type Deps = {
  platform: Platform
  identity: Pick<IdentityHandle, 'account' | 'accountIds' | 'requireAccount'>
  record: RecordEntry
  work: Pick<RunsHandle, 'get' | 'latest' | 'newestOn' | 'closedRuns' | 'rerun' | 'startedBy'>
  records: Pick<WorkspaceHandle, 'get' | 'issue'> & Records
  voice: Voice
  stops: Stops
  buttons: Pick<Buttons, 'add' | 'link' | 'linked'>
  showChoice(): ShowChoice | null
  needs: Pick<NeedsHandle, 'list' | 'zone' | 'sharedIssueNotice'>
  readable: FullReader
  tells(): Tells | null
  reach(): Reach | null
  begun(): Begun | null
  speak(): Speak | null
  dropRest(): DropRest | null
}

export type Notices = {
  retryLink(accountId: AccountId, item: string, key: string): Promise<string | null>
  mayGo: MayGo
  look(): Promise<void>
  act(accountId: AccountId, entryId: string, step: Exclude<Step, 'undo'>, channel: string): Promise<string>
  pause(tx: Tx, accountId: AccountId, wanted: Pause): Promise<void>
  routes(app: Hono<Env>): void
}

const KINDS: Partial<Record<NeedReason, Kind>> = { waiting: 'needs_you', finished: 'finished', failed: 'failed' }

const isWorking = (run: RunView): boolean => run.state === 'running' || run.state === 'stopping' || (run.state === 'queued' && (!run.queuedCause || run.queuedCause === 'plan_limit'))

const BY_PERSON: ReadonlySet<string | undefined> = new Set(['accepted', 'changes_requested', 'canceled'])

const TOO_OLD = 'This notice is too old to try again from. Open the work in Legan.'
const NEWER = 'There is newer work on this already, so nothing has changed.'

const BUSY = 'That didn’t work, so nothing has changed. Press again.'

const MOVED_ON = 'This work has moved on since, so nothing has changed.'

const ENDED = new Set(['canceled', 'duplicate'])

const lossesOf = (need: Need): string => `${need.id}:lost:`

const factOf = (need: Need, run: RunView): string => (run.state === 'lost' ? `${lossesOf(need)}${run.lostAt}` : `${need.id}:${run.state}:${run.endedAt ?? ''}`)

const wait = (tx: Tx, accountId: AccountId, entryId: string, needId: string, until: 'morning' | 'evening') =>
  tx.query('insert into bot_notice_waits (entry_id, account_id, need_id, until) select id, $2, $3, $4 from bot_entries where id = $1 on conflict do nothing', [entryId, accountId, needId, until])

async function isKnown(tx: Tx, accountId: AccountId, fact: string): Promise<boolean> {
  await takeOver(tx, accountId, { fact })
  return (await tx.query('select 1 from bot_notice_told where account_id = $1 and fact = $2', [accountId, fact])).rowCount > 0
}

const toldLost = async (tx: Tx, accountId: AccountId, need: Need, since: Date): Promise<Date | null> =>
  (await tx.query<{ at: Date }>('select at from bot_notice_told where account_id = $1 and at > $3 and starts_with(fact, $2) order by at desc limit 1', [accountId, lossesOf(need), since])).rows[0]?.at ?? null

export function createNotices({ platform, identity, record, work, records, voice, stops, buttons, showChoice, needs, readable, tells, reach, begun, speak, dropRest }: Deps): Notices {
  const { db, clock, outbox, log, config } = platform

  const retryUrl = async (accountId: AccountId, entryId: string) => `${config.taskOrigin}/api${AGAIN_PATH}?t=${await buttons.link(accountId, entryId)}`

  const isSilent = () => !config.bot.notices

  const after = (ms: number) => new Date(clock.now().getTime() + ms)

  async function startedAt(): Promise<Date> {
    await db.query('insert into bot_notice_start (at) values ($1) on conflict do nothing', [clock.now()])
    const { rows } = await db.query<{ at: Date }>('select at from bot_notice_start')
    return rows[0]?.at ?? clock.now()
  }

  const reached = async (accountId: AccountId): Promise<Reached> => (await reach()?.(accountId)) ?? {}

  async function here(accountId: AccountId): Promise<{ slug: string | null } | null> {
    const account = await identity.account(accountId)
    return account && { slug: account.workspace?.slug ?? null }
  }

  const tellOnce = (tx: Tx, accountId: AccountId, fact: string, entryId: string | null, kind: Kind) =>
    tx.query('insert into bot_notice_told (account_id, fact, entry_id, kind, at) values ($1, $2, $3, $4, $5)', [accountId, fact, entryId, kind, clock.now()])

  async function write(tx: Tx, accountId: AccountId, { kind, need, hidden }: Told, fact: string, text: string, { channel, heldBack, until }: Verdict, { retry = null, about, workspace = null }: { retry?: RunId | null; about?: Behind; workspace?: AccountId | null } = {}): Promise<string> {
    const id = await record(tx, accountId, { key: keyOf(accountId, fact), kind: 'notice', subkind: kind, author: 'legan', origin: 'outside', channel, itemId: hidden ? null : need.issue, text, reason: need.reason, heldBack, content: { path: hidden ? '' : need.path, product: need.product, ...(retry && !hidden && { retry }), ...(about && { about }) }, workspace, at: clock.now() })
    await tellOnce(tx, accountId, fact, id, kind)
    if (until) await wait(tx, accountId, id, need.id, until)
    return id
  }

  async function countedDue(tx: Tx, accountId: AccountId, needId: string, channel: string, heldBack: string | null): Promise<string> {
    const id = await record(tx, accountId, { key: keyOf(accountId, needId), kind: 'notice', subkind: 'due', author: 'legan', origin: 'outside', channel, text: hiddenText('due'), reason: 'due', heldBack, content: { path: '', product: 'office' }, at: clock.now() })
    await tx.query('update bot_notice_told set entry_id = $3 where account_id = $1 and fact = $2 and entry_id is null', [accountId, needId, id])
    return id
  }

  async function askZone(tx: Tx, accountId: AccountId, person: Person, workspace: string | null, reachable: Reached, channel: string): Promise<void> {
    if (isSilent() || person.zone || workspace || person.zone_asked_at) return
    await tx.query('update bot_notice_people set zone_asked_at = $2 where account_id = $1', [accountId, clock.now()])
    await voice.say(tx, accountId, { key: `${ZONE_KEY}${accountId}:${clock.now().getTime()}`, channel: reachable[channel]?.chats ? channel : APP, text: ZONE_TEXT, ownOnly: true, unasked: true })
  }

  async function sawQuestion(accountId: AccountId, run: RunView, need: Need): Promise<boolean> {
    if (run.state !== 'waiting_input') return false
    const session = await records.get(accountId, 'agentSessions', run.sessionId)
    return (session?.data?.seenAt ?? '') >= need.since
  }

  const isDecided = async (accountId: AccountId, { work: build }: RunView): Promise<boolean> =>
    build?.action === 'build' && BY_PERSON.has((await records.get(accountId, 'workOrders', build.order))?.data?.stage)

  const linkTo = (product: Need['product'], slug: string | null, path: string): string | null => {
    const origin = product === 'factory' ? config.apps['factory'] : config.taskOrigin
    return origin && slug ? `${origin}/${slug}${path}` : null
  }

  function openLine(shownNeeds: ReadonlyArray<Pick<Need, 'product'>>, slug: string | null): string {
    const address = shownNeeds.every(need => need.product === 'factory') ? linkTo('factory', slug, '/factory') : linkTo('office', slug, '')
    return address ? `\n\nOpen Legan: ${address}` : ''
  }

  const dueNow = async (accountId: AccountId): Promise<string[]> => (await needs.list(accountId)).flatMap(need => (need.reason === 'due' ? [need.id] : []))

  const dailyNote = createDailyNote({ platform, record, isSilent, records, work, needs: readable, dueNow, stops, reached, begun, speak, dropRest, openLine, askZone })

  async function tell(accountId: AccountId, runId: RunId): Promise<void> {
    const run = await work.get(accountId, runId)
    if (!run || isWorking(run) || stoppedByPerson(run) || (await tells()?.(accountId, run))) return
    const own = (await needs.list(accountId)).find(one => one.run === runId && KINDS[one.reason])
    const need = own ?? (run.issueId ? await needs.sharedIssueNotice(accountId, runId) : undefined)
    const kind = need && KINDS[need.reason]
    if (!need || !kind || (await isDecided(accountId, run)) || new Date(need.since) <= (await startedAt()) || (await sawQuestion(accountId, run, need)) || !(await here(accountId))) return
    const about = (await behindNeeds(records, work, accountId, [need]))(need.id)
    const [reachable, zone, isClosed] = await Promise.all([reached(accountId), needs.zone(accountId), closedAmong(records, work, accountId, [about])])
    const hidden = (run.issueId !== null && need.issue === null) || isClosed(about)
    const fact = factOf(need, run)
    const key = keyOf(accountId, fact)
    await db.tx(async tx => {
      const now = clock.now()
      const person = await lockPerson(tx, accountId, now)
      if (await isKnown(tx, accountId, fact)) return
      const lost = run.state === 'lost' ? await toldLost(tx, accountId, need, after(-LOST_AGAIN_MS)) : null
      if (lost) {
        await tx.query('update bot_notice_signals set look_at = $2 where run_id = $1', [runId, new Date(lost.getTime() + LOST_AGAIN_MS)])
        return
      }
      const local = localAt(now, zoneFor(person, zone))
      const verdict = verdictOn(kind, person, reachable, local, now, { silent: isSilent() })
      await write(tx, accountId, { kind, need, hidden }, fact, hidden ? hiddenText(kind) : noticeText(kind, need, run), verdict, { retry: kind === 'failed' && !run.work && !run.factory ? runId : null, about: hidden ? NOTHING : about, workspace: (await work.get(accountId, runId, { tx })) ? accountId : null })
      if (verdict.heldBack === null) {
        if (verdict.channel !== APP) {
          await tx.query('update bot_notice_people set sent_on = $2, sent = $3 where account_id = $1', [accountId, local.day, sentToday(person, local.day) + 1])
          await outbox.add(tx, SEND_TOPIC, key, { accountId, key, needId: need.id, runId, state: run.state, about: hidden ? NOTHING : about } satisfies Send)
        }
        await askZone(tx, accountId, person, zone, reachable, verdict.channel)
      }
      log.info('bot.noticed', { accountId, runId, kind, channel: verdict.channel, heldBack: verdict.heldBack })
    })
  }

  outbox.on<{ accountId: AccountId; runId: RunId }>(CHANGED_TOPIC, async ({ payload: { accountId, runId } }) => {
    if (!(await here(accountId))) return
    await db.query('insert into bot_notice_signals (run_id, account_id, look_at) values ($1, $2, $3) on conflict (run_id) do update set look_at = excluded.look_at', [runId, accountId, after(SETTLE_MS)])
  })

  outbox.on<Send>(SEND_TOPIC, endsItsSend(async ({ payload: { accountId, key, needId, runId, state, about } }) => {
    const { rows } = await db.query<{ id: string; kind: Kind; channel: string; text: string; item_id: string | null; path: string; product: Need['product']; retry: boolean; recipient: AccountId | null }>(
      "select id, subkind as kind, channel, text, item_id, content->>'to' as recipient, content ? 'retry' as retry, content->>'path' as path, content->>'product' as product from bot_entries where account_id = $1 and key = $2 and held_back is null and refs = '{}' and channel <> $3",
      [accountId, key, APP],
    )
    const [entry] = rows
    const account = await here(accountId)
    if (!entry || !account) return
    if (isSilent()) return keepInApp(db, accountId, key, clock.now())
    const run = await work.get(accountId, runId)
    if (!run || run.state !== state || isWorking(run) || (await isDecided(accountId, run))) return holdBack(db, accountId, key, 'no_longer_true')
    if (!(await mayGo(accountId, key, entry.channel, [{ kind: entry.kind, needId, entryId: entry.id, ...(about && { about }) }], { alone: entry.kind }))) return
    const hint = entry.item_id && !run.factory ? replyHint(state, await work.startedBy(accountId, runId, entry.recipient ?? accountId)) : ''
    await speak()?.({ accountId, key, channel: entry.channel, text: `Legan: ${entry.text}${hint}`, origin: 'outside', replyTo: [], answer: null, itemId: entry.item_id, open: linkTo(entry.product, account.slug, entry.path), buttons: () => buttons.add(accountId, key), ...(entry.retry && { again: () => retryUrl(accountId, entry.id) }), notice: { subject: shortened(entry.text, SUBJECT_CHARS), stop: () => stops.add(accountId, entry.kind, entry.channel) } })
  }, ({ key }) => [key], dropRest))

  async function mayGo(accountId: AccountId, key: string, from: string, told: readonly Waiting[], { alone, items, tried = false }: Parameters<MayGo>[4] = {}): Promise<boolean> {
    if (!(await here(accountId))) return false
    const about = [{ issues: items ?? [], documents: [] }, ...told.flatMap(one => one.about ?? [])]
    const [reachable, zone, isClosed] = await Promise.all([reached(accountId), needs.zone(accountId), closedAmong(records, work, accountId, about)])
    const closed = told.some(one => !one.about) || about.some(isClosed)
    if (tried && !closed) return true
    const mayHaveArrived = closed && (tried || ((await begun()?.(accountId, key)) ?? false))
    return db.tx(async tx => {
      const now = clock.now()
      const person = await lockPerson(tx, accountId, now)
      const local = localAt(now, zoneFor(person, zone))
      const { channel, until, ...verdict } = verdictOn(alone ?? 'needs_you', alone ? person : { ...person, needs_you: 'at_once' }, reachable, local, now, { counted: true })
      const still = told.filter(one => person[one.kind] !== 'off')
      const heldBack = (closed && channel !== APP ? 'not_readable' : null) ?? verdict.heldBack ?? (still.length < told.length ? 'kind_off' : channel === from || channel === APP ? null : 'moved')
      if (!heldBack && channel === from) return true
      if (heldBack && key.startsWith(ZONE_KEY)) await tx.query('update bot_notice_people set zone_asked_at = null where account_id = $1', [accountId])
      if (heldBack) await holdBack(tx, accountId, key, heldBack)
      else await keepInApp(tx, accountId, key, now)
      if (channel !== APP && !mayHaveArrived) for (const { entryId, needId } of still) await wait(tx, accountId, entryId ?? (await countedDue(tx, accountId, needId, from, heldBack)), needId, until ?? restWaitsFor(quietOf(person), local.minute))
      return false
    })
  }

  const pressed = (tx: Tx, accountId: AccountId, entryId: string, step: Exclude<Step, 'undo'>) => outbox.add(tx, PRESSED_TOPIC, `${entryId}:${step}`, { accountId, entryId })

  outbox.on<{ accountId: AccountId; entryId: string }>(PRESSED_TOPIC, async ({ payload: { accountId, entryId } }) => {
    if (isSilent()) return
    const { rows } = await db.query<{ key: string; channel: string; refs: string[]; text: string; path: string; product: Need['product']; about: Behind | null }>(
      "select e.key, e.channel, e.refs, e.text, e.content->'about' as about, e.content->>'path' as path, e.content->>'product' as product from bot_buttons b join bot_entries e on e.id = b.entry_id where b.entry_id = $2 and b.account_id = $1 and e.kind = 'notice' and e.refs <> '{}'",
      [accountId, entryId],
    )
    const [entry] = rows
    const account = entry && await here(accountId)
    if (!account) return
    const isOpen = entry.about && !(await closedAmong(records, work, accountId, [entry.about]))(entry.about)
    await showChoice()?.({ accountId, channel: entry.channel, refs: entry.refs, text: entry.text, choice: null, ...(isOpen && { buttons: () => buttons.add(accountId, entry.key), open: linkTo(entry.product, account.slug, entry.path) }) })
  })

  const lessOf = (accountId: AccountId, entryId: string) => db.tx(async tx => {
    const done = await less(tx, accountId, entryId, clock.now())
    if (!done) return null
    const said = lessText(done.kind, done.now, done.inNote)
    if (done.first) {
      await voice.say(tx, accountId, { key: `less:${entryId}`, channel: APP, text: said, belongsTo: done.shown ? entryId : null, ownOnly: true })
      await pressed(tx, accountId, entryId, 'less')
    }
    return { kind: done.kind, now: done.now, said }
  })

  async function startAgain(accountId: AccountId, person: AccountId, entryId: string, runId: RunId, startedFrom: string | null): Promise<{ said: string; stays?: true }> {
    const run = await work.get(accountId, runId)
    const issue = run?.issueId ? await records.issue(accountId, run.issueId) : null
    if (!run || (run.issueId && (!issue || ENDED.has(String(issue.status))))) return { said: 'This work is closed or deleted, so nothing has changed.' }
    try {
      await work.rerun(accountId, runId, { requestId: `tap:${entryId}`, startedBy: person, startedFrom, unlessMoved: true })
      return { said: 'All right, I’ll try again.' }
    } catch (error) {
      if (!(error instanceof HttpError) || error.status >= 500) throw error
      log.info('bot.not_tried_again', { accountId, runId, code: error.code })
      if (error.code === 'work_moved_on') return { said: MOVED_ON }
      if (error.code === 'not_found') return { said: NEWER, stays: true }
      if (error.code === 'run_superseded') return { said: NEWER }
      if (error.code === 'issue_private' || error.code === 'issue_required') return { said: error.message, stays: true }
      return { said: error.code === 'session_busy' ? BUSY : 'I can’t try this again as it was. Open the work to start it another way.', stays: true }
    }
  }

  async function again(accountId: AccountId, entryId: string, via: { person: AccountId } | { channel: string } | { mail: string }): Promise<string | null> {
    const { rows } = await db.query<{ retry: RunId | null; recipient: AccountId | null; old: boolean }>("select content->>'to' as recipient, content->>'retry' as retry, at <= $3 as old from bot_entries where id = $2 and account_id = $1 and kind = 'notice'", [accountId, entryId, after(-AGAIN_FOR_MS)])
    if (!rows[0]) return null
    const { retry, old, recipient } = rows[0]
    if (!retry) return NEWER
    if (old) return TOO_OLD
    const person = 'person' in via ? via.person : recipient ?? accountId
    let startedFrom = 'channel' in via ? via.channel : null
    if ('mail' in via) startedFrom = person === accountId ? via.mail : (await identity.account(person))?.email ?? null
    const { said, stays } = await startAgain(accountId, person, entryId, retry, startedFrom)
    if (stays) return said
    const first = await db.tx(async tx => {
      const { rowCount } = await tx.query("update bot_entries set content = content - 'retry', changed_at = $3 where id = $2 and account_id = $1 and content ? 'retry'", [accountId, entryId, clock.now()])
      if (rowCount) await pressed(tx, accountId, entryId, 'again')
      return rowCount > 0
    })
    return first ? said : NEWER
  }

  async function againByMail(token: string): Promise<{ title: string; text: string }> {
    const found = await buttons.linked(token, after(-AGAIN_FOR_MS))
    const owner = found && await identity.account(found.accountId)
    if (!owner) return { title: 'This link no longer works.', text: 'Open the work in Legan instead.' }
    return { title: (await again(found.accountId, found.entryId, { mail: owner.email })) ?? NEWER, text: 'You can close this page.' }
  }

  async function together(at: 'morning' | 'evening', accountId: AccountId, local: Local, zone: string | null, slug: string | null): Promise<void> {
    const silent = isSilent()
    const [list, reachable, since] = await Promise.all([needs.list(accountId), reached(accountId), startedAt()])
    const behind = await behindNeeds(records, work, accountId, list)
    const isClosed = await closedAmong(records, work, accountId, list.map(need => behind(need.id)))
    const isHidden = (need: Need) => isClosed(behind(need.id))
    await db.tx(async tx => {
      const now = clock.now()
      const person = await lockPerson(tx, accountId, now)
      if (at === 'morning' && (person.morning_on ?? '') >= local.day) return
      const told: Array<Told & { entryId: string | null }> = []
      const used = zoneFor(person, zone)
      const newest = now.getTime() - DUE_WITHIN_MS
      const due = at === 'evening' ? [] : list.filter(need => need.reason === 'due' && new Date(need.since) > since && Date.parse(need.since) > newest)
      const verdict = verdictOn('due', person, reachable, local, now, { silent, inMessage: true })
      for (const need of due) {
        if (await isKnown(tx, accountId, need.id)) continue
        const hidden = isHidden(need)
        const isTold = verdict.heldBack === null && !silent
        if (hidden && isTold && verdict.channel !== APP) await tellOnce(tx, accountId, need.id, null, 'due')
        const entryId = hidden && isTold && verdict.channel !== APP ? null : await write(tx, accountId, { kind: 'due', need, hidden }, need.id, hidden ? hiddenText('due') : dueText(need, now, used), verdict)
        if (isTold) told.push({ kind: 'due', need, hidden, entryId })
      }
      const open = verdictOn('needs_you', { ...person, needs_you: 'at_once' }, reachable, local, now, { inMessage: true })
      if (open.heldBack !== 'paused' && !silent) {
        const { rows } = await tx.query<{ entry_id: string; need_id: string; kind: Kind; item: string | null; hidden: boolean }>(
          `with gone as (delete from bot_notice_waits where account_id = $1 and ($2 = 'morning' or until = 'evening') returning entry_id, need_id)
           select gone.entry_id, gone.need_id, e.subkind as kind, e.item_id as item, e.content->>'path' = '' as hidden from gone join bot_entries e on e.id = gone.entry_id order by e.at, e.seq`,
          [accountId, at],
        )
        for (const { entry_id, need_id, kind, item, hidden } of rows) {
          const need = list.find(one => one.id === need_id)
          if (need && person[kind] !== 'off' && !told.some(one => one.need.id === need.id)) told.push({ kind, need, hidden: hidden || isHidden(need) || (item !== null && !need.issue), entryId: entry_id })
        }
      }
      if (at === 'morning') await tx.query('update bot_notice_people set morning_on = $2 where account_id = $1', [accountId, local.day])
      if (!told.length) return
      if (open.channel !== APP) {
        const items = itemsIn(told, now, used)
        await voice.say(tx, accountId, { key: `notices:${accountId}:${local.day}:${at}`, channel: open.channel, text: messageText(at, told, now, used) + openLine(told.map(({ need }) => need), slug), origin: 'outside', unasked: true, told: told.map(({ kind, need, hidden, entryId }) => ({ kind, needId: need.id, entryId, about: hidden ? NOTHING : behind(need.id) })), ...(items?.length && { items }), notice: { subject: MESSAGE_SUBJECT[at], kind: null } })
      }
      await askZone(tx, accountId, person, zone, reachable, open.channel)
      log.info('bot.noticed_together', { accountId, at, count: told.length, channel: open.channel })
    })
  }

  async function lookAt(accountId: AccountId, claimed: Date): Promise<void> {
    const account = await here(accountId)
    if (!account) return
    const zone = await needs.zone(accountId)
    const { person, waits } = await db.tx(async tx => ({
      person: await lockPerson(tx, accountId, clock.now()),
      waits: (await tx.query("select 1 from bot_notice_waits where account_id = $1 and until = 'evening' limit 1", [accountId])).rowCount > 0,
    }))
    const now = clock.now()
    const local = localAt(now, zoneFor(person, zone))
    const quiet = quietOf(person)
    const { note_at: note } = person
    const day = note === null ? null : noteDay(now, zoneFor(person, zone), note)
    if (day) await dailyNote.write(accountId, day, zone, account.slug)
    const noteMayCome = note !== null && noteTakesOver(person) && local.minute < note + NOTE_MINUTES
    const next = isMorning(quiet, local.minute) && !noteMayCome && (person.morning_on ?? '') < local.day ? 'morning' : waits && local.minute >= EVENING && !inQuiet(quiet, local.minute) ? 'evening' : null
    const waitsForNote = next !== null && (await dailyNote.isOnItsWay(accountId))
    if (next && !waitsForNote) await together(next, accountId, local, zone, account.slug)
    await db.query('update bot_notice_people set look_at = $2 where account_id = $1 and look_at = $3', [accountId, waitsForNote ? after(LOOK_AGAIN_MS) : nextLook(now, quiet, local.minute, note), claimed])
  }

  let enrolAt = 0

  async function enrolAll(): Promise<void> {
    if (clock.now().getTime() < enrolAt) return
    let added = 0
    let last: AccountId | undefined
    for (;;) {
      const ids = await identity.accountIds({ limit: PAGE, ...(last && { after: last }) })
      if (ids.length) added += await enrol(db, ids, clock.now())
      last = ids.at(-1)
      if (ids.length < PAGE) break
    }
    enrolAt = clock.now().getTime() + HOUR
    if (added) log.info('bot.notices_enrolled', { added })
  }

  const settle = (jobs: ReadonlyArray<{ accountId: AccountId; job: Promise<unknown> }>) => Promise.all(jobs.map(({ accountId, job }) => job.catch((error: unknown) => log.warn('bot.notice_failed', { accountId, error }))))

  async function lookAtSignals(): Promise<number> {
    const now = clock.now()
    const { rows } = await db.query<{ run_id: RunId; account_id: AccountId; look_at: Date }>(
      `update bot_notice_signals set look_at = $2 where run_id in (select run_id from bot_notice_signals where look_at <= $1 order by look_at limit ${AT_ONCE} for update skip locked) returning run_id, account_id, look_at`,
      [now, after(LOOK_AGAIN_MS)],
    )
    await settle(rows.map(({ run_id, account_id, look_at }) => ({
      accountId: account_id,
      job: tell(account_id, run_id).then(() => db.query('delete from bot_notice_signals where run_id = $1 and look_at = $2', [run_id, look_at])),
    })))
    return rows.length
  }

  async function lookAtPeople(): Promise<number> {
    const { rows } = await db.query<{ account_id: AccountId; look_at: Date }>(
      `update bot_notice_people set look_at = $2 where account_id in (select account_id from bot_notice_people where look_at <= $1 order by look_at limit ${AT_ONCE} for update skip locked) returning account_id, look_at`,
      [clock.now(), after(LOOK_AGAIN_MS)],
    )
    await settle(rows.map(({ account_id, look_at }) => ({ accountId: account_id, job: lookAt(account_id, look_at) })))
    return rows.length
  }

  async function look(): Promise<void> {
    await startedAt()
    await enrolAll()
    while (!platform.shutdown.aborted && (await lookAtSignals())) {}
    while (!platform.shutdown.aborted && (await lookAtPeople())) {}
  }

  let looking = false
  platform.every(LOOK_EVERY_MS, async () => {
    if (looking) return
    looking = true
    try {
      await look()
    } finally {
      looking = false
    }
  })

  async function view(accountId: AccountId) {
    const [reachable, zone, reads] = await Promise.all([reached(accountId), needs.zone(accountId), readsOf(db, accountId)])
    return shown(await db.tx(tx => lockPerson(tx, accountId, clock.now())), reachable, zone, reads, clock.now())
  }

  return {
    look,
    mayGo,
    async retryLink(accountId, item, key) {
      const { rows: [entry] } = await db.query<{ id: string; recipient: AccountId | null; retry: string; about: Behind }>(
        "select id, content->>'to' as recipient, content->>'retry' as retry, content->'about' as about from bot_entries where account_id = $1 and item_id = $2 and key = $3 and kind = 'notice' and content ? 'retry' and at > $4",
        [accountId, item, key, after(-AGAIN_FOR_MS)],
      )
      if (!entry?.about || (await closedAmong(records, work, accountId, [entry.about]))(entry.about)) return null
      const issue = await records.issue(accountId, item)
      if (!issue || issue.status === 'done' || ENDED.has(String(issue.status))) return null
      if ((await work.newestOn(accountId, item, entry.recipient ?? accountId))?.id !== entry.retry) return null
      const latest = await work.newestOn(accountId, item)
      if (!latest || (latest.id !== entry.retry && (!HAS_ENDED.has(latest.state) || latest.state === 'waiting_input'))) return null
      return retryUrl(accountId, entry.id)
    },
    act: async (accountId, entryId, step, channel) => (step === 'again' ? await again(accountId, entryId, { channel }) : (await lessOf(accountId, entryId))?.said) ?? NEWER,
    async pause(tx, accountId, wanted) {
      await pause(tx, accountId, wanted, clock.now(), zoneFor(await lockPerson(tx, accountId, clock.now()), await needs.zone(accountId, { tx })))
    },
    routes(app) {
      pressPage(app, AGAIN_PATH, () => ({ ask: 'Try this work again?', effect: 'Legan starts it once more on your computer.', press: 'Try again' }), againByMail)

      app.get('/bot/notices', async ctx => ctx.json(await view(await identity.requireAccount(ctx))))

      app.patch('/bot/notices', async ctx => {
        const accountId = await identity.requireAccount(ctx)
        const { mayRead, ...wanted } = changeBody.parse(await ctx.req.json())
        const [reachable, zone] = await Promise.all([reached(accountId), needs.zone(accountId)])
        if (mayRead !== undefined) await db.tx(tx => allowReading(tx, accountId, mayRead, clock))
        if (mayRead === undefined || Object.keys(wanted).length) await db.tx(tx => change(tx, accountId, wanted, reachable, zone, clock.now()))
        return ctx.json(await view(accountId))
      })

      app.post('/bot/notices/:entryId/again', async ctx => {
        const person = await identity.requireAccount(ctx)
        const said = await again(person, ctx.req.param('entryId'), { person })
        if (said === null) throw new HttpError(404, 'message_deleted', 'This message is deleted.')
        return ctx.json({ said })
      })

      app.post('/bot/notices/:entryId/less', async ctx => {
        const accountId = await identity.requireAccount(ctx)
        const answer = await lessOf(accountId, ctx.req.param('entryId'))
        if (!answer) throw new HttpError(404, 'not_found', 'Nothing is here.')
        return ctx.json(answer)
      })
    },
  }
}
