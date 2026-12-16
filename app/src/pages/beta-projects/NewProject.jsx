import { useState } from 'react'
import { Field, FormDialog, Input, Textarea, openDialog, toast } from '../../design-system'
import { getState } from '../../lib/store.js'
import { createProject } from './model.js'

const same = (a, b) => a.trim().toLocaleLowerCase('vi') === b.trim().toLocaleLowerCase('vi')

// close(id) ends the dialog with the new project's id, or with nothing when the person cancels.
function NewProject({ close }) {
  const [form, setForm] = useState({ name: '', client: '', description: '' })
  const [missing, setMissing] = useState(false)
  const set = changes => { setForm(f => ({ ...f, ...changes })); if ('name' in changes) setMissing(false) }
  const taken = form.name.trim() && getState().betaProjects.some(p => same(p.name, form.name))
  const save = () => {
    if (!form.name.trim()) return setMissing(true)
    if (taken) return
    const id = createProject({ name: form.name.trim(), client: form.client.trim(), description: form.description.trim() })
    close(id)
    toast('Project created')
  }
  return (
    <FormDialog title="New project" onClose={() => close(null)} onSubmit={save} submitLabel="Create project" width={520} disabled={!!taken}>
      <Field label="Name" required
        error={missing ? 'Enter a name for the project.' : taken ? 'You already have a project with this name. Choose another name.' : undefined}>
        <Input autoFocus placeholder="Thẩm định mua lại Công ty ABC" value={form.name} onChange={e => set({ name: e.target.value })} />
      </Field>
      <Field label="Client" description="Optional. Shown next to the project name.">
        <Input placeholder="Quỹ đầu tư Sao Việt" value={form.client} onChange={e => set({ client: e.target.value })} />
      </Field>
      <Field label="Description">
        <Textarea bordered rows={3} placeholder="Thẩm định tài chính và pháp lý trước khi ký hợp đồng mua cổ phần. Báo cáo ngày 22/01." value={form.description}
          onChange={e => set({ description: e.target.value })} />
      </Field>
    </FormDialog>
  )
}

// The beta's one New project dialog. Resolves to the new project's id, or null when the person cancels.
export const openNewProject = () => new Promise(resolve => openDialog(close => (
  <NewProject close={id => { close(); resolve(id) }} />
)))
