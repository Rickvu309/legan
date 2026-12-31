import { readFileSync } from 'node:fs'
import type { Queryable, RunId } from '../../../platform/index.ts'

export const LINE_ENDS = JSON.parse(readFileSync(new URL('../lineEnds.json', import.meta.url), 'utf8')) as readonly string[]

export async function addTurns(q: Queryable, sessionId: string, turns: readonly (readonly [message: string, answer: string])[]): Promise<void> {
  await q.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, ended_at, result_text, started_by, mode, web, searched)
     select r.id || '-' || one.place, r.account_id, r.session_id, r.agent, one.message, '', '[]', 'f', 'done', r.created_at, r.created_at, one.answer, r.started_by, r.mode, r.web, false
     from (select * from runs_runs where session_id = $1 order by n limit 1) r, unnest($2::text[], $3::text[]) with ordinality as one(message, answer, place) order by one.place`,
    [sessionId, turns.map(turn => turn[0]), turns.map(turn => turn[1])],
  )
}

export async function heldWeb(q: Queryable, runId: RunId): Promise<{ web: boolean | null; note: string | null } | undefined> {
  return (await q.query<{ web: boolean | null; note: string | null }>('select web, note from runs_runs where id = $1', [runId])).rows[0]
}
