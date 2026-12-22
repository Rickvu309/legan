import type { Criterion } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { getState } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { factoryApi } from '../api.ts'
import { projectHere, type ComposeLinks } from '../kit/compose.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { NewRecord, openComposer, useNewRecord } from '../kit/NewRecord.tsx'

type Extra = { criteria: Criterion[] }

export function openNewRequirement({ project = projectHere() }: ComposeLinks = {}): void {
  if (!getState().projects.length) {
    toast('A requirement belongs to a project. Create a project first.', { action: 'New project', onAction: () => actions.newProject?.() })
    return
  }
  openComposer(close => <NewRequirement project={project} close={close} />)
}

function NewRequirement({ project, close }: { project: string | null; close: () => void }) {
  const form = useNewRecord<Extra>({
    kind: 'requirement', project, extra: { criteria: [] }, close,
    send: (input, extra) => factoryApi().createRequirement({ ...input, criteria: extra.criteria }),
  })
  return (
    <NewRecord form={form} placeholder="What should it do, for whom, and why?">
      <Criteria value={form.draft.extra.criteria} onChange={criteria => form.setExtra({ criteria })} />
    </NewRecord>
  )
}
