import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { stillRecalled, type Kind } from './controls.ts'
import { repliedTo, type Origin } from './entries.ts'
import { factsOf, noteIn, SAID_NOW } from './facts.ts'
import { closedParts, hiddenAmong, listOf } from './hidden.ts'
import { createLinkIndex, LINK_FIELDS, readableDocuments } from './links.ts'
import { mark } from './marks.ts'
import { behindNeed, closedAmong, type Need } from './needs.ts'
import { buildTurnPrompt, type Card, type Own, type Past, type RepliedTo } from './prompt.ts'
import { idsIn } from './words.ts'

const RECENT = 100
const CARDS = 20
const MOST_VERSIONS = 300
const PAUSE_MS = 6 * 60 * 60_000
const NAME_LEFT_OUT = 'name left out'
const STATES = new Set(['triage', 'backlog', 'todo', 'in-progress', 'in-review', 'done', 'canceled', 'duplicate', 'planned', 'active', 'completed', 'document'])
const STEPS: Readonly<Record<Need['reason'], string>> = { waiting: 'waits for the person', failed: 'failed', due: 'is due', working: 'working', finished: 'finished, ready to check' }

type Row = { id: string; author: 'person' | 'legan'; origin: Origin; item_id: string | null; items: string[] | null; behind: string[] | null; text: string | null; at: Date; own_only: boolean | null; used_web: boolean | null; is_mail: boolean; notice: Kind | null }

const COLUMNS = `id, author, origin, item_id, content->'items' as items, content->'behind' as behind, content->'usedWeb' as used_web, ${SAID_NOW} as text, at, own_only, kind = 'card' and subkind = 'mail' as is_mail, case when kind = 'notice' and held_back is distinct from 'no_longer_true' then subkind end as notice`

async function begunHere(tx: Tx, accountId: AccountId): Promise<(id: string) => boolean> {
  const { rows } = await tx.query<{ id: string }>("select distinct item_id as id from bot_entries where account_id = $1 and author = 'person' and origin = 'own' and item_id is not null", [accountId])
  const begun = new Set(rows.map(row => row.id))
  return id => begun.has(id)
}

async function lastPause(tx: Tx, accountId: AccountId, latest: readonly Row[], answering: ReadonlySet<string>): Promise<Date | null> {
  const places = [...answering].map(id => latest.findIndex(row => row.id === id))
  if (places.includes(-1)) return null
  const own = latest.slice(Math.max(0, ...places)).filter(row => row.author === 'person' && row.origin === 'own')
  for (const [i, next] of own.entries()) {
    const last = own[i + 1]
    if (!last || next.at.getTime() - last.at.getTime() < PAUSE_MS) continue
    const { rows } = await tx.query<{ since: Date; answers: boolean }>(
      `select since, exists (select 1 from bot_entries q where q.account_id = $1 and q.kind = 'question' and q.answer = any($4) and q.at <= since) as answers from (
         select greatest($3::timestamptz, max(greatest(a.at, a.sent_at))) as since from bot_entries a where a.account_id = $1 and a.author = 'legan' and a.key like 'turn:%' and split_part(a.key, ':', 2) in (
           select turn_id from bot_turn_entries where entry_id = $2 union all select id from bot_turns where account_id = $1 and $2 = any(carried))) as pause`,
      [accountId, last.id, last.at, [...answering]],
    )
    const [pause] = rows
    if (pause && next.at.getTime() - pause.since.getTime() >= PAUSE_MS) return pause.answers ? null : pause.since
  }
  return null
}

export async function messagesOf(db: Queryable, turnId: string): Promise<Own[]> {
  const { rows } = await db.query<{ id: string; at: Date; text: string }>(
    `select e.id, e.at, coalesce(${SAID_NOW}, '') as text from bot_turn_entries t join bot_entries e on e.id = t.entry_id where t.turn_id = $1 order by e.at, e.seq`,
    [turnId],
  )
  return rows.map(row => ({ is: 'own', ...row }))
}

type Judges = { records: Pick<WorkspaceHandle, 'list' | 'isOutside' | 'closedIssues' | 'closedDocuments'>; documents: Pick<DocumentsHandle, 'unjudged'> }

async function ownAmong({ records, documents }: Judges, tx: Queryable, accountId: AccountId, wanted: readonly string[]): Promise<{ known: Map<string, Card>; theirs: Set<string>; hidden: ReadonlySet<string> }> {
  const known = new Map<string, Card>()
  const theirs = new Set<string>()
  const hidden = await hiddenAmong(records, accountId, wanted, tx)
  const unjudged = new Set(wanted.length ? await documents.unjudged(tx, accountId, wanted) : [])
  for (const collection of wanted.length ? ['issues', 'documents', 'projects'] : []) {
    for (const { id, data } of await records.list(accountId, collection, { ids: wanted, fields: ['title', 'name', 'status', 'source', 'outside'], tx })) {
      if (!data || hidden.has(id)) continue
      const state = String(data['status'] ?? 'document')
      const isOwn = !records.isOutside(data) && !(collection === 'documents' && unjudged.has(id))
      if (isOwn) theirs.add(id)
      known.set(id, isOwn ? { item: id, state, title: String(data['title'] ?? data['name'] ?? '') } : { item: id, state: STATES.has(state) ? state : '', title: NAME_LEFT_OUT })
    }
  }
  return { known, theirs, hidden }
}

export const isOwnNow = async (judges: Judges, tx: Queryable, accountId: AccountId, id: string): Promise<boolean> => (await ownAmong(judges, tx, accountId, [id])).theirs.has(id)

export async function outsideAmong(judges: { records: Judges['records'] & Pick<WorkspaceHandle, 'known' | 'everyId' | 'past'>; documents: Judges['documents'] }, tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const { records } = judges
  const outside = new Set<string>()
  if (!ids.length) return outside
  const projects = new Set(await records.everyId(accountId, 'projects', { tx }))
  const stored = [...new Set([...await records.known(accountId, ids, { tx }), ...ids.filter(id => projects.has(id))])]
  const { known, theirs } = await ownAmong(judges, tx, accountId, stored)
  for (const id of stored) if (known.has(id) && !theirs.has(id)) outside.add(id)
  for (const id of stored) {
    if (known.has(id)) continue
    const past: Readonly<Record<string, unknown>>[] = []
    for (const collection of ['issues', 'documents', 'projects']) past.push(...await records.past(accountId, collection, id, ['source', 'outside'], { tx }))
    if (!past.length || past.some(then => records.isOutside(then))) outside.add(id)
  }
  const issues = await records.list(accountId, 'issues', { ids: [...theirs], fields: ['document'], tx })
  if (!issues.length) return outside
  const holders = new Set(issues.map(({ id }) => id))
  const holding = (await records.list(accountId, 'documents', { fields: ['issue'], tx })).map(({ id, data }) => ({ id, of: [data?.['issue'], ...issues.flatMap(issue => (issue.data?.['document'] === id ? [issue.id] : []))].filter(issue => typeof issue === 'string' && holders.has(issue)) as string[] })).filter(({ of }) => of.length)
  const own = (await ownAmong(judges, tx, accountId, holding.map(({ id }) => id))).theirs
  for (const { id, of } of holding) if (!own.has(id)) for (const issue of of) outside.add(issue)
  return outside
}

async function deletedOwn(records: Pick<WorkspaceHandle, 'past' | 'trueSince' | 'everyId' | 'versions' | 'isOutside'>, tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const own = new Set<string>()
  for (const id of new Set(ids)) {
    const past = await records.past(accountId, 'issues', id, ['source', 'outside', 'document'], { tx })
    const last = await records.trueSince(accountId, 'issues', id, ['outside'], null, { tx })
    const hasWholePast = last !== null && past.length > 0 && past.length === last.rev - 1
    if (hasWholePast && !past.some(then => records.isOutside(then) || then['document'])) own.add(id)
  }
  if (!own.size || await records.versions(accountId, 'documents', MOST_VERSIONS + 1, { tx }) > MOST_VERSIONS) return new Set()
  for (const document of await records.everyId(accountId, 'documents', { tx })) {
    for (const { issue, copiedFor } of await records.past(accountId, 'documents', document, ['issue', 'copiedFor'], { tx })) {
      for (const id of [issue, copiedFor].flat()) own.delete(String(id))
    }
  }
  return own
}

async function ownChats({ work, ...judges }: Judges & { records: Pick<WorkspaceHandle, 'withOrigins'>; work: Pick<RunsHandle, 'givenTo' | 'cleanSessions'> }, tx: Tx, accountId: AccountId, needs: readonly Need[]): Promise<Set<Need>> {
  const sessions = needs.flatMap(need => need.behind?.chat?.session ?? [])
  if (!sessions.length) return new Set()
  const clean = await work.cleanSessions(accountId, sessions, { tx })
  if (!clean.size) return new Set()
  const own = needs.filter(need => need.behind?.chat && clean.has(need.behind.chat.session))
  const behind = own.map(behindNeed)
  const ids = [...new Set([...behind.flatMap(({ issues, documents, chat }) => [...issues, ...documents, chat?.project ?? []].flat()), ...(await work.givenTo(accountId, behind.flatMap(({ runs = [] }) => runs), { tx }))])]
  const all = await judges.records.withOrigins(accountId, ids, { tx })
  const { theirs } = await ownAmong(judges, tx, accountId, all)
  return new Set(all.every(id => theirs.has(id)) ? own : [])
}

export async function writePrompt(tx: Tx, { records, documents, work }: { records: Pick<WorkspaceHandle, 'list' | 'isOutside' | 'leganMayRead' | 'closedIssues' | 'closedDocuments' | 'closedRefs' | 'withOrigins' | 'unknownOrigin' | 'madeAgainAt' | 'past' | 'trueSince' | 'everyId' | 'versions'>; documents: Pick<DocumentsHandle, 'unjudged'>; work: Pick<RunsHandle, 'closedRuns' | 'givenTo' | 'latest' | 'cleanSessions'> }, accountId: AccountId, turn: { at: Date; zone: string | null; answering: Own[]; carried: string[]; answered?: { message: string; question: string } | null; mayRead: boolean; now: { at: Date; needs: Need[] } | null; questionPrefix: string }): Promise<{ prompt: string; usedWeb: boolean; ownOnly: boolean; behind: string[] }> {
  const answering = new Set([...turn.answering.map(said => said.id), ...turn.carried])
  const { rows: open } = await tx.query<Own>(`select 'own' as is, id, at, ${SAID_NOW} as text from bot_entries e where account_id = $1 and id = any($2) order by at, seq`, [accountId, turn.carried])
  const { rows: latest } = await tx.query<Row>(`select ${COLUMNS} from bot_entries e where account_id = $1 and not apart and ${stillRecalled('e')} order by at desc, seq desc limit ${RECENT}`, [accountId])
  const { rows: replying } = await tx.query<{ id: string; to: string }>(`select id, "to" from (select id, ${repliedTo('e', 'belongs_to')} as "to" from bot_entries e where account_id = $1 and id = any($2)) r where "to" is not null`, [accountId, [...answering]])
  const answered = replying.some(reply => reply.id === turn.answered?.message) ? null : turn.answered
  const targets = new Set(replying.map(reply => reply.to).filter(id => !answering.has(id)))
  const { rows: older } = await tx.query<Row>(`select ${COLUMNS} from bot_entries e where account_id = $1 and not apart and ${stillRecalled('e')} and id = any($2)`, [accountId, [...targets].filter(id => !latest.some(row => row.id === id))])
  const stored = [...latest, ...older]
  const isShown = turn.mayRead ? () => true : await begunHere(tx, accountId)
  const all = stored.map(row => {
    const named = [row.item_id ?? [], row.items ?? []].flat()
    return { ...row, item_id: row.item_id !== null && isShown(row.item_id) ? row.item_id : null, items: row.items?.filter(isShown) ?? null, text: row.origin === 'legan' && !named.every(isShown) ? null : row.text }
  })
  const pause = await lastPause(tx, accountId, latest, answering)
  const cards = new Set<string>()
  const listed = (turn.now?.needs ?? []).filter(need => turn.mayRead || (need.issue && isShown(need.issue)))
  const inReply = new Map(all.filter(row => turn.mayRead && (targets.has(row.id) || row.id === answered?.question) && row.author === 'legan' && row.origin !== 'outside').map(row => [row, idsIn(row.text ?? '')]))
  const wanted = [...new Set([...[...inReply.values()].flat(), ...all.flatMap(row => (row.origin === 'own' ? [] : [row.item_id, ...(row.items ?? [])])), ...listed.map(need => need.issue)].filter(id => typeof id === 'string'))]
  const written = new Map(stored.map((row, i) => [all[i]!, { at: row.at, ids: [row.item_id ?? [], row.items ?? [], row.author === 'legan' ? [...listOf(records, row.behind), ...idsIn(row.text ?? '')] : []].flat() }]))
  const isShut = await closedParts(records, accountId, [...written.values()], tx)
  const isClosed = (row: Row, id: string): boolean => {
    const one = written.get(row)
    return !one || isShut(one, id)
  }
  const { known, theirs, hidden } = await ownAmong({ records, documents }, tx, accountId, wanted)
  for (const { is_mail: isMail, item_id: id } of all) {
    const card = isMail && id !== null && !theirs.has(id) && known.get(id)
    if (card) known.set(id, { ...card, title: `a mail, ${NAME_LEFT_OUT}` })
  }
  const deleted = await deletedOwn(records, tx, accountId, all.flatMap(row => (row.author === 'legan' && row.origin === 'legan' && row.own_only && row.item_id !== null && !known.has(row.item_id) && !hidden.has(row.item_id) ? [row.item_id] : [])))
  const issues = turn.mayRead && known.size ? (await records.list(accountId, 'issues', { fields: ['document', 'importedPrivate', 'project'], tx })).flatMap(({ id, data }) => (data && records.leganMayRead(data) ? [{ id, document: data['document'] as string | undefined }] : [])) : []
  const shownIssues = issues.filter(({ id }) => known.has(id))
  const pointed = new Set(shownIssues.map(issue => issue.document))
  const linked = issues.length ? (await records.list(accountId, 'documents', { fields: ['issue'], tx })).filter(({ id, data }) => known.has(id) || pointed.has(id) || known.has(String(data?.['issue']))).map(({ id }) => id) : []
  const readable = await readableDocuments({ records, documents }, tx, accountId, linked, { fields: LINK_FIELDS, tx })
  const alsoTold = new Map<string, string[]>()
  const strange = new Set(readable.flatMap(({ doc, outside }) => (outside ? [doc.id] : [])))
  const links = createLinkIndex(readable, issues)
  for (const issue of shownIssues) {
    const has = links.documentsOf(issue)
    known.set(issue.id, { ...known.get(issue.id)!, documents: has.documents?.map(one => (strange.has(one.id) ? { id: one.id, kind: one.kind === 'deck' ? 'deck' : 'document', title: NAME_LEFT_OUT } : one)) })
    alsoTold.set(issue.id, has.given)
  }
  for (const { doc } of readable) {
    const issue = known.has(doc.id) && links.issueOf(doc)
    if (!issue) continue
    known.set(doc.id, { ...known.get(doc.id)!, issue })
    alsoTold.set(doc.id, [issue])
  }
  const notices = turn.mayRead ? all.flatMap(row => (row.notice && row.item_id ? [row.item_id] : [])) : []
  const later = notices.length ? await work.latest(accountId, { tx }) : []
  const isOver = (row: Row): boolean => later.some(run => run.issueId === row.item_id && new Date(run.createdAt) > row.at)
  const madeAgain = await records.madeAgainAt(accountId, notices, { tx })
  const mayShow = (row: Row) => !written.get(row)?.ids.some(id => isClosed(row, id))
  const isNeedClosed = await closedAmong(records, work, accountId, listed.filter(need => !need.hidden).map(behindNeed), tx)
  const visibleNeeds = listed.map(need => (need.hidden || isNeedClosed(behindNeed(need)) || (typeof need.issue === 'string' && !known.has(need.issue)) ? { ...need, title: '', key: null, step: '', issue: null, hidden: true as const } : need))
  const namedChats = await ownChats({ records, documents, work }, tx, accountId, visibleNeeds.filter(need => !need.hidden && need.issue === null))
  const needs = visibleNeeds.map(need => {
    if (need.hidden || namedChats.has(need) || (typeof need.issue === 'string' && theirs.has(need.issue))) return need
    if (typeof need.issue === 'string') return { ...need, unnamed: true, title: '', key: need.issue, place: '', step: STEPS[need.reason] }
    return { ...need, unnamed: true, title: '', place: '', step: need.reason === 'working' ? 'working' : need.step }
  })
  const namedIn = (row: Row, items: readonly string[]): Past => ({ is: 'named', at: row.at, work: items.filter(id => !isClosed(row, id)).map(id => known.get(id) ?? { item: id, gone: true }) })
  const judged = (row: Row): { past: Past | null; own: boolean } => {
    if (row.origin !== 'outside') {
      if (!row.text || (row.author === 'legan' && !mayShow(row))) return { past: null, own: true }
      if (row.author === 'person') return { past: { is: 'own', id: row.id, at: row.at, text: row.text }, own: row.origin === 'own' }
      if (row.item_id !== null && !theirs.has(row.item_id) && !deleted.has(row.item_id)) return { past: namedIn(row, [row.item_id]), own: true }
      const spokenOf = [...new Set(inReply.has(row) ? [row.item_id, ...inReply.get(row)!] : [])].flatMap(id => (id === null ? [] : known.get(id) ?? []))
      return { past: { is: 'legan', at: row.at, text: row.text, work: spokenOf }, own: row.item_id === null ? row.own_only === true : row.own_only !== false }
    }
    if (row.items) return { past: namedIn(row, row.items), own: true }
    if (!row.item_id) return { past: null, own: true }
    const card = isClosed(row, row.item_id) ? undefined : known.get(row.item_id)
    const isNotice = turn.mayRead && row.notice && !((madeAgain.get(row.item_id) ?? row.at) > row.at) && (row.notice === 'due' || !isOver(row))
    return card ? { past: { is: 'card', at: row.at, ...card, ...(isNotice && { notice: row.notice! }) }, own: true } : { past: null, own: true }
  }
  const shownNeeds = needs.filter(need => !need.hidden).map(behindNeed)
  const behind = new Set([...shownNeeds.flatMap(need => [...need.issues, ...need.documents]), ...(await work.givenTo(accountId, shownNeeds.flatMap(({ runs = [] }) => runs), { tx }))])
  const madeOf = (row: Row, past: RepliedTo): string[] => {
    const items = past.is === 'named' ? past.work.map(one => one.item) : past.is === 'card' ? [past.item] : past.is === 'legan' ? (past.work ?? []).map(card => card.item) : []
    return [...(past.is === 'legan' || (past.is === 'named' && row.origin === 'legan') ? listOf(records, row.behind) : []), ...items.filter(id => known.has(id)).flatMap(id => [id, ...(alsoTold.get(id) ?? [])])]
  }
  const recent: Past[] = []
  const rowOf = new Map<RepliedTo, Row>()
  const shown = new Map<string, Past>()
  let allOwn = true
  let isShortened = false
  for (const row of all) {
    if (answering.has(row.id)) continue
    const isRepliedTo = targets.has(row.id)
    if (!isRepliedTo && row.origin === 'outside' && !row.items && row.item_id) {
      if (cards.has(row.item_id) || cards.size === CARDS) continue
      cards.add(row.item_id)
    }
    const { past, own } = judged(row)
    if (!own && !isRepliedTo && pause && row.at <= pause) {
      isShortened = true
      continue
    }
    allOwn &&= own
    if (!past) continue
    rowOf.set(past, row)
    if (isRepliedTo) shown.set(row.id, past)
    else recent.push(past)
  }
  const asks = (row: Row): boolean => row.notice === 'needs_you' || (row.origin === 'outside' && row.item_id !== null && listed.some(need => need.reason === 'waiting' && need.issue === row.item_id))
  const newest = all.find(row => row.author === 'legan' && (asks(row) || (!row.notice && (row.origin !== 'outside' || row.items))))
  const newestLeftOut = newest !== undefined && (asks(newest) || ![...rowOf.values()].includes(newest))
  const replies = new Map(replying.map(({ id, to }): [string, RepliedTo] => [id, answering.has(to) ? { is: 'message', id: to } : shown.get(to) ?? { is: 'left out' }]))
  const { rowCount: strangeFacts } = await tx.query("select 1 from bot_facts f join bot_entries e on e.id = f.entry_id where f.account_id = $1 and (e.author <> 'person' or e.origin <> 'own') limit 1", [accountId])
  const { rowCount: ownWords } = await tx.query("select 1 from bot_entries where account_id = $1 and id = any($2) and author = 'person' and origin = 'own'", [accountId, [...answering]])
  const question = answered && recent.find(past => rowOf.get(past)?.id === answered.question)
  const answers = answered && question ? { message: answered.message, question } : null
  const { prompt, shown: seen } = buildTurnPrompt({ ...turn, now: turn.now && { ...turn.now, needs }, open, replies, answers, recent: recent.toReversed(), newestLeftOut, isShortened, found: [], facts: (await factsOf(tx, accountId)).map(fact => noteIn(fact.text)) }, mark)
  for (const past of seen) for (const id of madeOf(rowOf.get(past)!, past)) behind.add(id)
  return {
    behind: await records.withOrigins(accountId, [...behind], { tx }),
    prompt,
    usedWeb: seen.some(past => past.is === 'legan' && rowOf.get(past)?.used_web === true),
    ownOnly: answering.size > 0 && ownWords === answering.size && allOwn && !strangeFacts,
  }
}
