import { useEffect } from 'react'
import { factoryOn, officeOpen } from '../../../lib/available.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { Notice } from './Notice.tsx'
import { OffPage } from './OffPage.tsx'
import { isOpen, modulePath } from './paths.ts'
import { lastProject } from './recent.ts'

export function Start() {
  const on = useStore(factoryOn)
  const office = useStore(officeOpen)
  const id = useStore(s => {
    const last = lastProject()
    const used = new Set((s.requirements ?? []).map(one => one.project))
    return (s.projects.find(one => one.id === last) ?? s.projects.find(one => isOpen(one) && used.has(one.id)) ?? s.projects.find(isOpen) ?? s.projects[0])?.id
  })
  useEffect(() => { if (on && id) navigate(modulePath(id), { replace: true }) }, [on, id])
  if (!on) return <OffPage />
  if (id) return null
  return <Notice title="No projects yet" {...(!office && { text: 'Work starts with a project. It holds your requirements, blueprints and work orders.' })} action="New project" onAction={() => actions.newProject?.({ onCreated: created => navigate(modulePath(created)) })} />
}
