import { useState, type ReactNode } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Button, Dialog } from '../../../design-system/index.ts'
import { settingsPath } from '../frame/paths.ts'
import { ReadyList } from './ReadyList.tsx'
import { readinessOf } from './readiness.ts'
import type { Target } from './useTarget.ts'

export function CheckSetup({ order, target, mayBuild, build }: { order: Pick<WorkOrder, 'title' | 'project'>; target: Target; mayBuild: boolean | null; build: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { facts, repository, choice, state, checking, retry, act } = target
  const ready = readinessOf({ facts, repository, choice, state }, mayBuild)
  return (
    <>
      <Button kind="ghost" onClick={() => setOpen(true)}>Check setup</Button>
      {open && (
        <Dialog title={ready.title} width={530} onClose={() => setOpen(false)} className="ft-dialog" {...(mayBuild !== false && { footer: build })}>
          <div className="dialog-body">
            <p className="ft-order">{order.title}</p>
            <p role="status">{ready.says}</p>
            {facts.failed && <Button size="sm" onClick={retry}>Try again</Button>}
            <ReadyList {...ready} mayBuild={mayBuild !== false} checking={checking} onRetry={retry} repositories={settingsPath(order.project)}
              onFix={(does, machine, at) => { setOpen(false); act(does, machine, at) }} />
          </div>
        </Dialog>
      )}
    </>
  )
}
