import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { Span } from './outsideText.ts'

const LINE_END = /[\r\v\f\u0085\u2028\u2029]/
const QUOTED = /^\s*>/

export type WordsIn = { run: RunId } | { chat: string }

const OWN = `coalesce(first.started_by, first.account_id) = $2 and first.started_from is null and first.work is null and first.turn is null and jsonb_path_query_first(first.quote, '$[*].wrote') is null`

const SAID = `with asked as materialized (
  select r.id, r.n, r.session_id, first.id as first, first.message from runs_runs r join runs_runs first on first.account_id = r.account_id and first.id = coalesce(r.repeats, r.id)
  where r.account_id = $1 and ($3::text is null or r.id = $3) and ($4::text is null or r.session_id = $4) and ${OWN}
), said as materialized (
  select a->>'runId' as run, a->>'body' as body, a->'quoted' as quoted from runs_sessions s cross join lateral jsonb_array_elements(s.activities) a
  where s.account_id = $1 and s.session_id in (select session_id from asked) and a->>'type' = 'prompt'
)
select message, quoted from asked join said on said.run = asked.first and said.body = asked.message order by n`

export const withoutQuotedLines = (text: string): string => text.split('\n').map(line => {
  const parts = line.split(LINE_END)
  const quoted = parts.findIndex(part => QUOTED.test(part))
  return parts.slice(0, quoted < 0 ? undefined : quoted).join('\n')
}).join('\n')

const withoutSpans = (text: string, spans: readonly Span[]): string =>
  spans.toSorted((a, b) => b[0] - a[0]).reduce((left, [from, to]) => `${left.slice(0, from)}\n${left.slice(to)}`, text)

export async function ownWords(q: Queryable, accountId: AccountId, person: AccountId, about: WordsIn): Promise<string[]> {
  const { rows } = await q.query<{ message: string; quoted: Span[] | null }>(SAID, [accountId, person, 'run' in about ? about.run : null, 'chat' in about ? about.chat : null])
  return rows.map(({ message, quoted }) => withoutQuotedLines(withoutSpans(message, quoted ?? [])))
}
