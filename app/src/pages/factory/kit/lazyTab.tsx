import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, EmptyState, SkeletonRow, useDelayedPending } from '../../../design-system/index.ts'
import './tab.css'

type TabBody = ComponentType<{ project: Project }>

const SKELETON_ROWS = 6

const Room = ({ children }: { children: ReactNode }) => <div className="fac-tab">{children}</div>

export function lazyTab(plural: string, load: () => Promise<TabBody>): TabBody {
  let Loaded: TabBody | null = null
  return function Tab({ project }) {
    const [state, setState] = useState<'loading' | 'ready' | 'failed'>(Loaded ? 'ready' : 'loading')
    useEffect(() => {
      if (state !== 'loading') return
      let here = true
      load().then(Body => {
        Loaded = Body
        if (here) setState('ready')
      }, () => { if (here) setState('failed') })
      return () => { here = false }
    }, [state])
    const slow = useDelayedPending(state === 'loading', { delay: 200, minDuration: 0 })
    if (state === 'failed') {
      return (
        <Room>
          <EmptyState variant="compact" title={`${plural} didn’t load`} text="Check your connection, then try again.">
            <Button kind="primary" onClick={() => setState('loading')}>Try again</Button>
          </EmptyState>
        </Room>
      )
    }
    if (Loaded && state === 'ready') return <Room><Loaded project={project} /></Room>
    return <Room>{slow && <div role="status" aria-label={`Loading ${plural.toLowerCase()}`}>{Array.from({ length: SKELETON_ROWS }, (_, i) => <SkeletonRow key={i} />)}</div>}</Room>
  }
}
