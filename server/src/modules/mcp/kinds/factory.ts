import { cut, HttpError, parseId, ToolRefused, type FileId, type Tx } from '../../../platform/index.ts'
import type { Block, ChangedFile, Criterion, Doc } from '../../../../../shared/index.ts'
import { fitted } from '../answers.ts'
import { linksIn, shown as shownIn } from '../links.ts'
import type { Named, Scope } from '../scope.ts'
import type { Shown, Span } from '../served.ts'
import type { Actor, Found, Kinds, Parts, RecordKind } from '../types.ts'
import { leftOut, NO_CASES } from './cases.ts'
import { fenced, holdFact, lineOf, rerunFacts, type Fact } from './facts.ts'
import { createNames, type Names } from './names.ts'
import { linkPart, pieceOf, textIn, type Part, type Piece, type Whole } from './pieces.ts'

export const PLACES = { requirement: 'requirements', blueprint: 'blueprints', work_order: 'workOrders', attempt: 'workAttempts', review: 'workReviews', delivery: 'workDeliveries' } as const

type Kind = keyof typeof PLACES
type Link = { part: string; kind: Kind; id: string; fact?: string }
type About = { tx: Tx; scope: Scope; actor: Actor; projects: Names }
type Loaded = { title: string; status: string; rev: number; project: string; outside: boolean; facts: Whole['facts']; body?: Block[]; parts: Part[]; links: Link[]; sent?: Omit<Shown, keyof Span>; patch?: string | null; left?: string | null }

export const NAMES: Record<Kind, RegExp> = {
  requirement: /^(?:REQ-\d+|rqm_\w+)$/i,
  blueprint: /^(?:BP-\d+|bpr_\w+)$/i,
  work_order: /^(?:WO-\d+|wor_\w+)$/i,
  attempt: /^(?:WO-\d+|wor_\w+):\d+$/i,
  review: /^rvw_\w+$/,
  delivery: /^dlv_\w+$/,
}
const TEST_CASE = /^(?:TC-\d+|tcs_\w+)$/i
const PATCH_FROM = /^patch\.(\d+)\.(\w+)$/
const PATCH_PAGE = 16_000
const PATCH_ROOM = 17_000
const KEPT_MS = 60_000
const MOVED = 'This change is another one now, or it has no such page. Read it again from the start.'
const GONE = 'Legan can’t open the text of this change now. Try again later.'

const LINKED = 'A part of this text names a record that is gone or not open to this connection, so that part was left out.'
const HELD_ORDER = leftOut('the text, the acceptance criteria and what is out of scope')
const HELD_ATTEMPT = leftOut('the question, the summary, the error, the criteria and the change')
const HELD_REVIEW = leftOut('the note and the criteria')

const isClosed = (error: unknown): error is HttpError => error instanceof HttpError && (error.status === 403 || error.status === 404)

const said = (part: string, text: string | null | undefined, outside = true, line = `${part[0]?.toUpperCase()}${part.slice(1).replaceAll('_', ' ')}`): Part[] => (text?.trim() ? [{ key: part, line, text, outside, data: { part } }] : [])

const criteriaParts = (criteria: readonly Criterion[], isOutside: (text: string) => boolean, judged: readonly { id: string; verdict: string; note?: string }[] = [], byAgent = false): Part[] => criteria.map(({ id, text }, at) => {
  const verdict = judged.find(one => one.id === id)
  const outside = isOutside(text) || (byAgent && !!verdict?.note)
  return { key: `criterion ${at + 1}`, line: lineOf(`Criterion ${at + 1}`, verdict && { own: verdict.verdict }), text: [text, verdict?.note && `Note: ${verdict.note}`, `Id: ${id}`].filter(Boolean).join('\n'), outside, data: { part: 'criterion', n: at + 1, ...(verdict && { verdict: verdict.verdict }) } }
})

const fileLine = ({ path, from, change, added, removed }: ChangedFile): string => `${change} ${from ? `${from} -> ` : ''}${path}${added === null || removed === null ? '' : ` +${added} -${removed}`}`

const datesOf = ({ startedAt, endedAt }: { startedAt: string; endedAt: string | null }) => ({ started: startedAt, ...(endedAt && { ended: endedAt }) })

function pagesOf(patch: string): string[] {
  const pages: string[] = []
  for (let at = 0; at < patch.length; at += pages.at(-1)!.length) pages.push(cut(fitted(patch.slice(at, at + PATCH_ROOM), PATCH_ROOM), PATCH_PAGE))
  return pages.length ? pages : ['']
}

const nameOf = ([collection, id]: ReturnType<typeof linksIn>[number]): string => `${collection} ${id}`

async function withOpenLinks(scope: Scope, body: Block[]): Promise<{ body: Block[]; isWhole: boolean }> {
  const links = linksIn('documents', { body })
  const open = new Set((await scope.keep(links, ([collection, id]): Named => ({ [collection]: [id] }))).map(nameOf))
  if (links.every(link => open.has(nameOf(link)))) return { body, isWhole: true }
  const { data } = shownIn({ collection: 'documents', id: '', rev: 0, deleted: false, data: { body } as Doc }, link => open.has(nameOf(link)))
  return { body: data.body ?? [], isWhole: false }
}

async function shownIds(scope: Scope, rows: readonly { id: string; key: string }[]): Promise<(row: { id: string; key: string }) => string> {
  const taken = new Set((await scope.keep(rows, ({ key }) => ({ issues: [key] }))).map(({ key }) => key))
  return ({ id, key }) => (taken.has(key) ? id : key)
}

const isUnreadable = (error: unknown): error is HttpError => error instanceof HttpError && error.code === 'unreadable'

const archivedFact = (at: string | null | undefined): Record<string, Fact> => (at ? { archived: at } : {})

const pinned = (part: 'blueprint' | 'requirement', pin: { id: string; revision: number }): Link => ({ part, kind: part, id: pin.id, fact: `revision ${pin.revision}` })

export const factoryKinds: Kinds = ({ platform: { db }, records, files, documents, factory: { read: reads }, served }: Pick<Parts, 'platform' | 'records' | 'files' | 'documents' | 'factory' | 'served'>) => {
  const { openProjects, filterFor } = createNames(records)
  let split: { id: FileId; pages: readonly string[]; characters: number } | null = null

  async function openIn<T extends { id: string }>(scope: Scope, kind: Kind, rows: readonly T[]): Promise<T[]> {
    return scope.keep(rows, ({ id }): Named => ({ [PLACES[kind]]: [id] }))
  }

  const finder = (kind: Kind): RecordKind['find'] => async (asked, actor) => async (scope, tx) => {
    let rows: Awaited<ReturnType<typeof reads.list>>
    try {
      rows = await reads.list(tx, actor, kind)
    } catch (error) {
      if (isClosed(error) && asked.kind !== kind) return []
      throw error
    }
    const projects = await openProjects(tx, scope)
    const isAsked = await filterFor(tx, scope, asked, projects)
    const matched = rows.filter(row => (asked.archived || !row.isArchived) && isAsked({ ...row, id: row.key, texts: [row.id, ...row.also] }))
    const kept = await openIn(scope, kind, matched)
    const shownId = await shownIds(scope, kept)
    const changed = await records.lastChanges(tx, scope.grant.workspace, PLACES[kind], kept.map(({ id }) => id))
    return kept.flatMap((row): Found[] => {
      const last = changed.get(row.id)
      if (!last || (asked.changedSince && last.at < asked.changedSince)) return []
      return [{ kind, id: shownId(row), title: row.title, status: row.status, project: projects.has(row.project) ? row.project : null, changedAt: last.at.toISOString(), change: last.seq, rev: row.rev, outside: row.outside, facts: { record: { own: row.id }, ...(row.isArchived && { archived: { own: 'yes' } }) } }]
    })
  }

  async function linkParts({ tx, scope, actor }: About, links: readonly Link[]): Promise<Part[]> {
    const rows = new Map<string, Awaited<ReturnType<typeof reads.list>>[number] & { shown: string }>()
    for (const kind of new Set(links.map(link => link.kind))) {
      const ids = [...new Set(links.flatMap(link => (link.kind === kind ? [link.id] : [])))]
      const open = await openIn(scope, kind, await reads.list(tx, actor, kind, ids))
      const shownId = await shownIds(scope, open)
      for (const row of open) rows.set(`${kind} ${row.id}`, { ...row, shown: shownId(row) })
    }
    return links.flatMap(({ part, kind, id, fact }) => {
      const row = rows.get(`${kind} ${id}`)
      return row ? [linkPart(part, { id: row.shown, status: fact ?? row.status, title: row.title, outside: row.outside })] : []
    })
  }

  const specLinks = (kind: Kind, data: { parent?: string | null; requirements?: unknown }): Link[] => [
    ...(data.parent ? [{ part: 'parent', kind, id: data.parent }] : []),
    ...(Array.isArray(data.requirements) ? data.requirements.map(id => ({ part: 'requirement', kind: 'requirement' as const, id: String(id) })) : []),
  ]

  const loads: Record<Kind, (about: About, id: string) => Promise<Loaded | null>> = {
    async requirement({ tx, actor }, id) {
      const found = await reads.requirement(tx, actor, id)
      if (!found) return null
      const { data, rev, words, mark, textMark, outside } = found
      return { title: data.title, status: words, rev, project: data.project, outside, facts: { mark: { own: mark }, ...archivedFact(data.archivedAt), test_cases: { own: NO_CASES } }, body: data.body, parts: criteriaParts(data.criteria ?? [], () => outside), links: specLinks('requirement', { parent: data.parent }), sent: { what: 'text', record: id, version: textMark } }
    },

    async blueprint({ tx, actor }, id) {
      const found = await reads.blueprint(tx, actor, id)
      if (!found) return null
      const { data, rev, words, mark, textMark, outside } = found
      return { title: data.title, status: words, rev, project: data.project, outside, facts: { mark: { own: mark }, ...archivedFact(data.archivedAt) }, body: data.body, parts: [], links: specLinks('blueprint', data), sent: { what: 'text', record: id, version: textMark } }
    },

    async work_order({ tx, actor, scope }, id) {
      const found = await reads.orderDetails(tx, actor, id, async orders => new Set((await openIn(scope, 'work_order', orders.map(one => ({ id: one })))).map(one => one.id)))
      if (!found) return null
      const { order, rev, mark, textMark, cannotStart, outside, hasSteps } = found
      return {
        title: order.title, status: order.stage, rev, project: order.project, outside, ...(hasSteps ? { left: HELD_ORDER } : { body: order.body }),
        facts: { mark: { own: mark }, repository: outside || !order.repository ? order.repository : { own: order.repository }, attempts: order.attempts, ...(cannotStart && { cannot_start: { own: cannotStart } }), ...archivedFact(order.archivedAt), test_cases: { own: NO_CASES } },
        parts: hasSteps ? [] : [...criteriaParts(order.criteria ?? [], () => outside), ...said('out_of_scope', order.outOfScope, outside)],
        links: [
          ...(order.pins ? [pinned('blueprint', order.pins.blueprint), ...order.pins.requirements.map(pin => pinned('requirement', pin))] : []),
          ...specLinks('work_order', { parent: order.parent ?? null }),
          ...(order.blockedBy ?? []).map((one): Link => ({ part: 'blocker', kind: 'work_order', id: one })),
          ...(order.latestAttempt ? [{ part: 'latest attempt', kind: 'attempt' as const, id: order.latestAttempt }] : []),
          ...(order.acceptedAttempt ? [{ part: 'accepted attempt', kind: 'attempt' as const, id: order.acceptedAttempt }] : []),
          ...(order.latestDelivery ? [{ part: 'latest delivery', kind: 'delivery' as const, id: order.latestDelivery }] : []),
        ],
        sent: { what: 'text', record: id, version: textMark },
      }
    },

    async attempt({ tx, actor }, id) {
      const found = await reads.attempt(tx, actor, id)
      if (!found) return null
      const { attempt, rev, checks, gaps, verdicts, question, results, hasSteps, own, isJudgedByAgent } = found
      const { evidence } = attempt
      return {
        title: attempt.title, status: attempt.state, rev, project: attempt.project, outside: !own.has(attempt.title), left: hasSteps ? HELD_ATTEMPT : null,
        facts: {
          agent: { own: attempt.target.agent }, ...(attempt.target.model && { model: attempt.target.model }), ...datesOf(attempt), ...(attempt.reason && { reason: attempt.reason }), ...holdFact(attempt), ...rerunFacts(attempt),
          ...(evidence && { repository: evidence.repository, branch: evidence.branch, base: evidence.base, commit: evidence.head, checked_again: evidence.again?.at ?? null }), test_cases: { own: NO_CASES },
        },
        parts: [
          ...(hasSteps ? [] : [...said('question', question), ...said('summary', attempt.summary), ...said('error', attempt.error), ...(attempt.press?.state === 'failed' ? said('checks_again_error', attempt.press.error) : [])]),
          ...checks.map(({ name, status, exitCode, reason }, n) => ({ key: `check ${n + 1}`, line: lineOf(`Check ${n + 1}`, { own: status.replaceAll('_', ' ') }, exitCode === null ? null : { own: `exit code ${exitCode}` }), text: [name, reason].filter(Boolean).join('\n'), outside: true, data: { part: 'check', n: n + 1, status, exitCode } })),
          ...gaps.filter(({ gap }) => !hasSteps || gap.kind !== 'criterion').map(({ gap, words }, n) => ({ key: `gap ${n + 1}`, line: `Not proved ${n + 1}`, text: words, outside: true, data: { part: 'not_proved', kind: gap.kind } })),
          ...(hasSteps ? [] : criteriaParts(attempt.criteria, text => !own.has(text), verdicts, isJudgedByAgent)),
          ...said('files', evidence?.files.map(fileLine).join('\n'), true, 'Changed files'),
        ],
        links: [{ part: 'work order', kind: 'work_order', id: attempt.order }, ...(attempt.review ? [{ part: 'review', kind: 'review' as const, id: attempt.review }] : [])],
        sent: { what: 'results', record: id, version: results }, patch: hasSteps ? null : evidence?.patch ?? null,
      }
    },

    async review({ tx, actor }, id) {
      const found = await reads.review(tx, actor, id)
      if (!found) return null
      const { review, attempt, rev, gaps, hasSteps, own } = found
      return {
        title: attempt.title, status: review.decision, rev, project: '', outside: !own.has(attempt.title), left: hasSteps ? HELD_REVIEW : null, facts: { number: review.n, at: review.at, by: { own: review.agent ? 'an agent of the person' : 'the person' } },
        parts: [
          ...(hasSteps ? [] : [...said('note', review.note, !!review.agent), ...criteriaParts(attempt.criteria, text => !own.has(text), review.criteria, !!review.agent)]),
          ...gaps.filter(({ gap }) => !hasSteps || gap.kind !== 'criterion').map(({ gap, words }, n) => ({ key: `gap ${n + 1}`, line: `Not proved ${n + 1}`, text: words, outside: true, data: { part: 'not_proved', kind: gap.kind } })),
        ],
        links: [{ part: 'work order', kind: 'work_order', id: review.order }, { part: 'attempt', kind: 'attempt', id: review.attempt }],
      }
    },

    async delivery({ tx, actor }, id) {
      const found = await reads.delivery(tx, actor, id)
      if (!found) return null
      const { delivery, rev, order } = found
      const { pullRequest } = delivery
      return {
        title: pullRequest?.title ?? order, status: delivery.state, rev, project: '', outside: !!pullRequest,
        facts: {
          number: delivery.n, pull_request: pullRequest?.url ?? null, ...(pullRequest && { pull_request_state: { own: pullRequest.state }, seen: pullRequest.seenAt }),
          repository: delivery.repository, branch: delivery.branch, commit: delivery.head, ...datesOf(delivery), ...(delivery.reason && { reason: delivery.reason }),
        },
        parts: said('error', delivery.error),
        links: [{ part: 'work order', kind: 'work_order', id: delivery.order }, { part: 'attempt', kind: 'attempt', id: delivery.attempt }],
      }
    },
  }

  async function pagesIn(workspace: Actor['workspace'], id: FileId): Promise<NonNullable<typeof split>> {
    if (split?.id === id) return split
    const found = await files.open(workspace, id)
    if (!found) throw new ToolRefused(GONE)
    const chunks: Buffer[] = []
    for await (const chunk of found.stream) chunks.push(chunk as Buffer)
    const text = Buffer.concat(chunks).toString('utf8')
    const made = { id, pages: pagesOf(text), characters: text.length }
    split = made
    setTimeout(() => {
      if (split === made) split = null
    }, KEPT_MS).unref()
    return made
  }

  async function patchPage(actor: Actor, asked: string, id: string, { rev, patch }: Pick<Loaded, 'rev' | 'patch'>, from: string): Promise<Piece> {
    const [, n, file] = PATCH_FROM.exec(from) ?? []
    const fileId = patch ? parseId('file', patch) : null
    if (!fileId || fileId !== file) throw new ToolRefused(MOVED)
    const { pages, characters } = await pagesIn(actor.workspace, fileId)
    const page = Number(n)
    const text = pages[page - 1]
    if (text === undefined) throw new ToolRefused(MOVED)
    const next = page < pages.length ? `patch.${page + 1}.${fileId}` : null
    const span: Shown = { what: 'patch', record: id, version: fileId, sign: String(pages.length), starts: page - 1, ends: page, total: pages.length }
    return {
      rev, outside: true,
      text: [`Change of ${asked}, page ${page} of ${pages.length}, ${characters} characters in all`, fenced(text, true), next && `There is more. Read ${asked} again with from ${JSON.stringify(next)}.`].filter(Boolean).join('\n\n'),
      data: { page, pages: pages.length, characters, text, ...(next && { from: next }) },
      served: () => served.note(actor, [span]),
    }
  }

  const reader = (kind: Kind): NonNullable<RecordKind['read']> => async (asked, call, from) => {
    if (!NAMES[kind].test(asked)) return null
    const { actor } = call
    const load = async (tx: Tx) => {
      const scope = await call.scopeIn(tx)
      const id = await reads.idOf(tx, actor, kind, asked)
      if (!id || !(await openIn(scope, kind, [{ id }])).length) return null
      const about = { tx, scope, actor, projects: await openProjects(tx, scope) }
      const loaded = await loads[kind](about, id)
      return loaded && { id, loaded, text: await withOpenLinks(scope, loaded.body ?? []), links: await linkParts(about, loaded.links), project: about.projects.get(loaded.project) }
    }
    let found: Awaited<ReturnType<typeof load>>
    try {
      found = await db.tx(load)
    } catch (error) {
      if (!isClosed(error) && !isUnreadable(error)) throw error
      return error.status === 404 ? null : { rev: null, outside: false, text: `${asked}: ${error.message}`, data: { refused: error.message } }
    }
    if (!found) return null
    const { id, loaded, text, links, project } = found
    if (loaded.patch && from?.startsWith('patch.')) return patchPage(actor, asked, id, loaded, from)
    const { made: [body = ''], note } = await textIn(async () => (text.body.length ? documents.markdown(actor.workspace, [text.body]) : ['']), [''])
    const notes = [loaded.left, note, !text.isWhole && LINKED].filter(Boolean).join(' ')
    const first = loaded.patch && parseId('file', loaded.patch) ? `patch.1.${loaded.patch}` : null
    const { sent, outside } = loaded
    const change = loaded.left ? 'left out' : first ? `Read ${asked} with from ${JSON.stringify(first)}` : 'none'
    return pieceOf({
      kind, id: asked, title: loaded.title, status: loaded.status, rev: loaded.rev, outside,
      facts: { record: { own: id }, ...(project && { project }), ...loaded.facts, ...(notes && { note: { own: notes } }), ...(kind === 'attempt' && { change: { own: change } }) },
      parts: [...said('text', body, outside), ...loaded.parts, ...links],
      ...(sent && !notes && { served: span => served.note(actor, [{ ...sent, ...span }]) }),
    }, from)
  }

  const cases: RecordKind = {
    kind: 'test_case', app: 'factory',
    read: async id => (TEST_CASE.test(id) ? { rev: null, outside: false, text: `${id}: ${NO_CASES}`, data: { refused: NO_CASES } } : null),
  }

  return [...(Object.keys(PLACES) as Kind[]).map((kind): RecordKind => ({ kind, app: 'factory', find: finder(kind), read: reader(kind) })), cases]
}
