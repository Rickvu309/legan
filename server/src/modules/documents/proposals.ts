import type { ProposalDecision, ProposedIssue } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import { fieldsOf, listIn, plain } from './checks.ts'
import { behindThen, type Behind } from './origins.ts'
import { notFound, type Store, type WroteOutside } from './store.ts'
import { PROPOSAL_SOURCE, versionRecordId } from './versions.ts'
import { openTeam } from './visibility.ts'

export const MAX_PROPOSALS = 10

const CHARS = { title: 120, description: 1_000, owner: 100, date: 100 } as const
const NUMBERS_TRIED = 20

export type ProposalAnswer = 'accept' | 'decline' | 'reopen'

export function readProposals(bytes: Uint8Array | null): ProposedIssue[] | null {
  const kept = (listIn(bytes, 'issues') ?? []).flatMap(value => {
    const given = fieldsOf(value)
    const title = plain(given['title'], CHARS.title)
    return title ? [{ title, description: plain(given['description'], CHARS.description), owner: plain(given['owner'], CHARS.owner), date: plain(given['date'], CHARS.date) }] : []
  })
  return kept.length ? kept.slice(0, MAX_PROPOSALS).map((proposal, i) => ({ id: `p${i + 1}`, ...proposal, decision: null })) : null
}

function descriptionOf({ description, owner, date }: ProposedIssue): string {
  const named = [owner && `Owner in the notes: ${owner}`, date && `Date in the notes: ${date}`].filter(Boolean).join('\n')
  return [description, named].filter(Boolean).join('\n\n')
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

type Accepted = { proposal: ProposedIssue; person: string; from: string | null; behind: string[]; key: string; outside: boolean }

export type Proposals = {
  answer(reader: Reader, documentId: string, n: number, proposalId: string, given: { decision: ProposalAnswer; person: string }): Promise<ProposedIssue>
}

export function createProposals({ db, clock }: Pick<Platform, 'db' | 'clock'>, store: Store, records: WorkspaceHandle, runs: Pick<RunsHandle, 'get' | 'issueOf'>, wroteOutside: WroteOutside, behindRun: Behind, accounts: IdentityHandle): Proposals {
  const freeNumber = async (tx: Tx, accountId: AccountId, key: string): Promise<number> => {
    const used = (await records.everyId(accountId, 'issues', { tx })).flatMap(id => {
      const match = /^(.+)-(\d+)$/.exec(id)
      return match?.[1] === key ? [Number(match[2])] : []
    })
    return used.filter(number => Number.isSafeInteger(number + 1)).reduce((most, number) => Math.max(most, number), 0) + 1
  }

  const ruleOf = async (tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<{ isPrivate: boolean; isClosed: boolean }> => {
    const origins = await records.withOrigins(accountId, ids, { tx })
    const at = clock.now()
    const isClosed = (await records.closedRefs(accountId, origins.map(id => ({ id, at })), { tx })).length > 0
    const issues = await records.list<string>(accountId, 'issues', { tx, ids: origins, fields: ['importedPrivate'] })
    const last = issues.map(issue => issue.data)
    for (const id of origins.filter(one => !issues.some(issue => issue.id === one))) last.push((await records.past(accountId, 'issues', id, ['importedPrivate'], { tx, lastOnly: true })).at(-1) ?? null)
    return { isClosed, isPrivate: isClosed || last.some(data => !!data?.['importedPrivate']) }
  }

  const createIssue = async (tx: Tx, reader: Reader, alone: boolean, { proposal, person, from, behind, key, outside }: Accepted): Promise<string> => {
    const accountId = reader.workspace
    const source = from && (await records.issue(accountId, from, { tx }))
    if (!source || (!alone && !(await records.openIssues(tx, reader, [source.id])).has(source.id))) throw new HttpError(409, 'source_gone', 'The issue these notes belong to was deleted. Create the new issue yourself.')
    const team = source.team ? await records.get<string>(accountId, 'teams', source.team, { tx }) : null
    const project = source.project ? await records.get(accountId, 'projects', source.project, { tx }) : null
    if (source.team && !openTeam(team)) throw new HttpError(409, 'team_closed', `You can’t create issues in the team of ${from}. Move ${from} to another team, then accept again.`)
    const { isPrivate, isClosed } = await ruleOf(tx, accountId, [...behind, source.id])
    const place = {
      team: source.team,
      project: project?.data && !project.deleted && !isClosed ? source.project : null,
      ...(isPrivate && { importedPrivate: true as const }),
    }
    if (!await records.canReadProposedIssue(tx, reader, place)) throw new HttpError(409, 'proposal_unavailable', 'Legan can’t create this issue for you. Create it yourself.')
    const prefix = text(team?.data?.['key']) ?? 'ISS'
    const first = await freeNumber(tx, accountId, prefix)
    const at = clock.now().toISOString()
    for (let tried = 0; tried < NUMBERS_TRIED && Number.isSafeInteger(first + tried); tried++) {
      const id = `${prefix}-${first + tried}`
      const made = await records.createIssue(accountId, PROPOSAL_SOURCE.origin, {
        mutationId: `${PROPOSAL_SOURCE.mutation}${key}:${id}`,
        id,
        issue: {
          ...place, title: proposal.title, description: descriptionOf(proposal), status: text(team?.data?.['defaultStatus']) ?? 'backlog', priority: 'none',
          assignee: null, creator: person, labels: [], due: null, dueFull: null, dueSort: null, dueDate: null,
          parent: null, subscribed: true, createdAt: at, outside,
        },
      }, { tx })
      if (made.status !== 'applied') continue
      await records.addActivity(accountId, PROPOSAL_SOURCE.origin, {
        mutationId: `${PROPOSAL_SOURCE.mutation}${key}:activity`,
        id: `${PROPOSAL_SOURCE.activity}${key}`,
        entry: { issue: id, kind: 'event', who: person, text: `created the issue from a proposal in ${from}`, at, attach: [] },
      }, { tx })
      return id
    }
    throw new HttpError(409, 'no_free_number', `No free issue number is left for ${prefix}. Create the issue yourself.`)
  }

  return {
    async answer(reader, documentId, n, proposalId, { decision: answer, person: given }) {
      const accountId = reader.workspace
      const origin = await store.versions.origin(db, accountId, documentId, n)
      if (!origin?.run) throw notFound()
      const run = await runs.get(accountId, origin.run as RunId)
      const made = answer === 'accept' ? await behindRun(accountId, origin.run) : []
      const outside = answer === 'accept' && (origin.outside ?? (await wroteOutside(accountId, origin.run)))
      return store.writing(reader, documentId, async tx => {
        const member = await accounts.membershipIn(tx, reader)
        const alone = member?.sole === true && member.role === 'Owner'
        const person = alone ? given : records.storedPerson(reader)
        const doc = await store.read(accountId, documentId, { tx })
        const kept = doc && (await store.versions.proposals(tx, accountId, documentId, n))
        const proposal = kept?.find(item => item.id === proposalId)
        if (!doc || !kept || !proposal) throw notFound()
        if (!alone && proposal.decision?.kind === 'accepted' && !(await records.openIssues(tx, reader, [proposal.decision.issue])).has(proposal.decision.issue)) throw notFound()
        const next = async (): Promise<ProposalDecision | null> => {
          if (answer === 'reopen') return proposal.decision?.kind === 'declined' ? null : proposal.decision
          if (proposal.decision) return proposal.decision
          if (answer === 'decline') return { kind: 'declined' }
          const from = run && (await runs.issueOf(accountId, run, { tx }))
          const behind = [...made, ...(await behindThen(records, accountId, documentId, origin.rev, tx)), documentId]
          return { kind: 'accepted', issue: await createIssue(tx, reader, alone, { proposal, person, from, behind, key: `${versionRecordId(documentId, n)}:${proposalId}`, outside }) }
        }
        const decided: ProposedIssue = { ...proposal, decision: await next() }
        if (decided.decision !== proposal.decision) await store.versions.decide(tx, accountId, documentId, n, kept.map(item => (item.id === proposalId ? decided : item)))
        return decided
      })
    },
  }
}
