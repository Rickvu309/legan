import { HttpError, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { MachineChange, MachineRef, MachinesHandle } from '../machines/index.ts'
import type { RunsHandle, RunView, StartInput } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels } from './channel.ts'
import { keepForwardsAlone, lookAtQuiet, standsAlone } from './late.ts'
import { inputPaths } from './text.ts'

export const NEXT_TOPIC = 'channels.next'
const SETTINGS_COLLECTION = 'settings'
const SETTINGS_ID = 'computer'
const SETTLED = new Set(['done', 'failed', 'stopped', 'waiting_input'])
const WORKING = new Set(['queued', 'running', 'stopping', 'waiting_input'])
const SENT_TOGETHER_S = 2
const ENDED = new Set(['canceled', 'duplicate'])
const KEY = 'channels:'
const ORIGIN = 'server:channels'
const FILES_ONLY = 'See the attached files.'

export const isWorking = (state: string | null | undefined): boolean => WORKING.has(String(state))

export const isEnded = (status: string | null | undefined): boolean => ENDED.has(String(status))

export const isStep = (requestId: string | null): boolean => requestId?.startsWith(KEY) ?? false

export type Attached = { fileId: string; name: string; path: string }

export type Started = { run: RunView | null; busy: boolean; blockedBy: string | null; isPrivate?: boolean; alone?: boolean }

export const NOT_STARTED: Started = { run: null, busy: false, blockedBy: null }

export type NextStep = { accountId: AccountId; workItemId: string }

type Waiting = { id: string; wordless: boolean; step: string | null }

type Member = { id: string; wordless: boolean; comment: boolean; text: string; outside: boolean; files: Attached[] }

type Step = { key: string; members: Member[]; last: string }

type Deps = { platform: Platform; records: WorkspaceHandle; work: RunsHandle; kinds: Channels; computers: Pick<MachinesHandle, 'get' | 'onChange'>; onSettledLate: (accountId: AccountId, runId: string) => Promise<void> }

export type Steps = ReturnType<typeof createSteps>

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

export function createSteps({ platform, records, work, kinds, computers, onSettledLate }: Deps) {
  const { db, clock, log, outbox } = platform

  computers.onChange(async (tx: Tx, { accountId, machineId }: MachineRef, change: MachineChange) => {
    if (change !== 'revoked') return
    const { rows } = await tx.query<{ waits_for: string }>('select distinct waits_for from channels_inbound where account_id = $1 and waits_for is not null and not wordless', [accountId])
    for (const { waits_for: workItemId } of rows) await outbox.add(tx, NEXT_TOPIC, `${machineId}:${workItemId}`, { accountId, workItemId } satisfies NextStep)
  })

  async function wait(inboundId: string, workItemId: string, wordless: boolean): Promise<void> {
    await db.query('update channels_inbound set waits_for = $2, wordless = $3 where id = $1 and run_id is null', [inboundId, workItemId, wordless])
  }

  async function waiting(accountId: AccountId, workItemId: string): Promise<{ messages: number; starting: number }> {
    const { rows } = await db.query<{ messages: number; starting: number }>(
      `select count(*)::int as messages, count(*) filter (where not (${standsAlone('f')}))::int as starting from channels_inbound f where f.account_id = $1 and f.waits_for = $2 and not f.wordless and f.status <> 'failed'`,
      [accountId, workItemId],
    )
    return rows[0] ?? { messages: 0, starting: 0 }
  }

  async function isAskedAbout(accountId: AccountId, workItemId: string, inboundId: string): Promise<boolean> {
    const { rows } = await db.query<Waiting>("select id, wordless, step from channels_inbound where account_id = $1 and waits_for = $2 and status <> 'failed' order by seq for share", [accountId, workItemId])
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
    return { id: row.id, wordless: row.wordless, comment, text: comment ? String(entry['text'] ?? '').trim() : '', outside: records.isOutside(entry), files: Array.isArray(entry['attach']) ? (entry['attach'] as Attached[]) : [] }
  }

  async function take(accountId: AccountId, workItemId: string): Promise<Step | null> {
    return db.tx(async tx => {
      const { rows } = await tx.query<Waiting>("select id, wordless, step from channels_inbound where account_id = $1 and waits_for = $2 and status <> 'failed' order by seq for update", [accountId, workItemId])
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
      return { key, members, last }
    })
  }

  async function whenHeld(accountId: AccountId): Promise<StartInput['whenHeld']> {
    const models = (await records.get(accountId, SETTINGS_COLLECTION, SETTINGS_ID))?.data?.['models'] as Record<string, unknown> | undefined
    const model = models?.['claude']
    return { agent: 'claude', model: typeof model === 'string' && /^[a-z0-9][a-z0-9._:-]{0,63}$/i.test(model) ? model : null }
  }

  async function mayComeBack(accountId: AccountId, runId: string | null): Promise<boolean> {
    const run = runId ? await work.get(accountId, runId as RunView['id']) : null
    return run?.state === 'lost' && run.machineId !== null && (await computers.get(accountId, run.machineId)) !== null
  }

  async function addressOf(inboundId: string): Promise<string | null> {
    const { rows } = await db.query<{ channel: string; sender: string | null }>('select channel, sender from channels_inbound where id = $1', [inboundId])
    return rows[0] && kinds.of(rows[0].channel).descriptor.fromAddress ? rows[0].sender : null
  }

  async function begin(accountId: AccountId, workItemId: string, { key, members, last }: Step): Promise<Started> {
    const latest = await work.latestForIssue(accountId, workItemId)
    const files = members.flatMap(m => m.files)
    const paths = inputPaths(files.map(f => f.name))
    let words = ''
    const quoted: Array<[number, number]> = []
    for (const m of members.filter(member => member.text)) {
      if (words) words += '\n\n'
      if (m.outside) quoted.push([words.length, words.length + m.text.length])
      words += m.text
    }
    const text = words || (members.some(m => m.comment) ? FILES_ONLY : '')
    const startedFrom = await addressOf(last)
    let run: RunView | null = null
    const held = await whenHeld(accountId)
    try {
      if (latest?.runId && latest.state === 'waiting_input') {
        try {
          run = await work.answer(accountId, latest.runId as RunView['id'], { text: text || FILES_ONLY, quoted, requestId: key, whenHeld: held, startedFrom })
        } catch (error) {
          if (!(error instanceof HttpError) || error.status !== 409) throw error
        }
      }
      run ??= await work.start(accountId, {
        sessionId: latest?.sessionId ?? `ch-${last}`,
        requestId: key,
        issueId: workItemId,
        title: (await records.issue(accountId, workItemId))?.title ?? workItemId,
        message: text,
        quoted,
        whenHeld: held,
        kind: 'message',
        startedFrom,
        inputs: files.map((f, i) => ({ fileId: f.fileId as RunView['inputs'][number]['fileId'], path: paths[i] ?? f.path })),
      })
    } catch (error) {
      if (error instanceof HttpError && error.code === 'issue_private') {
        await db.query('update channels_inbound set step = null, wordless = true where id = any($1) and step = $2 and run_id is null', [members.map(m => m.id), key])
        return { ...NOT_STARTED, isPrivate: true }
      }
      if (!(error instanceof HttpError) || error.code !== 'session_busy') throw error
      await db.query('update channels_inbound set step = null where id = any($1) and step = $2 and run_id is null', [members.map(m => m.id), key])
      return { run: null, busy: true, blockedBy: latest?.runId ?? null }
    }
    for (const { id } of members.filter(m => m.comment)) {
      await records.linkActivity(accountId, ORIGIN, { mutationId: `channels:${id}:activity-run:${run.id}`, id: `act-${id}`, session: run.sessionId, run: run.id })
    }
    const { id: runId } = run
    await db.tx(async tx => {
      await tx.query(
        'insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) values ($1, $2, $3, $4, $5) on conflict do nothing',
        [runId, accountId, workItemId, last, clock.now()],
      )
      await tx.query('update channels_inbound set run_id = $2, waits_for = null, step = null where id = any($1)', [members.map(m => m.id), runId])
    })
    if (SETTLED.has(run.state)) await onSettledLate(accountId, run.id)
    return { run, busy: false, blockedBy: null }
  }

  async function startWith(accountId: AccountId, workItemId: string, inboundId: string): Promise<Started> {
    const { rows } = await db.query<{ run_id: string | null }>('select run_id from channels_inbound where id = $1', [inboundId])
    const known = rows[0]?.run_id
    if (known) {
      const run = await work.get(accountId, known as RunView['id'])
      if (run && SETTLED.has(run.state)) await onSettledLate(accountId, run.id)
      return { run, busy: false, blockedBy: null }
    }
    const step = await take(accountId, workItemId)
    if (!step) {
      const { rowCount } = await db.query('select 1 from channels_inbound where id = $1 and wordless', [inboundId])
      return rowCount ? { ...NOT_STARTED, alone: true } : NOT_STARTED
    }
    const started = await begin(accountId, workItemId, step)
    return step.members.some(m => m.id === inboundId) ? started : { run: null, busy: true, blockedBy: started.run?.id ?? started.blockedBy }
  }

  async function startNext({ accountId, workItemId }: NextStep): Promise<string | null> {
    const issue = await records.issue(accountId, workItemId)
    if (!issue) return null
    if (isEnded(issue.status)) {
      const { rowCount } = await db.query('update channels_inbound set waits_for = null, step = null where account_id = $1 and waits_for = $2', [accountId, workItemId])
      log.info('channels.waiting_let_go', { workItemId, messages: rowCount, accountId })
      return null
    }
    const latest = await work.latestForIssue(accountId, workItemId)
    if (isWorking(latest?.state) || (latest?.state === 'lost' && (await mayComeBack(accountId, latest.runId)))) return null
    const step = await take(accountId, workItemId)
    if (!step) return null
    const { run, isPrivate } = await begin(accountId, workItemId, step)
    log.info('channels.next_started', { workItemId, messages: step.members.length, runId: run?.id ?? null, accountId })
    return isPrivate ? step.last : null
  }

  async function letGo(accountId: AccountId, { items, channels }: { items: string[]; channels: string[] }): Promise<string[]> {
    const { rows } = await db.query<{ work_item_id: string }>(
      `with gone as (
         update channels_inbound i set waits_for = null, step = null from channels_inbound was
         where was.id = i.id and i.account_id = $1 and i.waits_for is not null and not i.wordless and (i.waits_for = any($2) or i.channel = any($3))
         returning was.waits_for, was.seq)
       select waits_for as work_item_id from gone group by waits_for order by max(seq) desc`,
      [accountId, items, channels],
    )
    return rows.map(row => row.work_item_id)
  }

  return { wait, waiting, isAskedAbout, startWith, startNext, letGo }
}
