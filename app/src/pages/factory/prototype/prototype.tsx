import { useLayoutEffect, useState } from 'react'
import { DesignSystemProvider, OverlayHost, useHotkey } from '../../../design-system/index.ts'
import { hrefTo, navigate, useRoute } from '../../../lib/router.ts'
import { reset, update, useStore } from '../../../lib/store.ts'
import { HomeSidebar, WorkspaceFrame } from '../../../shell/Shell.tsx'
import { ComposerHost, openComposer } from './newRecord.tsx'
import type { Tab } from './kit.tsx'
import { ProjectTabs } from './lists.tsx'
import { AttemptReview, ReviewProvider, type Draft, type Patch } from './review.tsx'
import { Settings } from './settings.tsx'
import { BlueprintPage, RequirementPage } from './specs.tsx'
import { WorldProvider } from './state.tsx'
import { WorkOrderPage } from './workOrder.tsx'
import type { Scene } from './world.ts'

const TABS: string[] = ['requirements', 'blueprints', 'work-orders']

function Shell({ start }: { start?: Partial<Draft> | undefined }) {
  const [, area, section, id] = useRoute().path.split('/')
  if (area === 'settings') return <Settings id={section === 'computer' ? id : undefined} />
  return <WorkspaceFrame area="home" sidebar={<HomeSidebar />}><Screen start={start} /></WorkspaceFrame>
}

function Screen({ start }: { start?: Partial<Draft> | undefined }) {
  const { path, query } = useRoute()
  useHotkey('n r', () => openComposer('requirements'))
  useHotkey('n b', () => openComposer('blueprints'))
  useHotkey('n w', () => openComposer('work-orders'))
  const [, area, key = '', part] = path.split('/')
  if (area === 'requirement') return <RequirementPage id={key} />
  if (area === 'blueprint') return <BlueprintPage id={key} />
  if (area === 'work-order' && part === 'review') return <div key={query['attempt'] ?? 'latest'} className="rv-screen"><AttemptReview start={start} /></div>
  if (area === 'work-order') return <WorkOrderPage id={key} />
  return <ProjectTabs key={query['tab']} tab={(TABS.includes(query['tab'] ?? '') ? query['tab'] : 'requirements') as Tab} onNew={openComposer} />
}

export function Prototype({ scene, path, compose, patch, start }: { scene: Scene; path: string; compose?: Tab | undefined; patch?: Patch; start?: Partial<Draft> }) {
  useState(() => {
    reset()
    update(s => ({ session: { ...s.session, signedIn: true } }))
    navigate(path, { replace: true })
  })
  useLayoutEffect(() => {
    const base = document.querySelector<HTMLBaseElement>('base[target="_parent"]')
    if (base) base.target = '_self'
    return () => { if (base) base.target = '_parent' }
  }, [])
  const people = useStore(s => s.people)
  const agent = useStore(s => s.agent)
  const labels = useStore(s => s.labels)
  return (
    <DesignSystemProvider people={people} agent={agent} labels={labels} routeHref={hrefTo}>
      <WorldProvider scene={scene}>
        <OverlayHost>
          <ReviewProvider patch={patch}><Shell start={start} /></ReviewProvider>
          <ComposerHost open={compose} />
        </OverlayHost>
      </WorldProvider>
    </DesignSystemProvider>
  )
}
