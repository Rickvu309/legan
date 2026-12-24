import type { Hono } from 'hono'
import type { Need, NeedReason } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Env, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { Buttons, ShowChoice, Step } from './buttons.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { NeedsHandle } from '../needs/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { change, changeBody, enrol, less, lessText, lockPerson, pause, quietOf, sentToday, shown, verdictOn, zoneFor, type Kind, type Pause, type Person, type Reached, type Verdict, type Way } from './controls.ts'
import { EVENING, inQuiet, isMorning, localAt, nextLook, restWaitsFor, type Local } from './day.ts'
import { APP, holdBack, keepInApp, record } from './entries.ts'
import { dueText, itemsIn, MESSAGE_SUBJECT, messageText, noticeText, replyHint, ZONE_TEXT, type Told } from './noticeWords.ts'
import { pressPage } from './pages.ts'
import type { Stops } from './stops.ts'
import type { MayGo, Speak, Voice, Waiting } from './voice.ts'
import { short, SUBJECT_CHARS } from './words.ts'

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
const AT_ONCE = 20
const AGAIN_PATH = '/bot/again'
const AGAIN_FOR_MS = 7 * 24 * HOUR

export type Tells = (accountId: AccountId, run: RunView) => Promise<boolean>

export type Reach = (accountId: AccountId) => Promise<Reached>

type Send = { accountId: AccountId; key: string; needId: string; runId: RunId; state: RunView['state'] }

type Deps = {
  platform: Platform
  identity: Pick<IdentityHandle, 'account' | 'accountIds' | 'requireAccount'>
  work: Pick<RunsHandle, 'get' | 'rerun'>
  records: Pick<WorkspaceHandle, 'get' | 'issue'>
  voice: Voice
  stops: Stops
  buttons: Pick<Buttons, 'add' | 'link' | 'linked'>
  showChoice(): ShowChoice | null
  needs: Pick<NeedsHandle, 'list' | 'zone'>
  tells(): Tells | null
  reach(): Reach | null
  speak(): Speak | null
}

export type Notices = {
  mayGo: MayGo
  look(): Promise<void>
  act(accountId: AccountId, entryId: string, step: Exclude<Step, 'undo'>): Promise<string>
  pause(tx: Tx, accountId: AccountId, wanted: Pause): Promise<void>
  routes(app: Hono<Env>): void
}

const KINDS: Partial<Record<NeedReason, Kind>> = { waiting: 'needs_you', finished: 'finished', failed: 'failed' }

const stoppedByPerson = (run: RunView): boolean => (run.state === 'stopped' && !run.interrupted && !run.reason) || run.lostWhile === 'stopping'

const isWorking = (run: RunView): boolean => run.state === 'running' || run.state === 'stopping' || (run.state === 'queued' && !run.queuedCause)

const BY_PERSON: ReadonlySet<string | undefined> = new Set(['accepted', 'changes_requested', 'canceled'])

const NEWER = 'There is newer work on this already, so nothing has changed.'

const MOVED_ON = 'This work has moved on since, so nothing has changed.'

const ENDED = new Set(['canceled', 'duplicate'])

const keyOf = (accountId: AccountId, fact: string): string => `notice:${accountId}:${fact}`

const lossesOf = (need: Need): string => `${need.id}:lost:`

const factOf = (need: Need, run: RunView): string => (run.state === 'lost' ? `${lossesOf(need)}${run.lostAt}` : `${need.id}:${run.state}:${run.endedAt ?? ''}`)

const wait = (tx: Tx, accountId: AccountId, entryId: string, needId: string, until: 'morning' | 'evening') =>
  tx.query('insert into bot_notice_waits (entry_id, account_id, need_id, until) select id, $2, $3, $4 from bot_entries where id = $1 on conflict do nothing', [entryId, accountId, needId, until])

const isKnown = async (tx: Tx, accountId: AccountId, fact: string): Promise<boolean> =>
  (await tx.query('select 1 from bot_notice_told where account_id = $1 and fact = $2', [accountId, fact])).rowCount > 0

const toldLost = async (tx: Tx, accountId: AccountId, need: Need, since: Date): Promise<Date | null> =>
  (await tx.query<{ at: Date }>('select at from bot_notice_told where account_id = $1 and at > $3 and starts_with(fact, $2) order by at desc limit 1', [accountId, lossesOf(need), since])).rows[0]?.at ?? null

export function createNotices({ platform, identity, work, records, voice, stops, buttons, showChoice, needs, tells, reach, speak }: Deps): Notices {
  const { db, clock, outbox, log, config } = platform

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

  async function write(tx: Tx, accountId: AccountId, { kind, need }: Told, fact: string, text: string, { channel, heldBack, until }: Verdict, retry: RunId | null = null): Promise<string> {
    const id = await record(tx, accountId, { key: keyOf(accountId, fact), kind: 'notice', subkind: kind, author: 'legan', origin: 'outside', channel, itemId: need.issue, text, reason: need.reason, heldBack, content: { path: need.path, product: need.product, ...(retry && { retry }) }, at: clock.now() })
    await tx.query('insert into bot_notice_told (account_id, fact, entry_id, kind, at) values ($1, $2, $3, $4, $5)', [accountId, fact, id, kind, clock.now()])
    if (until) await wait(tx, accountId, id, need.id, until)
    return id
  }

  async function askZone(tx: Tx, accountId: AccountId, person: Person, workspace: string | null, way: Way | undefined, channel: string): Promise<void> {
    if (isSilent() || person.zone || workspace || person.zone_asked_at) return
    await tx.query('update bot_notice_people set zone_asked_at = $2 where account_id = $1', [accountId, clock.now()])
    await voice.say(tx, accountId, { key: `zone:${accountId}`, channel: way?.chats ? channel : APP, text: ZONE_TEXT, ownOnly: true, unasked: true })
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

  async function tell(accountId: AccountId, runId: RunId): Promise<void> {
    const run = await work.get(accountId, runId)
    if (!run || isWorking(run) || stoppedByPerson(run) || (await tells()?.(accountId, run))) return
    const need = (await needs.list(accountId)).find(one => one.run === runId && KINDS[one.reason])
    const kind = need && KINDS[need.reason]
    if (!need || !kind || (await isDecided(accountId, run)) || new Date(need.since) <= (await startedAt()) || (await sawQuestion(accountId, run, need)) || !(await here(accountId))) return
    const [reachable, zone] = await Promise.all([reached(accountId), needs.zone(accountId)])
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
      await write(tx, accountId, { kind, need }, fact, noticeText(kind, need, run), verdict, kind === 'failed' && !run.work && !run.factory ? runId : null)
      if (verdict.heldBack === null) {
        if (verdict.channel !== APP) {
          await tx.query('update bot_notice_people set sent_on = $2, sent = $3 where account_id = $1', [accountId, local.day, sentToday(person, local.day) + 1])
          await outbox.add(tx, SEND_TOPIC, key, { accountId, key, needId: need.id, runId, state: run.state } satisfies Send)
        }
        await askZone(tx, accountId, person, zone, reachable[verdict.channel], verdict.channel)
      }
      log.info('bot.noticed', { accountId, runId, kind, channel: verdict.channel, heldBack: verdict.heldBack })
    })
  }

  outbox.on<{ accountId: AccountId; runId: RunId }>(CHANGED_TOPIC, async ({ payload: { accountId, runId } }) => {
    if (!(await here(accountId))) return
    await db.query('insert into bot_notice_signals (run_id, account_id, look_at) values ($1, $2, $3) on conflict (run_id) do update set look_at = excluded.look_at', [runId, accountId, after(SETTLE_MS)])
  })

  outbox.on<Send>(SEND_TOPIC, async ({ payload: { accountId, key, needId, runId, state } }) => {
    const { rows } = await db.query<{ id: string; kind: Kind; channel: string; text: string; item_id: string | null; path: string; product: Need['product']; retry: boolean }>(
      "select id, subkind as kind, channel, text, item_id, content ? 'retry' as retry, content->>'path' as path, content->>'product' as product from bot_entries where account_id = $1 and key = $2 and held_back is null and refs = '{}' and channel <> $3",
      [accountId, key, APP],
    )
    const [entry] = rows
    const account = await here(accountId)
    if (!entry || !account) return
    if (isSilent()) return keepInApp(db, accountId, key, clock.now())
    const run = await work.get(accountId, runId)
    if (!run || run.state !== state || isWorking(run) || (await isDecided(accountId, run))) return holdBack(db, accountId, key, 'no_longer_true')
    if (!(await mayGo(accountId, key, entry.channel, [{ kind: entry.kind, needId, entryId: entry.id }], entry.kind))) return
    await speak()?.({ accountId, key, channel: entry.channel, text: `Legan: ${entry.text}${entry.item_id && !run.factory ? replyHint(state) : ''}`, origin: 'outside', replyTo: [], answer: null, itemId: entry.item_id, open: linkTo(entry.product, account.slug, entry.path), buttons: () => buttons.add(accountId, key), ...(entry.retry && { again: async () => `${config.taskOrigin}/api${AGAIN_PATH}?t=${await buttons.link(accountId, entry.id)}` }), notice: { subject: short(entry.text, SUBJECT_CHARS), stop: () => stops.add(accountId, entry.kind, entry.channel) } })
  })

  async function mayGo(accountId: AccountId, key: string, from: string, told: readonly Waiting[], alone?: Kind): Promise<boolean> {
    if (!(await here(accountId))) return false
    const [reachable, zone] = await Promise.all([reached(accountId), needs.zone(accountId)])
    return db.tx(async tx => {
      const now = clock.now()
      const person = await lockPerson(tx, accountId, now)
      const local = localAt(now, zoneFor(person, zone))
      const { channel, until, ...verdict } = verdictOn(alone ?? 'needs_you', alone ? person : { ...person, needs_you: 'at_once' }, reachable, local, now, { counted: true })
      const still = told.filter(one => person[one.kind] !== 'off')
      const heldBack = verdict.heldBack ?? (still.length < told.length ? 'kind_off' : channel === from || channel === APP ? null : 'moved')
      if (!heldBack && channel === from) return true
      if (heldBack) await holdBack(tx, accountId, key, heldBack)
      else await keepInApp(tx, accountId, key, now)
      if (channel !== APP) for (const { entryId, needId } of still) await wait(tx, accountId, entryId, needId, until ?? restWaitsFor(quietOf(person), local.minute))
      return false
    })
  }

  const pressed = (tx: Tx, accountId: AccountId, entryId: string, step: Exclude<Step, 'undo'>) => outbox.add(tx, PRESSED_TOPIC, `${entryId}:${step}`, { accountId, entryId })

  outbox.on<{ accountId: AccountId; entryId: string }>(PRESSED_TOPIC, async ({ payload: { accountId, entryId } }) => {
    if (isSilent()) return
    const { rows } = await db.query<{ key: string; channel: string; refs: string[]; text: string; path: string; product: Need['product'] }>(
      "select e.key, e.channel, e.refs, e.text, e.content->>'path' as path, e.content->>'product' as product from bot_buttons b join bot_entries e on e.id = b.entry_id where b.entry_id = $2 and b.account_id = $1 and e.kind = 'notice' and e.refs <> '{}'",
      [accountId, entryId],
    )
    const [entry] = rows
    const account = entry && await here(accountId)
    if (!account) return
    await showChoice()?.({ accountId, channel: entry.channel, refs: entry.refs, text: entry.text, choice: null, buttons: () => buttons.add(accountId, entry.key), open: linkTo(entry.product, account.slug, entry.path) })
  })

  const lessOf = (accountId: AccountId, entryId: string) => db.tx(async tx => {
    const done = await less(tx, accountId, entryId, clock.now())
    if (!done) return null
    const said = lessText(done.kind, done.now)
    if (done.first) {
      await voice.say(tx, accountId, { key: `less:${entryId}`, channel: APP, text: said, belongsTo: done.shown ? entryId : null, ownOnly: true })
      await pressed(tx, accountId, entryId, 'less')
    }
    return { kind: done.kind, now: done.now, said }
  })

  async function startAgain(accountId: AccountId, entryId: string, runId: RunId, startedFrom: string | null): Promise<string> {
    const run = await work.get(accountId, runId)
    const issue = run?.issueId ? await records.issue(accountId, run.issueId) : null
    if (!run || (run.issueId && (!issue || ENDED.has(String(issue.status))))) return 'This work is closed or deleted, so nothing has changed.'
    try {
      await work.rerun(accountId, runId, { requestId: `tap:${entryId}`, startedFrom, unlessMoved: true })
      return 'All right, I’ll try again.'
    } catch (error) {
      if (!(error instanceof HttpError) || error.status >= 500) throw error
      log.info('bot.not_tried_again', { accountId, runId, code: error.code })
      if (error.code === 'work_moved_on') return MOVED_ON
      return error.code === 'run_superseded' || error.code === 'session_busy' ? NEWER : 'I can’t try this again from here. Open it in Legan.'
    }
  }

  async function again(accountId: AccountId, entryId: string, startedFrom: string | null = null): Promise<string> {
    const { rows } = await db.query<{ retry: RunId | null }>("select content->>'retry' as retry from bot_entries where id = $2 and account_id = $1 and kind = 'notice'", [accountId, entryId])
    const retry = rows[0]?.retry
    if (!retry) return NEWER
    const said = await startAgain(accountId, entryId, retry, startedFrom)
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
    return { title: await again(found.accountId, found.entryId, owner.email), text: 'You can close this page.' }
  }

  async function together(at: 'morning' | 'evening', accountId: AccountId, local: Local, zone: string | null, slug: string | null): Promise<void> {
    const silent = isSilent()
    const [list, reachable, since] = await Promise.all([needs.list(accountId), reached(accountId), startedAt()])
    await db.tx(async tx => {
      const now = clock.now()
      const person = await lockPerson(tx, accountId, now)
      if (at === 'morning' && (person.morning_on ?? '') >= local.day) return
      const told: Array<Told & { entryId: string }> = []
      const newest = now.getTime() - DUE_WITHIN_MS
      const due = at === 'evening' ? [] : list.filter(need => need.reason === 'due' && new Date(need.since) > since && Date.parse(need.since) > newest)
      const verdict = verdictOn('due', person, reachable, local, now, { silent, inMessage: true })
      for (const need of due) {
        if (await isKnown(tx, accountId, need.id)) continue
        const entryId = await write(tx, accountId, { kind: 'due', need }, need.id, dueText(need, now), verdict)
        if (verdict.heldBack === null && !silent) told.push({ kind: 'due', need, entryId })
      }
      const open = verdictOn('needs_you', { ...person, needs_you: 'at_once' }, reachable, local, now, { inMessage: true })
      if (open.heldBack !== 'paused' && !silent) {
        const { rows } = await tx.query<{ entry_id: string; need_id: string; kind: Kind }>(
          `with gone as (delete from bot_notice_waits where account_id = $1 and ($2 = 'morning' or until = 'evening') returning entry_id, need_id)
           select gone.entry_id, gone.need_id, e.subkind as kind from gone join bot_entries e on e.id = gone.entry_id order by e.at, e.seq`,
          [accountId, at],
        )
        for (const { entry_id, need_id, kind } of rows) {
          const need = list.find(one => one.id === need_id)
          if (need && person[kind] !== 'off' && !told.some(one => one.need.id === need.id)) told.push({ kind, need, entryId: entry_id })
        }
      }
      if (at === 'morning') await tx.query('update bot_notice_people set morning_on = $2 where account_id = $1', [accountId, local.day])
      if (!told.length) return
      if (open.channel !== APP) {
        const address = told.every(one => one.need.product === 'factory') ? linkTo('factory', slug, '/factory') : linkTo('office', slug, '')
        const link = address ? `\n\nOpen Legan: ${address}` : ''
        const items = itemsIn(told, now)
        await voice.say(tx, accountId, { key: `notices:${accountId}:${local.day}:${at}`, channel: open.channel, text: messageText(at, told, now) + link, origin: 'outside', unasked: true, told: told.map(({ kind, need, entryId }) => ({ kind, needId: need.id, entryId })), ...(items && { items }), notice: { subject: MESSAGE_SUBJECT[at], kind: null } })
      }
      await askZone(tx, accountId, person, zone, reachable[open.channel], open.channel)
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
    if (isMorning(quiet, local.minute) && (person.morning_on ?? '') < local.day) await together('morning', accountId, local, zone, account.slug)
    else if (waits && local.minute >= EVENING && !inQuiet(quiet, local.minute)) await together('evening', accountId, local, zone, account.slug)
    await db.query('update bot_notice_people set look_at = $2 where account_id = $1 and look_at = $3', [accountId, nextLook(now, quiet, local.minute), claimed])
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
    const [reachable, zone] = await Promise.all([reached(accountId), needs.zone(accountId)])
    return shown(await db.tx(tx => lockPerson(tx, accountId, clock.now())), reachable, zone, clock.now())
  }

  return {
    look,
    mayGo,
    act: async (accountId, entryId, step) => (step === 'again' ? again(accountId, entryId) : ((await lessOf(accountId, entryId))?.said ?? NEWER)),
    async pause(tx, accountId, wanted) {
      await pause(tx, accountId, wanted, clock.now(), zoneFor(await lockPerson(tx, accountId, clock.now()), await needs.zone(accountId)))
    },
    routes(app) {
      pressPage(app, AGAIN_PATH, () => ({ ask: 'Try this work again?', effect: 'Legan starts it once more on your computer.', press: 'Try again' }), againByMail)

      app.get('/bot/notices', async ctx => ctx.json(await view(await identity.requireAccount(ctx))))

      app.patch('/bot/notices', async ctx => {
        const accountId = await identity.requireAccount(ctx)
        const wanted = changeBody.parse(await ctx.req.json())
        const [reachable, zone] = await Promise.all([reached(accountId), needs.zone(accountId)])
        await db.tx(tx => change(tx, accountId, wanted, reachable, zone, clock.now()))
        return ctx.json(await view(accountId))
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
