import type { FactorySuggestion } from '../../../../../shared/index.ts'
import { Button, Callout, Dialog } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { NamedFiles } from '../blueprints/NamedFiles.tsx'
import { outdated, proofOf } from '../caseLinks.ts'
import { KINDS } from '../kit/kinds.ts'
import { StepLine } from '../kit/Step.tsx'
import { RecordBody } from '../kit/RecordPage.tsx'
import { StepsList } from '../tests/CaseSteps.tsx'
import { KnownCases } from '../tests/KnownCases.tsx'
import { PROOF } from '../tests/pickers.tsx'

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
  const problem = outdated(record.checks ?? [], one => requirements?.find(item => item.id === one))
  const links = [
    { label: 'Answers', ids: record.requirements ?? [] },
    { label: 'Cut from', ids: record.blueprint ? [record.blueprint] : [] },
    { label: 'Needs first', ids: record.blockedBy ?? [] },
    { label: 'Goes under', ids: record.parent ? [record.parent] : [] },
  ].filter(link => link.ids.length)
  return (
    <Dialog title={`New ${name}: ${record.title}`} width={640} onClose={close}
      footer={<><Button kind="ghost" onClick={() => decide('reject')}>Reject</Button>{!problem && <Button kind="primary" onClick={() => decide('accept')}>{`Create ${name}`}</Button>}</>}>
      <div className="dialog-body fac-sug-new" tabIndex={0} role="region" aria-label={`New ${name}`}>
        {suggestion.from && <StepLine does="Suggested by" step={suggestion.from} />}
        <p className="fac-sug-why">{why}</p>
        <KnownCases tests={suggestion.tests} />
        {problem && <Callout size="sm" title="Outdated"><p>{problem}</p></Callout>}
        {(kind !== 'testCase' || record.body.length > 0) && <RecordBody id={id} value={record.body} placeholder="No text" />}
        {!!record.checks?.length && <section><h3>Checks</h3><ul>{record.checks.map(one => <li key={`${one.requirement}:${one.criterion}`}>{one.text}</li>)}</ul></section>}
        {kind === 'testCase' && <section><h3>Proof</h3><p>{PROOF[proofOf(record)]}</p></section>}
        {record.preconditions?.trim() && <section><h3>Before you start</h3><p>{record.preconditions}</p></section>}
        {!!record.steps?.length && <section><h3>Steps</h3><StepsList steps={record.steps} /></section>}
        {record.criteria.length > 0 && <section><h3>Acceptance criteria</h3><ol>{record.criteria.map(item => <li key={item.id}>{item.text}</li>)}</ol></section>}
        {record.outOfScope?.trim() && <section><h3>Out of scope</h3><p>{record.outOfScope}</p></section>}
        {kind === 'blueprint' && (reads || suggestion.read) && <NamedFiles body={record.body} read={suggestion.read}>{list => <section><h3>Files it names</h3>{list}</section>}</NamedFiles>}
        {links.map(link => <section key={link.label}><h3>{link.label}</h3><ul>{link.ids.map(one => <li key={one}>{titleOf(one)}</li>)}</ul></section>)}
      </div>
    </Dialog>
  )
}
