import type { FactorySuggestion } from '../../../../../shared/index.ts'
import { Button, Dialog } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { NamedFiles } from '../blueprints/NamedFiles.tsx'
import { KINDS } from '../kit/kinds.ts'
import { RecordBody } from '../kit/RecordPage.tsx'

export function NewRecordDialog({ suggestion, decide, close }: { suggestion: FactorySuggestion; decide: (decision: 'accept' | 'reject') => void; close: () => void }) {
  const { kind, record, why, id } = suggestion
  const name = KINDS[kind].name.toLowerCase()
  const requirements = useStore(s => s.requirements)
  const blueprints = useStore(s => s.blueprints)
  const orders = useStore(s => s.workOrders)
  const suggestions = useStore(s => s.factorySuggestions)
  const titleOf = (one: string) => [...requirements ?? [], ...blueprints ?? [], ...orders ?? []].find(item => item.id === one)?.title ?? suggestions?.find(item => item.id === one)?.record?.title ?? 'A deleted record'
  const reads = useStore(s => s.projects.some(project => project.id === suggestion.project && !!project.repository))
  if (!record) return null
  const links = [
    { label: 'Answers', ids: record.requirements ?? [] },
    { label: 'Cut from', ids: record.blueprint ? [record.blueprint] : [] },
    { label: 'Needs first', ids: record.blockedBy ?? [] },
    { label: 'Goes under', ids: record.parent ? [record.parent] : [] },
  ].filter(link => link.ids.length)
  return (
    <Dialog title={`New ${name}: ${record.title}`} width={640} onClose={close}
      footer={<><Button kind="ghost" onClick={() => decide('reject')}>Reject</Button><Button kind="primary" onClick={() => decide('accept')}>{`Create ${name}`}</Button></>}>
      <div className="dialog-body fac-sug-new">
        <p className="fac-sug-why">{why}</p>
        <RecordBody id={id} value={record.body} placeholder="No text" />
        {record.criteria.length > 0 && <section><h3>Acceptance criteria</h3><ol>{record.criteria.map(item => <li key={item.id}>{item.text}</li>)}</ol></section>}
        {record.outOfScope?.trim() && <section><h3>Out of scope</h3><p>{record.outOfScope}</p></section>}
        {kind === 'blueprint' && (reads || suggestion.read) && <NamedFiles body={record.body} read={suggestion.read}>{list => <section><h3>Files it names</h3>{list}</section>}</NamedFiles>}
        {links.map(link => <section key={link.label}><h3>{link.label}</h3><ul>{link.ids.map(one => <li key={one}>{titleOf(one)}</li>)}</ul></section>)}
      </div>
    </Dialog>
  )
}
