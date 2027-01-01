import type { AgentId, SubagentsTalkMessage, SubagentsTalkText } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Platform, type RunId } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader } from '../workspace/index.ts'
import { endsOf } from './askEnds.ts'
import type { AskEnd, WaitingMessage } from './fromRuns.ts'
import type { AskFiles, Look } from './askFiles.ts'
import { roundsOf } from './reviews.ts'
import { wordsBefore, type Round } from './rounds.ts'
import { shownFiles } from './shownFiles.ts'
import type { Store } from './store.ts'
import { CURSOR, pageOf, roundsIn, talksIn, type Pair, type TalkRow } from './talkRows.ts'
import { askEnd, workEnd } from './talkState.ts'
import { worksIn, type Talks } from './talks.ts'
import { closedTo } from './titles.ts'
import type { WorkItem } from './work.ts'
import type { Follow } from './workEnds.ts'

type Deps = { platform: Pick<Platform, 'db' | 'clock'>; store: Pick<Store, 'on' | 'works' | 'begun' | 'goesOnIn'>; follow: Follow; runs: Pick<RunsHandle, 'chats' | 'asks' | 'line' | 'closedRuns' | 'get'>; talks: Pick<Talks, 'seen' | 'rowOf' | 'ownPairs'>; askFiles: Pick<AskFiles, 'seen'> }
type Known = {
  asks: ReadonlyMap<RunId, AskEnd>; lines: ReadonlyMap<string, WaitingMessage>; works: ReadonlyMap<string, WorkItem>; rounds: ReadonlyMap<RunId, { round: number; verdict: Round['verdict'] }>; look: Look
  agents: ReadonlyMap<RunId, AgentId>; closed: ReadonlySet<string>; outside: ReadonlySet<string>; answerer: AgentId | null; chats: { main: string | null; asked: string | null }
}

const ROWS_AT_ONCE = 30
const CHARS_AT_ONCE = 400_000

const kindOf = ({ kind, review }: TalkRow): SubagentsTalkMessage['kind'] => (kind === 'work' ? 'work' : review ? 'review' : 'question')
const textOr = (text: string | null | undefined, isClosed: boolean): Pick<SubagentsTalkMessage, 'text' | 'missing'> => (isClosed ? { text: null, missing: 'closed' } : text === null || text === undefined ? { text: null, missing: 'deleted' } : { text, missing: null })

const filesStateOf = (ask: AskEnd | undefined): Pick<SubagentsTalkMessage, 'filesState'> => {
  const { state } = askEnd(ask, false)
  return ask?.wasTaken || state === 'done' ? { filesState: 'went' } : state === 'waits' ? { filesState: 'waits' } : {}
}

function asksOf(row: TalkRow, { asks, lines, rounds, look, agents, closed, outside, chats }: Known): SubagentsTalkMessage | null {
  const agent = agents.get(row.mainRun)
  const words = (row.kind === 'work' ? lines.get(row.run)?.message : asks.get(row.run)?.question) || null
  if (!agent) return null
  const its = textOr(words, closed.has(row.mainRun))
  const files = its.missing ? [] : shownFiles(row.files.filter(({ kept }) => !kept), look)
  return { id: `${row.key}:asks`, chat: chats.main, agent, side: 'asks', kind: kindOf(row), round: rounds.get(row.run)?.round ?? null, at: row.at.toISOString(), ...its, ...(files.length > 0 && { files, ...filesStateOf(asks.get(row.run)) }), outside: outside.has(row.mainRun), end: null }
}

function answersOf(row: TalkRow, { asks, works, rounds, agents, closed, outside, answerer, chats }: Known): SubagentsTalkMessage | null {
  const [ask, item] = [asks.get(row.run), works.get(row.run)]
  const run = item ? item.progress.runId : row.run
  const isClosed = closed.has(run)
  const { state, why } = row.kind === 'work' ? workEnd(item, isClosed) : askEnd(ask, isClosed)
  const agent = agents.get(run) ?? answerer
  if (!agent || (state !== 'done' && state !== 'failed' && state !== 'stopped')) return null
  const { round = null, verdict = null } = rounds.get(row.run) ?? {}
  const said = row.kind === 'work' ? item?.progress.text : ask?.text
  const isReview = state === 'done' && !!row.review
  const text = state === 'done' ? textOr(isReview && said ? wordsBefore(said) : said, isClosed) : { text: '', missing: null }
  const ended = isReview ? (verdict?.isAgreed ? 'agreed' as const : 'open' as const) : state === 'done' && row.kind === 'ask' ? 'answered' as const : state
  return {
    id: `${row.key}:answers`, chat: chats.asked, agent, side: 'answers', kind: kindOf(row), round, at: (ask?.endedAt ?? item?.progress.endedAt ?? row.at).toISOString(), ...text,
    outside: !!ask?.outside || outside.has(run), end: { state: ended, points: isReview && !isClosed ? (verdict?.points ?? []).map(point => ({ ...point })) : [], why },
  }
}

const sizeOf = (messages: readonly (SubagentsTalkMessage | null)[]): number => messages.reduce((sum, message) => sum + (message?.text?.length ?? 0), 0)

export function createTalkText({ platform: { db, clock }, store, runs, talks, askFiles, follow }: Deps) {
  async function pairOf(reader: Reader, id: string): Promise<Pair | null> {
    const { workspace, person } = reader
    if (!store.on(workspace)) return null
    const { rows } = await db.query<Pair>('select main_session as main, asked_session as asked from subagents_asks where account_id = $1 and talk = $2 and started_by = $3 limit 1', [workspace, id, person])
    return (await talks.ownPairs(reader, rows))[0] ?? null
  }

  async function roundsFor(accountId: AccountId, rows: readonly TalkRow[]): Promise<Known['rounds']> {
    const all = await roundsIn(db, accountId, [...new Set(rows.flatMap(({ review }) => review ?? []))])
    const verdicts = new Map((await roundsOf(db, { runs }, accountId, all)).map(({ run, verdict }) => [run, verdict]))
    const answered = new Map<string, number>()
    return new Map(all.map(({ run, review }) => {
      const [verdict, before] = [verdicts.get(run) ?? null, answered.get(review!) ?? 0]
      if (verdict) answered.set(review!, before + 1)
      return [run, { round: before + 1, verdict }]
    }))
  }

  async function knownFor({ workspace, person }: Reader, { main, asked }: Pair, rows: readonly TalkRow[], chats: Known['chats']): Promise<Known> {
    const work = rows.filter(({ kind }) => kind === 'work')
    const works = new Map(await worksIn(db, { store, runs, follow }, workspace, work))
    const lines = new Map(work.length ? (await runs.line.of(db, workspace, main)).map(line => [line.id, line]) : [])
    const isRun = (run: string): boolean => !lines.has(run)
    const about = [...new Set([...rows.map(({ mainRun }) => mainRun), ...rows.map(({ run }) => run), ...[...works.values()].map(({ progress }) => progress.runId)])].filter(isRun)
    const last = (await runs.chats.newest(db, workspace, [asked])).get(asked)
    const [asks, closed, outside, agents, rounds, look] = await Promise.all([
      endsOf(db, { runs, clock }, workspace, rows), closedTo(runs, { accountId: workspace, person, documentId: null }, about), runs.chats.outsideNow(workspace, about),
      runs.chats.agentsOf(db, workspace, [...about, ...(last ? [last.runId] : [])]), roundsFor(workspace, rows), askFiles.seen({ accountId: workspace, person }, rows.flatMap(({ files }) => files)),
    ])
    return { asks, lines, works, rounds, look, agents, closed, outside, answerer: (last && agents.get(last.runId)) ?? null, chats }
  }

  return async (reader: Reader, id: string, before: string | null): Promise<SubagentsTalkText | null> => {
    if (before !== null && !CURSOR.test(before)) throw new HttpError(400, 'invalid_request', 'Invalid input')
    const { workspace } = reader
    const pair = await pairOf(reader, id)
    if (!pair) return null
    const found = (await talksIn(db, workspace, pair.main, 'asks', null, pair.asked))[0]
    if (!found) return null
    const [seen] = await talks.seen(db, workspace, [found])
    const talk = await talks.rowOf(workspace, seen!, pair.main)
    if (!talk) return null
    const rows = await pageOf(db, workspace, pair, before, ROWS_AT_ONCE + 1)
    const page = rows.slice(-ROWS_AT_ONCE)
    const isUndecided = talk.state === 'undecided' || talk.state === 'left'
    const known = await knownFor(reader, pair, [...new Map([...page, ...(isUndecided ? found.review : [])].map(row => [row.run, row])).values()], { main: pair.main, asked: talk.chat })
    const messages: SubagentsTalkMessage[][] = []
    let [room, from] = [CHARS_AT_ONCE, page.length]
    for (const row of page.toReversed()) {
      const both = [asksOf(row, known), answersOf(row, known)]
      room -= sizeOf(both)
      if (room < 0 && messages.length) break
      messages.unshift(both.filter(message => message !== null))
      from--
    }
    const last = isUndecided ? found.review.find(({ run }) => run === (seen!.standing?.open?.run ?? seen!.standing?.last)) : undefined
    const [answer, reply] = [last && answersOf(last, known), found.review.length ? asksOf(found.review.at(-1)!, known) : null]
    return {
      talk, messages: messages.flat(), before: rows.length > page.length || from > 0 ? page[from]!.n : null,
      open: answer && reply ? { points: answer.end!.points, answer, reply } : null,
    }
  }
}
