import { HttpError, type AccountId, type FileId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import { firstAble, isAgent } from '../../platform/agents/agentList.ts'
import type { BotHandle } from '../bot/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { modelName, type MachineChange, type MachineRef, type MachinesHandle } from '../machines/index.ts'
import type { RunsHandle, RunView, StartInput } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels } from './channel.ts'
import { keepForwardsAlone, lookAtQuiet, standsAlone } from './late.ts'
import { replyKey } from './keys.ts'
import { inputPaths } from './text.ts'

export const NEXT_TOPIC = 'channels.next'
const SETTINGS_COLLECTION = 'settings'
const SETTINGS_ID = 'computer'
const SETTLED = new Set(['done', 'failed', 'stopped', 'waiting_input'])
const ENDED_RUN = new Set(['done', 'failed', 'stopped'])
const WORKING = new Set(['queued', 'running', 'stopping', 'waiting_input'])
const SENT_TOGETHER_S = 2
const ENDED = new Set(['canceled', 'duplicate'])
const KEY = 'channels:'
const ORIGIN = 'server:channels'
const ONLY_STARTER = 'Legan didn’t use your answer, because only the person who started this work can answer.'
const FILE_GONE = 'One of the files is gone. Send your message again with the file.'
const OF_THE_AGENT: ReadonlyMap<string, string> = new Map([
  ['agent_not_open', 'The agent chosen for this work isn’t open to you now. Open the issue in Legan and go on there with another agent.'],
  ['agent_not_chosen', 'The agent of this work starts only for people who have chosen it themselves, and you haven’t yet. Open the issue in Legan and go on there with this agent or another one.'],
])
const REASONS: ReadonlyMap<string, string> = new Map([
  ...OF_THE_AGENT,
  ['starter_answers', ONLY_STARTER],
  ['agent_unknown', 'This version of Legan doesn’t know the agent chosen for this work. Choose another one in Legan, then send your message again.'],
  ['template_gone', 'The document template you chose was deleted. Choose another one.'],
  ['tool_unknown', 'This tool is no longer in Legan. Choose another one.'],
  ['document_over_limit', 'This document is too large for Legan to work on. Split it into two documents.'],
  ['file_not_found', FILE_GONE],
])

const START_ATTEMPTS = 5
const NOT_OPENED = 'Legan could not open the document just now. Send your message again.'

const reasonFor = (error: unknown, attempt: number): string | undefined => {
  if (!(error instanceof HttpError)) return undefined
  if (error.code === 'document_open_timeout' && attempt >= START_ATTEMPTS) return 'It took too long to open the document. Send your message again. If it happens again, split the document in two.'
  return error.code === 'document_not_ready' && attempt >= START_ATTEMPTS ? NOT_OPENED : REASONS.get(error.code)
}

const STOPPED = 'stopped'

export const ENDED_BY = (command: string): string => `coalesce(outcome, '{}') || jsonb_strip_nulls(jsonb_build_object('stopped', ${command}::text, 'waitedFor', waits_for))`

export const ITEM = '{item}'

const whyStopped = (messages: number): string => {
  const [saved, again] = messages === 1 ? ['Your message is', 'your message'] : [`Your last ${messages} messages are`, 'them']
  return `${saved} saved on ${ITEM}. You stopped this work, so Legan didn’t start it again. To go on, send ${again} again.`
}

const whyNot = (reason: string, messages: number): string => {
  if (reason === ONLY_STARTER) return reason
  if (reason === STOPPED) return whyStopped(messages)
  if ([...OF_THE_AGENT.values()].includes(reason)) return `${reason} ${messages === 1 ? 'Your message is' : 'Your messages are'} kept in the issue. For new issues, you can also choose another default agent.`
  return messages === 1 ? `${reason} Your message is kept in the issue.` : `Files in ${messages} of your messages are gone. Send those messages again with their files. They are kept in the issue.`
}

const FILES_ONLY = 'See the attached files.'

export const isWorking = (state: string | null | undefined): boolean => WORKING.has(String(state))

export const isEnded = (status: string | null | undefined): boolean => ENDED.has(String(status))

export const isStep = (requestId: string | null): boolean => requestId?.startsWith(KEY) ?? false

export const startedBy = (requestId: string): string | null => (isStep(requestId) ? requestId.slice(KEY.length) : null)

export type Attached = { fileId: string; name: string; path: string }

export type Started = { again?: string; run: RunView | null; busy: boolean; blockedBy: string | null; isPrivate?: boolean; alone?: boolean }

export const NOT_STARTED: Started = { run: null, busy: false, blockedBy: null }

export type NextStep = { accountId: AccountId; workItemId: string; startedBy?: AccountId; converts?: boolean }

type Waiting = { id: string; channel: string; wordless: boolean; step: string | null }

type Member = { id: string; channel: string; wordless: boolean; comment: boolean; text: string; outside: boolean; files: Attached[] }

type Step = { key: string; members: Member[]; last: string; resumed: boolean }

type Begun = Started & { privateNotice?: string | null; refused?: string; causes?: string[] }

type Refused = { accountId: AccountId; workItemId: string; inboundId: string }

type Deps = { platform: Platform; conversation: Pick<BotHandle, 'documentsForWork' | 'repliedRun'>; records: WorkspaceHandle; stored: Pick<FilesHandle, 'meta' | 'openIn'>; work: RunsHandle; kinds: Channels; computers: Pick<MachinesHandle, 'get' | 'onChange'>; onSettledLate: (accountId: AccountId, run: RunView) => Promise<void>; onRefused: (tx: Tx, refused: Refused) => Promise<void> }

export type Steps = ReturnType<typeof createSteps>

async function lockStep(tx: Tx, ids: string[]) {
  const { rows } = await tx.query<{ id: string; album: string | null; stopped: boolean }>(
    `select id, album, outcome->>'stopped' is not null as stopped from channels_inbound
     where id = any($1) or (account_id, album) in (select account_id, album from channels_inbound where id = any($1) and kind = 'step')
     order by seq for update`, [ids])
  return rows
}

async function drop(tx: Tx, inboundIds: string[]): Promise<void> {
  await tx.query('update channels_inbound set waits_for = null, step = null where id = any($1)', [inboundIds])
}

async function sentWith(tx: Tx, inboundId: string): Promise<ReadonlySet<string>> {
  const { rows } = await tx.query<{ id: string }>(
    `select o.id from channels_inbound m join channels_inbound o on o.account_id = m.account_id and o.channel = m.channel and o.waits_for is not null
       and o.payload->>'chatId' = m.payload->>'chatId' and abs((o.payload->>'sentAt')::bigint - (m.payload->>'sentAt')::bigint) <= $2
     where m.id = $1 or m.joined_to = $1`,
    [inboundId, SENT_TOGETHER_S],
  )
  return new Set(rows.map(row => row.id))
}

export function createSteps({ platform, conversation, records, stored, work, kinds, computers, onSettledLate, onRefused }: Deps) {
  const { db, clock, log, outbox } = platform

  computers.onChange(async (tx: Tx, { accountId, machineId }: MachineRef, change: MachineChange) => {
    if (change !== 'revoked') return
    const { rows } = await tx.query<{ waits_for: string }>('select distinct waits_for from channels_inbound where account_id = $1 and waits_for is not null and not wordless', [accountId])
    for (const { waits_for: workItemId } of rows) await outbox.add(tx, NEXT_TOPIC, `${machineId}:${workItemId}`, { accountId, workItemId } satisfies NextStep)
  })

  async function wait(inboundId: string, workItemId: string, wordless: boolean, q: Queryable = db): Promise<void> {
    await q.query("update channels_inbound set waits_for = $2, wordless = $3, outcome = outcome - 'why' where id = $1 and run_id is null and outcome->>'stopped' is null", [inboundId, workItemId, wordless])
  }

  async function waiting(accountId: AccountId, workItemId: string): Promise<{ messages: number; starting: number }> {
    const { rows } = await db.query<{ messages: number; starting: number }>(
      `select count(*)::int as messages, count(*) filter (where not (${standsAlone('f')}))::int as starting from channels_inbound f where f.account_id = $1 and f.waits_for = $2 and not f.wordless and f.status <> 'failed'`,
      [accountId, workItemId],
    )
    return rows[0] ?? { messages: 0, starting: 0 }
  }

  async function isAskedAbout(accountId: AccountId, workItemId: string, inboundId: string, q: Queryable = db): Promise<boolean> {
    const { rows } = await q.query<Waiting>("select id, channel, wordless, step from channels_inbound where account_id = $1 and waits_for = $2 and status <> 'failed' order by seq", [accountId, workItemId])
    const at = rows.findIndex(row => row.id === inboundId)
    if (at < 0 || rows[at]?.step) return true
    const answers = rows.flatMap((row, i) => (row.wordless ? [] : [{ taken: row.step !== null, later: i > at }]))
    return answers.length ? answers.some(answer => answer.later && !answer.taken) : rows.length > 1
  }

  async function memberOf(tx: Tx, accountId: AccountId, row: Waiting): Promise<Member | null> {
    const entry = (await records.get<string>(accountId, 'activity', `act-${row.id}`, { tx }))?.data
    if (!entry) return null
    const comment = entry['kind'] === 'comment'
    const sentFromTheApp = comment && !row.wordless && !entry['unsent'] && !entry['run']
    if (sentFromTheApp) return null
    return { id: row.id, channel: row.channel, wordless: row.wordless, comment, text: comment ? String(entry['text'] ?? '').trim() : '', outside: records.isOutside(entry), files: Array.isArray(entry['attach']) ? (entry['attach'] as Attached[]) : [] }
  }

  async function take(accountId: AccountId, workItemId: string): Promise<Step | null> {
    return db.tx(async tx => {
      const { rows } = await tx.query<Waiting>("select id, channel, wordless, step from channels_inbound where account_id = $1 and waits_for = $2 and status <> 'failed' order by seq for update", [accountId, workItemId])
      const found: { row: Waiting; member: Member }[] = []
      for (const row of rows) {
        const member = await memberOf(tx, accountId, row)
        if (member) found.push({ row, member })
        else await drop(tx, [row.id])
      }
      const alone = await keepForwardsAlone(tx, accountId, workItemId)
      if (alone.size || found.length < rows.length) await lookAtQuiet(platform, tx, accountId)
      const waits = found.map(({ row, member }) => (alone.has(row.id) ? { step: null, member: { ...member, wordless: true } } : { step: row.step, member }))
      const open = waits.find(one => one.step)?.step ?? null
      const members = waits.flatMap(({ step, member }) => (open && step !== open ? [] : [member]))
      const lastWorded = members.findLastIndex(member => !member.wordless)
      const last = members[lastWorded]?.id
      if (!last) return null
      if (!open) {
        const beside = await sentWith(tx, last)
        members.splice(lastWorded + 1, Infinity, ...members.slice(lastWorded + 1).filter(member => beside.has(member.id)))
      }
      const key = open ?? `${KEY}${last}`
      await tx.query('update channels_inbound set step = $2 where id = any($1)', [members.map(m => m.id), key])
      return { key, members, last, resumed: open !== null }
    })
  }

  async function whenHeld(accountId: AccountId): Promise<StartInput['whenHeld']> {
    const settings = (await records.get(accountId, SETTINGS_COLLECTION, SETTINGS_ID))?.data
    const models = settings?.['models'] as Record<string, unknown> | undefined
    const usual = settings?.['agent']
    const agent = isAgent(usual) && work.outsideFor(accountId).holds(usual) ? usual : firstAble('outsideText')
    return { agent, model: modelName.nullable().catch(null).parse(models?.[agent] ?? null) }
  }

  async function mayComeBack(accountId: AccountId, runId: string | null): Promise<boolean> {
    const run = runId ? await work.get(accountId, runId as RunView['id']) : null
    return run?.state === 'lost' && run.machineId !== null && (await computers.get(accountId, run.machineId)) !== null
  }

  async function addressOf(inboundId: string): Promise<string | null> {
    const { rows } = await db.query<{ channel: string; sender: string | null }>('select channel, sender from channels_inbound where id = $1', [inboundId])
    return rows[0] && kinds.of(rows[0].channel).descriptor.fromAddress ? rows[0].sender : null
  }

  async function answered(accountId: AccountId, runId: string, members: readonly (Member & { at: number })[]): Promise<[number, number] | null> {
    const found: Array<[number, number]> = []
    for (const { id, text, at, channel } of members) {
      const length = channel ? await kinds.of(channel).adapter.answers?.({ accountId, inboundId: id, keys: [replyKey(runId), replyKey(runId, channel)], text }) : 0
      if (length) found.push([at, at + length])
    }
    return found.length === 1 ? (found[0] ?? null) : null
  }

  async function isPrivate(accountId: AccountId, workItemId: string): Promise<boolean> {
    return (await records.closedIssues(accountId, [workItemId])).has(workItemId)
  }

  const latestFor = (accountId: AccountId, issue: string, person: AccountId) => work.latestForIssue(accountId, issue, { startedBy: person })

  async function cameBeforeStop(accountId: AccountId, workItemId: string, inboundId: string, person: AccountId): Promise<boolean> {
    const latest = await latestFor(accountId, workItemId, person)
    const run = latest?.state === 'stopped' && latest.runId ? await work.get(accountId, latest.runId as RunView['id']) : null
    if (!run?.stopRequested || run.question === null) return false
    return (await db.query('select 1 from channels_inbound where id = $1 and received_at <= $2', [inboundId, run.endedAt])).rowCount > 0
  }

  async function withoutFile(accountId: AccountId, person: AccountId, members: Member[], checkMissing = false): Promise<string[]> {
    const chosen = members.filter(member => member.files.length && kinds.of(member.channel).adapter.filesChosenInLegan)
    const ids = chosen.flatMap(member => member.files.map(file => file.fileId as FileId))
    const open = ids.length ? await db.tx(tx => stored.openIn(tx, { workspace: accountId, person }, ids)) : new Set<FileId>()
    const gone = chosen.filter(member => member.files.some(file => !open.has(file.fileId as FileId))).map(member => member.id)
    if (!checkMissing) return gone
    for (const { id, files } of members) {
      if (gone.includes(id)) continue
      const found = await Promise.all(files.map(file => stored.meta(accountId, file.fileId as FileId)))
      if (found.includes(null)) gone.push(id)
    }
    return gone
  }

  async function giveBack(members: Member[], key: string, privateFor?: string): Promise<string | null> {
    return db.tx(async tx => {
      const group = await lockStep(tx, members.map(m => m.id))
      const { rows } = await tx.query<{ id: string; album: string | null }>('update channels_inbound set step = null, wordless = wordless or $3 where id = any($1) and step = $2 and run_id is null returning id, album', [group.map(row => row.id), key, !!privateFor])
      if (!privateFor) return null
      const album = group.find(row => row.id === privateFor)?.album
      return rows.find(row => row.id === privateFor || (album && row.album === album))?.id ?? null
    })
  }

  async function begin(accountId: AccountId, workItemId: string, { key, members, last, resumed }: Step, attempt: number, person: AccountId, mayChange = true): Promise<Begun> {
    const latest = await latestFor(accountId, workItemId, person)
    const files = members.flatMap(m => m.files)
    const paths = inputPaths(files.map(f => f.name))
    let words = ''
    const quoted: Array<[number, number]> = []
    const mails: Array<Member & { at: number }> = []
    for (const m of members.filter(member => member.text)) {
      if (words) words += '\n\n'
      if (m.outside) {
        quoted.push([words.length, words.length + m.text.length])
        mails.push({ ...m, at: words.length })
      }
      words += m.text
    }
    const text = words || (members.some(m => m.comment) ? FILES_ONLY : '')
    const ids = members.map(m => m.id)
    const inputs = files.map((f, i) => ({ fileId: f.fileId as RunView['inputs'][number]['fileId'], path: paths[i] ?? f.path }))
    const startedFrom = await addressOf(last)
    let run: RunView | null = null
    const held = await whenHeld(accountId)
    const { sources, chosen, tooLong, missing } = await conversation.documentsForWork(accountId, ids, !!quoted.length)
    let again: string | null = null
    if (latest?.runId && (latest.state === 'failed' || latest.state === 'stopped') && ids.length === 1 && !chosen && words && !quoted.length) {
      const inbound = (await db.query<{ channel: string; received_at: Date }>("select channel, received_at from channels_inbound where account_id = $1 and id = $2 and kind = 'reply' and continues_item_id = $3", [accountId, last, workItemId])).rows[0]
      const mail = inbound && kinds.of(inbound.channel).adapter.answers && await work.get(accountId, latest.runId as RunView['id'])
      const ended = mail && mail.chosen.length && new Date(mail.endedAt ?? mail.createdAt) <= inbound.received_at ? mail.id : null
      if ((await conversation.repliedRun(accountId, last, ended)) === latest.runId) again = latest.runId
    }
    try {
      if (latest?.runId && latest.state === 'waiting_input') {
        try {
          const isBuild = !!(await work.get(accountId, latest.runId as RunView['id']))?.work
          const answer = await answered(accountId, latest.runId, mails)
          const causes = await withoutFile(accountId, person, members)
          if (causes.length) return { ...NOT_STARTED, refused: FILE_GONE, causes }
          run = await work.answer(accountId, latest.runId as RunView['id'], { startedBy: person, text: text || FILES_ONLY, quoted, answer, requestId: key, whenHeld: held, startedFrom, inputs, sources: isBuild ? [] : sources, tooLong, ...(chosen && { chosen }) })
        } catch (error) {
          if (!(error instanceof HttpError) || error.status !== 409) throw error
        }
      }
      if (!run) {
        if (await cameBeforeStop(accountId, workItemId, last, person)) return { ...NOT_STARTED, refused: STOPPED, causes: ids }
        const isTheirs = !!latest?.runId && !(await work.startedBy(accountId, latest.runId as RunView['id'], person))
        if (isTheirs && !SETTLED.has(String(latest.state))) {
          await giveBack(members, key)
          return { run: null, busy: true, blockedBy: latest.runId }
        }
        const title = (await records.issue(accountId, workItemId))?.title ?? workItemId
        const causes = await withoutFile(accountId, person, members)
        if (causes.length) return { ...NOT_STARTED, refused: FILE_GONE, causes }
        run = await work.start(accountId, {
          startedBy: person, sessionId: (!(isTheirs && ENDED_RUN.has(String(latest.state))) && latest?.sessionId) || `ch-${last}`,
          requestId: key,
          issueId: workItemId,
          title,
          message: text,
          quoted,
          whenHeld: held,
          kind: 'message',
          sources,
          tooLong,
          ...(chosen && { chosen }),
          ...(!mayChange && { chosen: [] }),
          startedFrom,
          inputs,
        }, again && mayChange ? { replyToRun: again } : {})
      }
    } catch (error) {
      if (again && mayChange && error instanceof HttpError && error.code === 'work_moved_on') return begin(accountId, workItemId, { key, members, last, resumed }, attempt, person, false)
      const refused = reasonFor(error, attempt)
      if ((error instanceof HttpError && error.code === 'issue_private') || (refused && (await isPrivate(accountId, workItemId)))) {
        const privateNotice = await giveBack(members, key, last)
        return { ...NOT_STARTED, isPrivate: true, privateNotice }
      }
      if (refused) {
        if (refused === ONLY_STARTER) return { ...NOT_STARTED, refused, causes: ids }
        if (error instanceof HttpError && OF_THE_AGENT.has(error.code)) return { ...NOT_STARTED, refused, causes: ids }
        if (!(error instanceof HttpError) || error.code !== 'file_not_found') return { ...NOT_STARTED, refused }
        const causes = await withoutFile(accountId, person, members, true)
        if (causes.length) return { ...NOT_STARTED, refused, causes }
      }
      if (!(error instanceof HttpError) || error.code !== 'session_busy') throw error
      await giveBack(members, key)
      return { run: null, busy: true, blockedBy: latest?.runId ?? null }
    }
    const { id: runId, sessionId } = run
    const link = (id: string, tx?: Tx) => records.linkActivity(accountId, ORIGIN, { mutationId: `channels:${id}:activity-run:${runId}`, id: `act-${id}`, session: sessionId, run: runId }, { tx })
    for (const { id } of members.filter(m => m.comment)) await link(id)
    const isStopped = await db.tx(async tx => {
      const rows = await lockStep(tx, ids)
      if (rows.some(row => row.stopped)) return true
      await missing?.(tx, run.sources.filter(id => run.chosen.includes(id)))
      await tx.query(
        'insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) values ($1, $2, $3, $4, $5) on conflict do nothing',
        [runId, accountId, workItemId, last, clock.now()],
      )
      const linked = await tx.query<{ id: string }>('update channels_inbound set run_id = $2, waits_for = null, step = null where id = any($1) or (id = any($3) and step = $4) returning id', [ids, runId, rows.map(row => row.id), key])
      for (const { id } of linked.rows) if (!ids.includes(id)) await link(id, tx)
      const { rowCount: unasked } = await tx.query("select 1 from channels_inbound where account_id = $1 and waits_for = $2 and wordless and outcome->>'quiet' = 'true' limit 1", [accountId, workItemId])
      if (unasked) await lookAtQuiet(platform, tx, accountId)
      return false
    })
    if (isStopped) {
      await work.stop(accountId, runId)
      return { ...NOT_STARTED, refused: STOPPED, causes: ids }
    }
    if (SETTLED.has(run.state)) await onSettledLate(accountId, run)
    return { run, busy: false, blockedBy: null, ...(again && { again }) }
  }

  async function letDown(accountId: AccountId, workItemId: string, { key, members }: Step, reason: string, causes: string[]): Promise<void> {
    const ids = members.map(m => m.id)
    await db.tx(async tx => {
      const group = await lockStep(tx, ids)
      const { rows } = await tx.query<{ id: string; album: string | null; channel: string; deleted: boolean; finished: boolean }>("select id, album, channel, text_deleted_at is not null as deleted, coalesce(outcome ? 'workItemId', false) as finished from channels_inbound where id = any($1) and step = $2 and run_id is null order by seq", [group.map(row => row.id), key])
      await tx.query('update channels_inbound set step = null where id = any($1)', [rows.map(row => row.id)])
      const refused = rows.filter(row => causes.includes(row.id) || (row.album && group.some(other => other.album === row.album && causes.includes(other.id))))
      await drop(tx, refused.map(row => row.id))
      for (const channel of new Set(refused.map(row => row.channel))) {
        const together = refused.flatMap(row => (row.channel === channel && !row.deleted ? [row.id] : []))
        const inboundId = together.at(-1)
        if (!inboundId) continue
        await tx.query("update channels_inbound set outcome = coalesce(outcome, '{}') || jsonb_build_object('why', case when id = $2 then $3 else '' end) where id = any($1)", [together, inboundId, whyNot(reason, together.length)])
        if (refused.some(row => row.id === inboundId && row.finished)) await onRefused(tx, { accountId, workItemId, inboundId })
      }
      await lookAtQuiet(platform, tx, accountId)
    })
    log.info('channels.step_refused', { workItemId, refused: causes.length, messages: ids.length, accountId })
  }

  async function leftOut(inboundId: string): Promise<Started> {
    const { rowCount } = await db.query('select 1 from channels_inbound where id = $1 and wordless', [inboundId])
    return rowCount ? { ...NOT_STARTED, alone: true } : NOT_STARTED
  }

  async function startWith(accountId: AccountId, workItemId: string, inboundId: string, person: AccountId, attempt = 1): Promise<Started> {
    const { rows } = await db.query<{ run_id: string | null; waits: boolean }>('select run_id, waits_for is not null as waits from channels_inbound where id = $1', [inboundId])
    const known = rows[0]?.run_id
    if (known) {
      const run = await work.get(accountId, known as RunView['id'])
      if (run && SETTLED.has(run.state)) await onSettledLate(accountId, run)
      return { run, busy: false, blockedBy: null }
    }
    if (!rows[0]?.waits) return NOT_STARTED
    const step = await take(accountId, workItemId)
    if (!step) return leftOut(inboundId)
    const started = await begin(accountId, workItemId, step, attempt, person)
    const own = step.members.some(m => m.id === inboundId)
    if (started.refused) {
      const causes = started.causes ?? (own ? [inboundId] : step.resumed ? [step.last] : [])
      await letDown(accountId, workItemId, step, started.refused, causes)
      return causes.length ? startWith(accountId, workItemId, inboundId, person, attempt) : leftOut(inboundId)
    }
    return own ? started : { run: null, busy: true, blockedBy: started.run?.id ?? started.blockedBy }
  }

  async function isOwnStep(accountId: AccountId, workItemId: string, runId: string | null): Promise<boolean> {
    const run = runId ? await work.get(accountId, runId as RunView['id']) : null
    if (!isStep(run?.requestId ?? null)) return false
    return (await db.query('select 1 from channels_inbound where account_id = $1 and waits_for = $2 and step = $3 limit 1', [accountId, workItemId, run!.requestId])).rowCount > 0
  }

  async function startNext({ accountId, workItemId, startedBy: person = accountId }: NextStep, attempt = 1): Promise<string | null> {
    const issue = await records.issue(accountId, workItemId)
    if (!issue) return null
    if (isEnded(issue.status)) {
      const { rowCount } = await db.query('update channels_inbound set waits_for = null, step = null where account_id = $1 and waits_for = $2', [accountId, workItemId])
      log.info('channels.waiting_let_go', { workItemId, messages: rowCount, accountId })
      return null
    }
    const latest = await latestFor(accountId, workItemId, person)
    const isBusy = isWorking(latest?.state) || (latest?.state === 'lost' && (await mayComeBack(accountId, latest.runId)))
    if (latest && isBusy && !(await isOwnStep(accountId, workItemId, latest.runId))) return null
    const step = await take(accountId, workItemId)
    if (!step) return null
    if (isBusy && !step.resumed) {
      await giveBack(step.members, step.key)
      return null
    }
    const { run, privateNotice, refused, causes = [step.last] } = await begin(accountId, workItemId, step, attempt, person)
    if (refused) {
      await letDown(accountId, workItemId, step, refused, causes)
      return startNext({ accountId, workItemId, startedBy: person }, attempt)
    }
    log.info('channels.next_started', { workItemId, messages: step.members.length, runId: run?.id ?? null, accountId })
    return privateNotice ?? null
  }

  async function letGo(accountId: AccountId, { items, channels, before, command }: { items: string[]; channels: string[]; before: string; command: string }): Promise<void> {
    await db.query(
      `update channels_inbound set waits_for = null, step = null, outcome = ${ENDED_BY('$5')}
       where account_id = $1 and waits_for is not null and not wordless and (waits_for = any($2) or channel = any($3)) and seq < $4`,
      [accountId, items, channels, before, command],
    )
  }

  return { isPrivate, wait, waiting, isAskedAbout, startWith, startNext, letGo }
}
