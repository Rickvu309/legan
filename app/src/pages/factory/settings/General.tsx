import { useId, type KeyboardEvent } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Field, Icon, Input, SettingsCard, SettingsRow, SettingsSection, Select, toast } from '../../../design-system/index.ts'
import { useKeptField } from '../../../lib/keptField/keptField.ts'
import { titleTooLong } from '../../../lib/titles/titles.ts'
import { hrefTo } from '../../../lib/router.ts'
import { getState, patch, useStore } from '../../../lib/store.ts'
import { isOffered } from '../frame/offered.ts'
import { settingsPath } from '../frame/paths.ts'
import { MOST_REVIEWS, reviewLimitOf } from '../press/line.ts'
import { SettingsFrame } from './SettingsFrame.tsx'
import { Repositories } from './Repositories.tsx'

const SETUP = [
  { page: 'phases', icon: 'calendar', label: 'Phases', text: 'Plan when work orders start and finish.' },
  { page: 'labels', icon: 'tag', label: 'Labels', text: 'Organize work orders, tests and feedback.', plain: 'Organize work orders and tests.' },
  { page: 'modules', icon: 'grid', label: 'Modules', text: 'Choose which modules appear in the sidebar and in what order.' },
]

const LIMITS = Array.from({ length: MOST_REVIEWS }, (_, i) => String(i + 1))

export function General({ project }: { project: Project }) {
  const set = (field: 'name' | 'summary', said: string) => (next: string) => {
    const before = project[field] ?? ''
    patch('projects', project.id, { [field]: next })
    toast(said, { action: 'Undo', replaceKey: `project-${field}`, onAction: () => {
      const current = getState().projects.find(one => one.id === project.id)
      if (!current || (current[field] ?? '') !== next) return void toast('The text changed since. Nothing was replaced.')
      patch('projects', project.id, { [field]: before })
    } })
  }
  const feedback = useStore(s => isOffered('feedback', s))
  const limit = reviewLimitOf(project)
  const setLimit = (next: string) => {
    patch('projects', project.id, { reviewLimit: Number(next) })
    toast('Review limit changed', { action: 'Undo', replaceKey: 'project-reviewLimit', onAction: () => patch('projects', project.id, { reviewLimit: limit }) })
  }
  return (
    <SettingsFrame project={project} title="General" description="Project details are visible to everyone on the project.">
      <SettingsCard flush>
        <Detail key={`name-${project.id}`} project={project.id} field="name" label="Project name" value={project.name} problemOf={text => titleTooLong(text, project.name, 'name')} onSave={set('name', 'Project renamed')} />
        <Detail key={`summary-${project.id}`} project={project.id} field="summary" label="Summary" value={project.summary ?? ''} placeholder="Say in one line what this project is for" onSave={set('summary', 'Summary updated')} />
        <SettingsRow label="Results waiting for review" description="When this many results wait for your review, work orders in line don’t start.">
          <Select variant="field" align="end" width={120} ariaLabel="Results waiting for review" value={String(limit)} options={LIMITS} onChange={setLimit} />
        </SettingsRow>
      </SettingsCard>
      <SettingsSection title="Project setup">
        <SettingsCard flush>
          {SETUP.map(({ page, icon, label, text, plain = text }) => (
            <SettingsRow key={page} icon={icon} label={label} description={feedback ? text : plain} href={hrefTo(settingsPath(project.id, page))}><Icon name="chevronRight" className="fac-set-go" /></SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>
      <Repositories project={project} />
    </SettingsFrame>
  )
}

function Detail({ project, field, label, value, placeholder, problemOf, onSave }: { project: string; field: 'name' | 'summary'; label: string; value: string; placeholder?: string; problemOf?: (text: string) => string | null; onSave: (next: string) => void }) {
  const id = useId()
  const { text, typed, type, forget, finish } = useKeptField('projects', project, field, value)
  const problem = problemOf?.(text)
  const commit = () => {
    if (problem) return
    finish(onSave)
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
    } else if (event.key === 'Escape' && typed) {
      event.preventDefault()
      event.stopPropagation()
      forget()
    }
  }
  return (
    <SettingsRow className="fac-set-detail" htmlFor={id} label={label}>
      <Field {...(problem && { error: problem })}><Input id={id} value={text} placeholder={placeholder} autoComplete="off" onChange={event => type(event.target.value)} onBlur={commit} onKeyDown={onKey} /></Field>
    </SettingsRow>
  )
}
