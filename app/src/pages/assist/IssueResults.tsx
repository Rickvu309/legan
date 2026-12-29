import { useMemo, useState } from 'react'
import { Button, Stack } from '../../design-system/index.ts'
import { downloadFile, openFilePreview } from '../../lib/files/FileView.tsx'
import { KINDS, kindOf } from '../../lib/files/files.ts'
import { useStore } from '../../lib/store.ts'
import { whenText } from '../../lib/when.ts'
import { CardHead, download, exportsOf } from './ResultCard.tsx'
import { issueResults, type IssueResult } from './issueResults.ts'
import { kindOf as looksOf, type ResultItem } from './resultCard.ts'
import './session.css'

const FEW = 3

function FileResult({ result: { id, title, at } }: { result: IssueResult }) {
  const kind = kindOf(title)
  const { icon, label } = kind ? KINDS[kind] : { icon: 'file', label: 'File' }
  const file = { fileId: id, name: title }
  return (
    <CardHead icon={icon} title={title} line={[label, whenText(at, { day: true })]}>
      <Button size="sm" aria-label={`Open ${title}`} onClick={() => openFilePreview(file)}>Open</Button>
      <Button size="sm" aria-label={`Download ${title}`} onClick={() => downloadFile(file)}>Download</Button>
    </CardHead>
  )
}

function DocumentResult({ result: { kind, id, title, at, says, kept } }: { result: IssueResult & { kind: ResultItem['kind'] } }) {
  const doc = useStore(s => s.documents.find(d => d.id === id))
  const exportable = useStore(s => s.settings.features?.documents?.export !== false) && !kept && !!doc && exportsOf(doc).length > 0
  const { icon, label } = looksOf(kind)
  return (
    <CardHead icon={icon} title={title} line={[label, ...says, whenText(at, { day: true })]}>
      <Button size="sm" aria-label={`Open ${title}`} to={`/document/${id}`}>Open</Button>
      {exportable && <Button size="sm" aria-label={`Download ${title}`} onClick={() => download(doc)}>Download</Button>}
    </CardHead>
  )
}

const isDocument = (result: IssueResult): result is IssueResult & { kind: ResultItem['kind'] } => result.kind !== 'file'

export function IssueResults({ issueId }: { issueId: string }) {
  const feed = useStore(s => s.activity[issueId])
  const documents = useStore(s => s.documents)
  const documentVersions = useStore(s => s.documentVersions)
  const session = useStore(s => s.session)
  const [all, setAll] = useState(false)
  const results = useMemo(() => issueResults([issueId], { activity: { [issueId]: feed ?? [] }, documents, documentVersions, session }), [issueId, feed, documents, documentVersions, session])
  if (!results.length) return null
  return (
    <section className="ses-made" aria-label="Results">
      <Stack as="ul" gap={3}>
        {results.slice(0, all ? undefined : FEW).map(result => <li key={result.id}>{isDocument(result) ? <DocumentResult result={result} /> : <FileResult result={result} />}</li>)}
      </Stack>
      {results.length > FEW && <Button size="sm" kind="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${results.length}`}</Button>}
    </section>
  )
}
