import { useState } from 'react'
import { Field, FormDialog, Input, openDialog } from '../../design-system'
import { actions } from '../../shell/actions.js'

function NewProject({ close, onCreated }) {
  const [name, setName] = useState('')
  const submit = () => {
    const id = actions.createProject({ name: name.trim() })
    close()
    onCreated(id)
  }
  return (
    <FormDialog title="New project" onClose={close} submitLabel="Create project" disabled={!name.trim()} onSubmit={submit}>
      <Field label="Name" description="Projects keep a client’s documents and tasks together.">
        <Input autoFocus value={name} placeholder="Gia hạn thuê văn phòng" onChange={e => setName(e.target.value)} />
      </Field>
    </FormDialog>
  )
}

// The Projects area creates the project. Documents only offer the shortcut while it is available.
export const canCreateProject = () => !!actions.createProject
export const newProject = onCreated => openDialog(close => <NewProject close={close} onCreated={onCreated} />)
