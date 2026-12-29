import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Field, Icon, Input, SettingsCard, SettingsRow, SettingsSection, Select, toast } from '../../../design-system/index.ts'
import { titleTooLong } from '../../../lib/titles/titles.ts'
import { hrefTo } from '../../../lib/router.ts'
import { patch, useStore } from '../../../lib/store.ts'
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
    toast(said, { action: 'Undo', replaceKey: `project-${field}`, onAction: () => patch('projects', project.id, { [field]: before }) })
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
        <Detail label="Project name" value={project.name} required problemOf={text => titleTooLong(text, project.name, 'name')} onSave={set('name', 'Project renamed')} />
        <Detail label="Summary" value={project.summary ?? ''} placeholder="Say in one line what this project is for" onSave={set('summary', 'Summary updated')} />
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

function Detail({ label, value, required = false, placeholder, problemOf, onSave }: { label: string; value: string; required?: boolean; placeholder?: string; problemOf?: (text: string) => string | null; onSave: (next: string) => void }) {
  const id = useId()
  const [text, setText] = useState(value)
  const problem = problemOf?.(text)
  useEffect(() => setText(value), [value])
  const commit = () => {
    if (problem) return
    const next = text.trim()
    if (next === value || (required && !next)) return setText(value)
    onSave(next)
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
    } else if (event.key === 'Escape' && text !== value) {
      event.preventDefault()
      event.stopPropagation()
      setText(value)
    }
  }
  return (
    <SettingsRow className="fac-set-detail" htmlFor={id} label={label}>
      <Field {...(problem && { error: problem })}><Input id={id} value={text} placeholder={placeholder} autoComplete="off" onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={onKey} /></Field>
    </SettingsRow>
  )
}
