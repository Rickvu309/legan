import type { ActivityAttachment, ActivityItem } from '../../../../shared/index.ts'
import type { actions } from '../../shell/actions.ts'
import { readableDocuments } from './access.ts'
import { outcomeOf, resultLine, type ResultItem } from './resultCard.ts'
import { WORKING_FILES } from './resultDraft.ts'
import { runDocuments } from './sessionDocuments.ts'

type ResultsOf = NonNullable<typeof actions.resultsOf>

export type IssueResult = ReturnType<ResultsOf>[number]

type Finished = ActivityItem & { run: string; at: string }

const finished = (entry: ActivityItem): entry is Finished => entry.kind === 'comment' && entry.who === 'legan' && !!entry.run && !!entry.at

function filesIn(entry: Finished): { key: string; id: string; name: string }[] {
  return (entry.attach ?? [])
    .filter((file): file is Exclude<ActivityAttachment, string> => typeof file === 'object' && !!file.fileId)
    .map(file => ({ id: file.fileId, name: file.name, path: 'path' in file && file.path || file.name }))
    .filter(file => !WORKING_FILES.has(file.path))
    .map(({ id, name, path }) => ({ key: `file:${entry.session}:${path}`, id, name }))
}

const saysOf = ({ id, title, kind, n, unchecked }: ResultItem, kept: boolean): string[] =>
  resultLine({ id, title, kind, unchecked, ...(kept && { n, applied: false }) }, { changes: null, restorer: null }).slice(1)

export const issueResults: ResultsOf = (issues, { activity, documents, documentVersions, session }) => {
  const entries = issues.flatMap(issue => (activity[issue] ?? []).filter(finished)).sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
  const named = new Set(entries.map(entry => entry.document))
  const docs = new Map(readableDocuments(documents.filter(doc => named.has(doc.id) && !doc.sample), session.me).map(doc => [doc.id, doc]))
  const byRun = runDocuments([...docs.values()], (documentVersions ?? []).filter(version => docs.has(version.document)))
  const latest = new Map<string, IssueResult>()
  for (const entry of entries) {
    const doc = entry.version === undefined ? undefined : docs.get(entry.document ?? '')
    if (doc && !latest.has(doc.id)) {
      const title = doc.title || 'Untitled'
      const item: ResultItem = byRun.get(entry.run)?.find(made => made.id === doc.id) ?? { id: doc.id, title, kind: doc.kind ?? 'document' }
      const kept = outcomeOf(item) === 'kept'
      latest.set(doc.id, { kind: item.kind, id: doc.id, title, at: entry.at, says: saysOf(item, kept), kept })
    }
    for (const { key, id, name } of filesIn(entry)) {
      if (!latest.has(key)) latest.set(key, { kind: 'file', id, title: name, at: entry.at, says: [], kept: false })
    }
  }
  return [...latest.values()]
}
