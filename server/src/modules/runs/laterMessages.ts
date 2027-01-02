import type { MessageWriter } from '../../../../shared/index.ts'
import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { Activity } from './fold.ts'
import { quoteSpans, type Span } from './outsideText.ts'
import type { PromptMessage } from './prompt.ts'

export type LaterMessage = { id: string; key: string; run: RunId; message: string; by: MessageWriter | null; outside: boolean; at: Date; wroteAt: Date }

export const WRITER_CARRIES = `exists (select 1 from runs_runs turn cross join lateral jsonb_array_elements(turn.quote) as source(was) where turn.id = runs_waiting.run_id and was->'carried' = 'true' and was->>'run' = runs_waiting.written_by->>'run')`

type Within = { runs: readonly RunId[] } | { attemptsOf: RunId } | { chat: string; having: string }
type Which = { typedBy?: AccountId }

const ATTEMPTS = `r.id in (select one.id from runs_runs asked join runs_runs one on one.account_id = asked.account_id and one.session_id = asked.session_id and coalesce(one.repeats, one.id) = coalesce(asked.repeats, asked.id)
  where asked.account_id = $1 and asked.id = $3)`

const scopeOf = (within: Within): [string, unknown[]] =>
  'runs' in within ? ['w.run_id = any($3)', [within.runs]] : 'attemptsOf' in within ? [ATTEMPTS, [within.attemptsOf]] : ['w.session_id = $3 and strpos(lower(w.message), $4) > 0', [within.chat, within.having]]

export async function laterIn(q: Queryable, accountId: AccountId, within: Within, { typedBy }: Which = {}): Promise<LaterMessage[]> {
  const [scope, values] = scopeOf(within)
  const { rows } = await q.query<LaterMessage>(
    `select w.id, w.request_key as key, w.run_id as run, w.message, case when w.from_session is not null then jsonb_build_object('by', 'agent', 'chat', w.from_session) end as by, ${WRITER_CARRIES.replaceAll('runs_waiting.', 'w.')} as outside, w.ended_at as at, w.sent_at as "wroteAt"
     from runs_waiting w join runs_runs r on r.account_id = w.account_id and r.id = w.run_id
     where w.account_id = $1 and ${typedBy ? "w.state in ('handed', 'read') and (w.state = 'read' or w.leaves_at is null) and w.person_id = $2 and w.from_session is null" : "w.state = 'read' and $2::text is null"} and ${scope}
     order by r.n, w.ended_at, w.n`, [accountId, typedBy ?? null, ...values])
  return rows
}

const quotedIn = ({ message, by, outside }: LaterMessage): { quoted?: Span[] } => {
  const quoted: Span[] = !by ? quoteSpans(message) : outside ? [[0, message.length]] : []
  return quoted.length > 0 ? { quoted } : {}
}

export const shownLater = (later: LaterMessage): Activity =>
  ({ id: later.id, runId: later.run, requestId: later.key, at: later.at.toISOString(), type: 'prompt', body: later.message, ...quotedIn(later), inside: true, wroteAt: later.wroteAt.toISOString(), ...(later.by && { by: later.by }) })

export const laterWords = (later: LaterMessage): PromptMessage => ({ from: later.by ? 'agent' : 'person', text: later.message, ...quotedIn(later) })

export const withLater = (message: string, later: readonly LaterMessage[]): string => [message, ...later.flatMap(one => (one.by ? [] : one.message))].join('\n')
