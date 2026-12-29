import { useMemo, useRef, useState } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, EmptyState, Icon, Input, SettingsCard, SettingsRow } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { may } from '../../../lib/rights/rights.ts'
import { actions } from '../../../shell/actions.ts'
import { matches } from '../tests/view.ts'
import { isOffered } from '../frame/offered.ts'
import { SettingsFrame } from './SettingsFrame.tsx'
import { labelUses } from './places.ts'

const NONE: never[] = []

export function Labels({ project }: { project: Project }) {
  const labels = useStore(s => s.labels)
  const orders = useStore(s => s.workOrders) ?? NONE
  const tests = useStore(s => s.testCases) ?? NONE
  const feedback = useStore(s => s.feedback) ?? NONE
  const themes = useStore(s => s.feedbackThemes) ?? NONE
  const changes = useStore(s => may('labels', 'change', s))
  const said = useStore(s => isOffered('feedback', s))
  const [find, setFind] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const all = useMemo(() => labelUses(labels, { orders, tests, feedback, themes }, project.id), [labels, orders, tests, feedback, themes, project.id])
  const shown = all.filter(({ label }) => !find.trim() || matches(find, label.name))
  const clear = () => {
    setFind('')
    field.current?.focus()
  }
  return (
    <SettingsFrame project={project} title="Labels" description="Labels are shared across the workspace. Counts are for this project."
      actions={<Button kind="primary" icon="plus" onClick={() => actions.editLabel?.(null)}>New label</Button>}>
      <div className="fac-set-labels">
        {all.length > 0 && <Input ref={field} role="searchbox" aria-label="Find a label" placeholder="Find a label…" autoComplete="off" value={find} onChange={event => setFind(event.target.value)} />}
        <SettingsCard flush>
          {shown.map(({ label, words }) => (
            <SettingsRow key={label.id} size="sm" {...(changes && { onClick: () => actions.editLabel?.(label) })} label={<><span className="fac-set-dot" style={{ background: label.color }} /><span className="fac-set-wrap">{label.name}</span></>}>
              {words}{changes && <Icon name="chevronRight" className="fac-set-go" />}
            </SettingsRow>
          ))}
          {!all.length && <EmptyState variant="compact" title="No labels yet" text={said ? 'Labels group work orders, tests and feedback.' : 'Labels group work orders and tests.'} />}
          {all.length > 0 && !shown.length && <EmptyState variant="compact" title={`No labels match “${find.trim()}”`} action={<Button onClick={clear}>Clear</Button>} />}
        </SettingsCard>
        <p className="sr-only" role="status">{find.trim() ? `${shown.length} ${shown.length === 1 ? 'label' : 'labels'}` : ''}</p>
      </div>
    </SettingsFrame>
  )
}
