import { useState } from 'react'
import { Field, FormDialog, Input, Textarea, openDialog, toast } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState } from '../../lib/store.js'
import { createProject } from './model.js'

const same = (a, b) => a.trim().toLocaleLowerCase('vi') === b.trim().toLocaleLowerCase('vi')

function NewProject({ close }) {
  const [form, setForm] = useState({ name: '', client: '', description: '' })
  const set = changes => setForm(f => ({ ...f, ...changes }))
  const taken = form.name.trim() && getState().betaProjects.some(p => same(p.name, form.name))
  const save = () => {
    const id = createProject({ name: form.name.trim(), client: form.client.trim(), description: form.description.trim() })
    close()
    toast('Project created')
    navigate('/beta/project/' + id)
  }
  return (
    <FormDialog title="New project" onClose={close} onSubmit={save} submitLabel="Create project" width={520}
      disabled={!form.name.trim() || !!taken}>
      <Field label="Name" required error={taken ? 'You already have a project with this name' : undefined}>
        <Input autoFocus placeholder="Thẩm định mua lại Công ty ABC" value={form.name} onChange={e => set({ name: e.target.value })} />
      </Field>
      <Field label="Client" description="Optional. Shown next to the project name.">
        <Input placeholder="Quỹ đầu tư Sao Việt" value={form.client} onChange={e => set({ client: e.target.value })} />
      </Field>
      <Field label="Description">
        <Textarea bordered rows={3} placeholder="What this project is for and when it’s due" value={form.description}
          onChange={e => set({ description: e.target.value })} />
      </Field>
    </FormDialog>
  )
}

export const openNewProject = () => openDialog(close => <NewProject close={close} />)
