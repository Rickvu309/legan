import type { RunState } from '../../../../shared/index.ts'
import { cut, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import { saysBrought, type BroughtPart } from './brings.ts'
import { holdOutside, type Writer } from './carried.ts'
import { cleaned, outsideBlock } from './outsideText.ts'
import { laterIn } from './laterMessages.ts'
import { stateIn } from './moves.ts'
import { OUTSIDE } from './prompt.ts'
import { CHATS, IN_A_CHAT, OWN_CHATS, SAID_IN, answerOf, askedInChat, chatName, nameWord, ownerWord, titleIn, type Said as Stored } from './search.ts'
import { agreementOf, basedOn, shownFiles, type RunRow, type Store } from './store.ts'
import { placesOf, wordsOf } from './words.ts'

type Said = { message: string; later: { message: string; writer: Writer | null }[]; answer: string; writer: Writer | null; quotes: boolean }

export type Glance = {
  sessionId: string
  title: string | null
  titleOutside: boolean
  titleFrom: RunId | null
  agent: string
  at: string
  state: RunState
  outside: boolean
  texts: RunId[]
  hit: Told | null
  last: Told | null
  earlier: Told | null
}

export type Told = Said & Pick<Row, 'state' | 'agent' | 'reason'> & { runId: RunId; resetsAt: string | null }

export type Turn = Told & { number: number; at: string; leftOut: boolean; files: string[] }

export type Reading = Omit<Glance, 'hit' | 'last' | 'earlier'> & { turns: Turn[]; total: number; isBack: boolean; hasWords: boolean }

export type From = { turn: number } | { before: number } | { words: string } | null

export type ChatFound = Pick<Glance, 'sessionId' | 'title' | 'titleOutside' | 'titleFrom'> & {
  inTitle: readonly number[]
  runs: { runId: RunId; state: RunState; inText: readonly number[]; issueId: string | null; documentId: string | null; projectId: string | null }[]
}

export type OtherChats = {
  matching(tx: Tx, reader: Reader, text: string): Promise<{ words: number; chats: ChatFound[] }>
  named(tx: Tx, reader: Reader, names: readonly string[]): Promise<Map<string, string[]>>
  glance(tx: Tx, reader: Reader, chats: readonly { sessionId: string; runId?: RunId | null }[]): Promise<Glance[]>
  read(tx: Tx, reader: Reader, sessionId: string, from: From, room: number): Promise<Reading | null>
  whole(tx: Tx, reader: Reader, sessionId: string): Promise<{ seen: RunId[]; hidden: RunId[] } | null>
  marked(text: string): string
  brought(parts: readonly BroughtPart[]): string | null
  between(text: string): string
  wordsIn(text: string): { word: string; at: number }[]
  saw(tx: Tx, accountId: AccountId, runId: RunId, saw: { shown: boolean; texts: readonly RunId[]; chats: readonly string[] }): Promise<boolean>
}

type Row = Pick<RunRow, 'id' | 'session_id' | 'created_at' | 'state' | 'agent' | 'mode' | 'started_by' | 'repeats' | 'agreed' | 'agreed_from' | 'agent_session_id' | 'resume_session_id' | 'result_files' | 'reason' | 'plan_limit' | 'issue_id' | 'document_id' | 'project_id'> & { at: Date }

type Guards = Pick<Store, 'closedRuns' | 'givenTo' | 'openRuns' | 'outsideNow' | 'sawChats'>
type Rules = {
  deletedMessages: ((tx: Tx, accountId: AccountId, runs: readonly RunId[]) => Promise<ReadonlySet<RunId>>) | null
  standing: ((tx: Tx, accountId: AccountId, runs: readonly { id: RunId; agreed: boolean }[]) => Promise<boolean>) | null
}

const AT_ONCE = 20
const TITLE_CHARS = 200
const AROUND_TURN = 40
const HAS_ANSWER: ReadonlySet<RunState> = new Set(['done', 'waiting_input'])
const NAMED = `with hits as materialized (
  select account_id, person_id, session_id, kind from runs_search where words @@ $3::tsquery
)
select session_id from hits where account_id = $1 and person_id = $2 and kind = 'title' order by session_id`
const OWN = "select session_id, '' as run_id, '{}'::int[] as has from runs_search where account_id = $1 and person_id = $2 and run_id = '' and kind = 'title'"
const WITH_ANY = `select session_id, run_id, array(select place::int from unnest($4::text[]) with ordinality as asked(word, place) where words @@ word::tsquery) as has
  from runs_search where account_id = $1 and person_id = $2 and words @@ $3::tsquery`
const endOf = ({ state, agent, reason, plan_limit: limit }: Row) => ({ state, agent, reason, resetsAt: limit?.resetsAt ?? null })
const NOTHING: Said = { message: '', later: [], answer: '', writer: null, quotes: false }

const named = (writer: Writer | null): Writer | null => (writer?.by === 'agent' ? { by: 'agent', chat: chatName(writer.chat) } : writer)

async function said(tx: Tx, reader: Reader, rows: readonly Row[]): Promise<Map<string, Said>> {
  if (!rows.length) return new Map()
  const { rows: texts } = await tx.query<Stored & { id: string }>(SAID_IN, [reader.workspace, rows.map(row => row.id)])
  const sessions = [...new Set(rows.flatMap(row => (row.mode === 'work' ? [] : row.session_id)))]
  const { rows: quoting } = !sessions.length ? { rows: [] } : await tx.query<{ id: string }>(
    `select distinct a->>'runId' as id from runs_sessions s cross join lateral jsonb_array_elements(s.activities) a where s.account_id = $1 and s.session_id = any($2) and a->>'type' = 'prompt' and a ? 'quoted'`,
    [reader.workspace, sessions],
  )
  const quotes = new Set(quoting.map(row => row.id))
  const later = Map.groupBy(await laterIn(tx, reader.workspace, { runs: rows.map(row => row.id) }), one => one.run as string)
  return new Map(texts.map(text => [text.id, { message: text.message ?? '', later: (later.get(text.id) ?? []).map(({ message, by }) => ({ message, writer: named(by) })), answer: answerOf(text).trim(), writer: named(text.writer), quotes: quotes.has(text.id) }]))
}

const rootOf = (run: Row): string => run.repeats ?? run.id
const attemptsOf = (runs: readonly Row[], run: Row): Row[] => runs.slice(0, runs.indexOf(run) + 1).filter(one => rootOf(one) === rootOf(run))

async function turnWith(tx: Tx, reader: Reader, sessionId: string, rows: readonly Row[], hidden: ReadonlySet<string>, text: string): Promise<number> {
  const { rows: found } = await tx.query<{ run_id: string }>(askedInChat, [reader.workspace, sessionId, wordsOf(text).map(word => `'${word}'`)])
  const best = found.find(one => !hidden.has(one.run_id))
  return best ? rows.findIndex(row => row.id === best.run_id) : -1
}

export function createOtherChats(records: Pick<WorkspaceHandle, 'list' | 'withOrigins'>, guards: Guards, rules: Rules): OtherChats {
  async function open(tx: Tx, reader: Reader, ids: readonly string[]) {
    const { rows: own } = await tx.query<{ session_id: string; clean_title: boolean }>(OWN_CHATS, [reader.workspace, reader.person, ids])
    const mine = own.map(row => row.session_id)
    if (!mine.length) return { rows: new Map<string, Row[]>(), titles: new Map<string, string>(), clean: new Set<string>() }
    const titles = new Map((await records.list(reader.workspace, CHATS, { tx, ids: mine, fields: ['title'] })).flatMap(chat => (chat.data && !chat.deleted ? [[chat.id, titleIn(chat.data)] as const] : [])))
    const { rows } = await tx.query<Row>(
      `select id, session_id, created_at, ${stateIn('r')} as state, agent, mode, coalesce(started_by, account_id) as started_by, repeats, agreed, agreed_from, agent_session_id, resume_session_id, result_files, reason, plan_limit, issue_id, document_id, project_id, coalesce(ended_at, created_at) as at
       from runs_runs r where account_id = $1 and session_id = any($2) and ${IN_A_CHAT} order by n`,
      [reader.workspace, [...titles.keys()]],
    )
    const readable = await guards.openRuns(tx, reader, rows.map(row => row.id))
    const chats = [...Map.groupBy(rows, row => row.session_id)].filter(([, runs]) => runs.every(run => run.started_by === reader.person && readable.has(run.id)))
    return { rows: new Map(chats), titles, clean: new Set(own.flatMap(row => (row.clean_title ? [row.session_id] : []))) }
  }

  async function shut(tx: Tx, workspace: AccountId, rows: readonly Row[]): Promise<{ closed: ReadonlySet<string>; hidden: ReadonlySet<string> }> {
    const ids = rows.map(row => row.id)
    const asked = [...new Set(rows.flatMap(row => [row.id, ...(row.repeats ? [row.repeats as RunId] : [])]))]
    const closed = await guards.closedRuns(workspace, ids, { tx })
    const deleted = (await rules.deletedMessages?.(tx, workspace, asked)) ?? new Set<string>()
    const gone = new Set<RunId>()
    for (const id of new Set(rows.flatMap(row => agreementOf(row) ?? []))) if (rules.standing && !(await rules.standing(tx, workspace, [{ id, agreed: true }]))) gone.add(id)
    const based = gone.size ? new Set([...Map.groupBy(rows, row => row.session_id).values()].flatMap(chat => [...basedOn(chat, gone)])) : new Set<string>()
    const hidden = new Set(rows.filter(row => closed.has(row.id) || deleted.has(row.id) || (row.repeats && deleted.has(row.repeats as RunId)) || based.has(row.id)).map(row => row.id))
    return { closed, hidden }
  }

  async function heldNow(tx: Tx, workspace: AccountId, chats: readonly { sessionId: string; shown: readonly (Row | undefined)[] }[]): Promise<ReadonlySet<string>> {
    const held = await holdOutside(tx, workspace, chats.map(chat => chat.sessionId))
    const turns = chats.flatMap(({ sessionId, shown }) => (held.has(sessionId) ? [] : shown.flatMap(run => run ?? [])))
    const outside = await guards.outsideNow(workspace, [...new Set(turns.map(run => run.id))], { tx })
    return new Set([...held, ...turns.flatMap(run => (outside.has(run.id) ? [run.session_id] : []))])
  }

  function about(sessionId: string, title: string, runs: readonly Row[], clean: ReadonlySet<string>, held: ReadonlySet<string>, { closed, hidden }: Awaited<ReturnType<typeof shut>>) {
    const [first, last] = [runs[0]!, runs.at(-1)!]
    const isTitleShut = hidden.has(first.id) || runs.some(run => closed.has(run.id))
    return {
      sessionId, titleFrom: isTitleShut ? null : first.id, title: isTitleShut ? null : cut(cleaned(title).replace(/\s+/g, ' '), TITLE_CHARS), titleOutside: held.has(sessionId) && !clean.has(sessionId),
      agent: last.agent, at: last.at.toISOString(), state: last.state, outside: held.has(sessionId),
    }
  }

  return {
    async named(tx, reader, names) {
      const asked = [...new Set(names)]
      if (!asked.length) return new Map()
      const { rows } = await tx.query<{ session_id: string }>(NAMED, [reader.workspace, reader.person, `'${ownerWord(reader)}' & (${asked.map(name => `'${nameWord(name)}'`).join(' | ')})`])
      return Map.groupBy(rows.map(row => row.session_id), chatName)
    },

    async matching(tx, reader, text) {
      const words = wordsOf(text).map(word => `'${word}'`)
      if (text.trim() && !words.length) return { words: 0, chats: [] }
      const { rows: hits } = await tx.query<{ session_id: string; run_id: string; has: number[] }>(words.length ? WITH_ANY : OWN, [reader.workspace, reader.person, ...(words.length ? [`'${ownerWord(reader)}' & (${words.join(' | ')})`, words] : [])])
      const wanted = text.trim()
      const { rows: [asked] } = await tx.query<{ session_id: string }>('select session_id from runs_runs where account_id = $1 and id = $2', [reader.workspace, wanted])
      const found = [...Map.groupBy(hits, hit => hit.session_id)].filter(([, here]) => new Set(here.flatMap(hit => hit.has)).size === words.length)
      const { rows, titles, clean } = await open(tx, reader, [...new Set([...found.map(([id]) => id), ...(asked ? [asked.session_id] : [])])])
      const shown = await shut(tx, reader.workspace, [...rows.values()].flat())
      const held = await holdOutside(tx, reader.workspace, [...rows.keys()])
      const has = new Map(hits.map(hit => [`${hit.session_id} ${hit.run_id}`, [] as number[]]))
      for (const hit of hits) has.get(`${hit.session_id} ${hit.run_id}`)!.push(...hit.has)
      const every = words.map((_, at) => at + 1)
      const chats = [...rows].map(([sessionId, runs]): ChatFound => {
        const seen = runs.filter(run => !shown.hidden.has(run.id))
        const hit = (run: Row) => (run.id === wanted ? every : has.get(`${sessionId} ${run.id}`) ?? [])
        const { title, titleOutside, titleFrom } = about(sessionId, titles.get(sessionId) ?? '', runs, clean, held, shown)
        return {
          sessionId, title, titleOutside, titleFrom, inTitle: has.get(`${sessionId} `) ?? [],
          runs: seen.filter(run => run === seen.at(-1) || hit(run).length).map(run => ({ runId: run.id, state: run.state, inText: hit(run), issueId: run.issue_id, documentId: run.document_id, projectId: run.project_id })),
        }
      })
      return { words: words.length, chats }
    },

    async glance(tx, reader, chats) {
      const { rows, titles, clean } = await open(tx, reader, chats.map(chat => chat.sessionId))
      const wanted = chats.flatMap(({ sessionId, runId }) => {
        const runs = rows.get(sessionId)
        const title = titles.get(sessionId)
        return runs?.length && title !== undefined ? [{ sessionId, title, runs, hit: runs.find(run => run.id === runId) }] : []
      })
      const shown = await shut(tx, reader.workspace, wanted.flatMap(({ runs }) => runs))
      const isSeen = (run: Row) => !shown.hidden.has(run.id)
      const picked = wanted.map(chat => {
        const last = chat.runs.at(-1)!
        const earlier = HAS_ANSWER.has(last.state) && isSeen(last) ? undefined : chat.runs.findLast(run => run !== last && HAS_ANSWER.has(run.state) && isSeen(run))
        return { ...chat, last, earlier }
      })
      const told = await said(tx, reader, [...new Set(picked.flatMap(({ runs, hit, last, earlier }) => [hit, last, earlier].flatMap(run => (run ? attemptsOf(runs, run) : []))))].filter(isSeen))
      const held = await heldNow(tx, reader.workspace, picked.map(({ sessionId, hit, last, earlier }) => ({ sessionId, shown: [hit, last, earlier] })))
      const words = (runs: readonly Row[], run: Row | undefined): Told | null => {
        const own = run && told.get(run.id)
        const asked = run?.repeats ? told.get(run.repeats) : undefined
        return own ? { ...own, ...(asked && { message: asked.message, writer: asked.writer, quotes: asked.quotes }), later: attemptsOf(runs, run).flatMap(one => told.get(one.id)?.later ?? []), runId: run.id, ...endOf(run) } : null
      }
      return picked.map(({ sessionId, title, runs, ...chat }) => {
        const [hit, last] = [words(runs, chat.hit), words(runs, chat.last)]
        const earlier = last?.answer ? null : words(runs, chat.earlier)
        return { ...about(sessionId, title, runs, clean, held, shown), texts: [hit, last, earlier].flatMap(one => one?.runId ?? []), hit, last, earlier }
      })
    },

    async read(tx, reader, sessionId, from, room) {
      const { rows, titles, clean } = await open(tx, reader, [sessionId])
      const runs = rows.get(sessionId)
      const title = titles.get(sessionId)
      if (!runs?.length || title === undefined) return null
      const shown = await shut(tx, reader.workspace, runs)
      const found = from && 'words' in from ? await turnWith(tx, reader, sessionId, runs, shown.hidden, from.words) : 0
      const hasWords = found >= 0
      const isBack = from === null || 'before' in from || !hasWords
      const newest = runs.length - 1
      const start = from === null || !hasWords ? newest : 'before' in from ? Math.min(newest, from.before - 2) : 'turn' in from ? from.turn - 1 : found
      const picked: Turn[] = []
      let left = room
      for (let at = start; left > 0 && at >= 0 && at < runs.length;) {
        const batch = isBack ? runs.slice(Math.max(0, at + 1 - AT_ONCE), at + 1).toReversed() : runs.slice(at, at + AT_ONCE)
        const texts = await said(tx, reader, batch.filter(run => !shown.hidden.has(run.id)))
        for (const [i, run] of batch.entries()) {
          const own = texts.get(run.id)
          left -= AROUND_TURN + (own ? own.message.length + own.later.reduce((sum, one) => sum + one.message.length, 0) + own.answer.length : 0)
          if (left < 0 && picked.length) break
          picked.push({ ...(own ?? NOTHING), runId: run.id, number: (isBack ? at - i : at + i) + 1, at: run.at.toISOString(), ...endOf(run), leftOut: !own, files: own ? shownFiles(run).map(file => file.path) : [] })
        }
        at += isBack ? -batch.length : batch.length
      }
      const turns = isBack ? picked.toReversed() : picked
      const ids = new Set(turns.map(turn => turn.runId))
      const held = await heldNow(tx, reader.workspace, [{ sessionId, shown: [runs.at(-1), ...runs.filter(run => ids.has(run.id))] }])
      return { ...about(sessionId, title, runs, clean, held, shown), texts: turns.flatMap(turn => (turn.leftOut ? [] : turn.runId)), turns, total: runs.length, isBack, hasWords }
    },

    async whole(tx, reader, sessionId) {
      const runs = (await open(tx, reader, [sessionId])).rows.get(sessionId)
      if (!runs?.length) return null
      const { hidden } = await shut(tx, reader.workspace, runs)
      const ids = runs.map(run => run.id)
      return { seen: ids.filter(id => !hidden.has(id)), hidden: ids.filter(id => hidden.has(id)) }
    },

    between: text => outsideBlock(text),

    brought: saysBrought,

    marked: text => `${OUTSIDE}\n${outsideBlock(text)}`,

    wordsIn: placesOf,

    async saw(tx, accountId, runId, { shown, texts, chats }) {
      const given = texts.length ? await records.withOrigins(accountId, await guards.givenTo(accountId, texts, { tx }), { tx }) : []
      return guards.sawChats(tx, accountId, runId, { shown, given: [...given], texts, chats })
    },
  }
}
