import { useState } from 'react'
import { Field, FormDialog, Input, openDialog } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { availableTeam } from '../../../lib/teamState.ts'
import { titleTooLong } from '../../../lib/titles/titles.ts'
import { createProject, startingTeam } from '../../workspace/kit/createProject.ts'
import { modulePath } from './paths.ts'

type Asked = { team?: string | undefined; onCreated?: ((id: string) => void) | undefined }

export function useNewProject(wanted?: string) {
  const team = useStore(s => startingTeam(s.teams.filter(availableTeam), wanted))
  const [name, setName] = useState('')
  const [tried, setTried] = useState(false)
  const tooLong = titleTooLong(name, undefined, 'name')
  const error = tooLong ?? (tried && !name.trim() ? 'Enter a name for the project.' : undefined)
  const create = (summary = ''): string | null => {
    setTried(true)
    return team && name.trim() && !tooLong ? createProject({ name, summary, team }) : null
  }
  return { name, setName, error, team, create }
}

function NewProject({ close, team, onCreated }: Asked & { close: () => void }) {
  const project = useNewProject(team)
  const [summary, setSummary] = useState('')
  const submit = () => {
    const id = project.create(summary)
    if (!id) return
    close()
    if (onCreated) onCreated(id)
    else navigate(modulePath(id))
  }
  return (
    <FormDialog title="New project" onClose={close} onSubmit={submit} submitLabel="Create project" disabled={!project.team} width={440}>
      <Field label="Project name" error={project.error}>
        <Input autoFocus value={project.name} onChange={event => project.setName(event.target.value)} />
      </Field>
      <Field label="Summary (optional)">
        <Input value={summary} onChange={event => setSummary(event.target.value)} />
      </Field>
    </FormDialog>
  )
}

export const openFactoryProject = (asked: Asked = {}): void => { openDialog(close => <NewProject close={close} {...asked} />) }
