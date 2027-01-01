import { z } from 'zod'
import type { MoveSuggestion } from '../../../../shared/index.ts'
import { newId, tool, ToolRefused, type AccountId, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Holding } from './keys.ts'
import { firstRequest } from './mayWrite.ts'
import { uniqueNames } from './names.ts'
import { settingOf } from './setting.ts'
import type { Store } from './store.ts'
import { findAi } from './wantedAi.ts'

type Deps = { platform: Platform; runs: RunsHandle; records: WorkspaceHandle; store: Store }
type Place = Omit<MoveSuggestion, 'id' | 'run'>
type Row = { id: string; run: RunId; place: Place }

const input = z.strictObject({
  computer: z.string().trim().min(1).max(120),
  agent: z.string().trim().min(1).max(60).optional(),
  model: z.string().trim().min(1).max(200).optional(),
})

export function createMoveSuggestions({ platform: { db }, runs, records, store }: Deps) {
  async function current(tx: Tx, { workspace, person }: Reader, session: string, writing: boolean) {
    if (person !== workspace || !store.on(workspace)) return null
    const readChat = () => records.get({ workspace, person }, 'agentSessions', session, { tx })
    const seen = writing ? null : await readChat()
    if (!writing && !seen?.data?.['moveSuggestion']) return null
    if (writing) await store.hold(tx, workspace, session)
    const last = (await runs.chats.newest(tx, workspace, [session])).get(session)
    if (!last || last.person !== person || last.state !== 'running') return null
    if (writing) {
      if (!await runs.holdRunning(tx, workspace, last.runId)) return null
      await records.mutate(workspace, 'server:subagents', [], { tx })
      const now = (await runs.chats.newest(tx, workspace, [session])).get(session)
      if (now?.runId !== last.runId || now.state !== 'running') return null
    }
    const chat = seen ?? await readChat()
    if (!chat?.data || await store.isSubagent(tx, workspace, session)) return null
    const setting = await settingOf(records, workspace, { tx })
    return setting && { run: last.runId, sign: chat.data['moveSuggestion'], setting }
  }

  async function open(tx: Tx, reader: Reader, session: string, writing: boolean) {
    const live = await current(tx, reader, session, writing)
    if (!live?.sign) return null
    const { rows: [row] } = await tx.query<Row>(
      'select id, main_run as run, place from subagents_move_suggestions where account_id = $1 and person_id = $2 and main_session = $3 and main_run = $4 and place is not null',
      [reader.workspace, reader.person, session, live.run],
    )
    return row?.id === live.sign ? row : null
  }

  async function suggest(held: Holding, asked: z.infer<typeof input>) {
    const { workspace, person, session, runId, outside } = held
    const choices = await runs.choices(workspace, person, outside)
    const found = findAi(choices, asked)
    if ('refused' in found) throw new ToolRefused(found.refused)
    const { pick, note } = found
    const computer = choices.find(one => one.id === pick.machine)
    const run = await runs.get(workspace, runId)
    if (!computer || !run || run.machineId === computer.id || note || (asked.model && !pick.model)) throw new ToolRefused('Choose another computer and only a model listed there.')
    await db.tx(async tx => {
      const live = await current(tx, held, session, true)
      if (live?.run !== runId) throw new ToolRefused('This chat can’t suggest a move now.')
      const ready = computer.agents.filter(one => one.state === 'ready' && !one.fullUntil && (!pick.source || one.source === pick.source) && (!pick.agent || one.agent === pick.agent) && !live.setting.not.some(key => key === one.source || key === one.own))
      const choice = ready.find(one => one.source === run.choice?.source) ?? ready[0]
      if (!choice?.source) throw new ToolRefused('That computer can’t take this work now.')
      const place: Place = { machine: computer.id, computer: uniqueNames(choices).get(computer.id)!, agent: choice.agent, source: choice.source, ...(pick.model && { model: pick.model }) }
      const request = await firstRequest(tx, runs.chats, workspace, runId)
      const id = newId('req')
      const { rowCount } = await tx.query(
        `insert into subagents_move_suggestions (account_id, person_id, main_session, request_run, main_run, id, place)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (account_id, main_session, request_run) do update set main_run = excluded.main_run, id = excluded.id, place = excluded.place
         where subagents_move_suggestions.place is not null`,
        [workspace, person, session, request.run, runId, id, place],
      )
      if (!rowCount) throw new ToolRefused('The person declined a move for this request. Keep working here.')
      await runs.chats.showMoveSuggestion(tx, workspace, session, id)
    })
    return 'The person now sees your suggestion, and only they can move the work. Keep working here and don’t wait for an answer.'
  }

  return {
    tool: (holder: () => Holding) => tool('suggest_move', 'Suggest another computer for the running work of this chat only when it would help with this request. Optionally name an agent and model listed there. Explain why in the chat. Keep working here.', {
      reads: false, input, use: asked => suggest(holder(), asked),
    }),
    shown: (reader: Reader, session: string) => db.tx(async tx => {
      const row = await open(tx, reader, session, false)
      return row && { id: row.id, run: row.run, ...row.place }
    }),
    dismiss: (reader: Reader, session: string, id: string) => db.tx(async tx => {
      const row = await open(tx, reader, session, true)
      if (row?.id !== id) return false
      await tx.query('update subagents_move_suggestions set place = null where account_id = $1 and main_session = $2 and id = $3', [reader.workspace, session, id])
      await runs.chats.showMoveSuggestion(tx, reader.workspace, session, null)
      return true
    }),
    removed: (workspace: AccountId, session: string) => db.tx(async tx => {
      await store.hold(tx, workspace, session)
      await tx.query('delete from subagents_move_suggestions where account_id = $1 and main_session = $2', [workspace, session])
    }),
  }
}

export type MoveSuggestions = ReturnType<typeof createMoveSuggestions>
