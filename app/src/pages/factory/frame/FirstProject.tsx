import { useId } from 'react'
import { Button, Crumbs, Field, Icon, Input, Panel, SidebarItem } from '../../../design-system/index.ts'
import { officeOpen } from '../../../lib/available.ts'
import { useStore } from '../../../lib/store.ts'
import { whenThere } from '../../../lib/whenThere.ts'
import { AccountSide } from '../../../shell/AccountSide.tsx'
import { MODULES } from './modules.ts'
import { useNewProject } from './NewProject.tsx'
import { useOffered } from './offered.ts'
import { TASK_APP, TASK_NAME } from './paths.ts'
import './first.css'

export function FirstProject() {
  const office = useStore(officeOpen)
  const places = useOffered(MODULES).filter(one => one.group !== 'setup')
  const project = useNewProject()
  const listed = useId()
  const says = useId()
  const submit = () => {
    if (project.create()) whenThere('.fac-home h1', heading => heading.focus())
  }
  return (
    <>
      <AccountSide label="Factory">
        <div className="fac-later">
          <p id={listed}>In every project</p>
          <ul aria-labelledby={listed}>{places.map(one => <li key={one.id}><Icon name={one.icon} size={16} />{one.label}</li>)}</ul>
        </div>
        {office && <SidebarItem icon="openOut" to={TASK_APP}>{TASK_NAME}</SidebarItem>}
      </AccountSide>
      <Panel title={<Crumbs items={[{ label: 'Factory' }]} />}>
        <form className="fac-first" noValidate onSubmit={event => { event.preventDefault(); submit() }}>
          <h1>Start your first project</h1>
          <p id={says}>You describe a change, an agent builds it on your computer, and you review it before it becomes a pull request.</p>
          <Field label="Project name" error={project.error}>
            <Input autoFocus aria-describedby={says} value={project.name} onChange={event => project.setName(event.target.value)} />
          </Field>
          <Button type="submit" kind="primary" disabled={!project.team}>Create project</Button>
        </form>
      </Panel>
    </>
  )
}
