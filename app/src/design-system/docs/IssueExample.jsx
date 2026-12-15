import { useState } from 'react'
import { Collapse, Field, FormDialog, GroupHead, Input, IssueRow, Select, StatusIcon } from '../index.js'

export const exampleIssues = [
  { id: 'MKT-1', title: 'Draft the launch email', status: 'in-progress', priority: 'high', assignee: 'ln', due: 'Jan 15', labels: [{ name: 'Email', color: 'var(--email)' }] },
  { id: 'MKT-2', title: 'Review the pricing page', status: 'in-progress', priority: 'medium', assignee: 'mv', due: 'Jan 16' },
  { id: 'MKT-3', title: 'Prepare the launch brief', status: 'todo', priority: 'low', assignee: 'hp', due: 'Jan 18', labels: [{ name: 'Brief', color: 'var(--pending)' }] },
  { id: 'MKT-4', title: 'Confirm the release date', status: 'todo', priority: 'none', assignee: null, due: 'Jan 19' },
]
export const statuses = [
  { value: 'in-progress', label: 'In progress' },
  { value: 'todo', label: 'Todo' },
  { value: 'done', label: 'Done' },
].map(option => ({ ...option, iconNode: <StatusIcon status={option.value} /> }))

export function EditIssue({ issue, onSave, onClose }) {
  const [title, setTitle] = useState(issue.title || '')
  const [status, setStatus] = useState(issue.status || 'todo')
  const [error, setError] = useState('')
  return (
    <FormDialog title={issue.id ? 'Edit ' + issue.id : 'New issue'} width={420} onClose={onClose}
      submitLabel={issue.id ? 'Save changes' : 'Create issue'}
      onSubmit={() => {
        if (!title.trim()) { setError('Enter an issue title.'); return }
        onSave({ ...issue, title: title.trim(), status })
      }}>
      <Field label="Title" required error={error}>
        <Input autoFocus value={title} placeholder="Issue title" onChange={e => { setTitle(e.target.value); setError('') }} />
      </Field>
      <Field label="Status">
        <Select variant="field" options={statuses} value={status} onChange={setStatus} />
      </Field>
    </FormDialog>
  )
}

export function groupIssues(issues) {
  return statuses.map(status => ({
    ...status, rows: issues.filter(issue => issue.status === status.value),
  })).filter(group => group.rows.length)
}

export function IssueGroups({ groups, folded, fold, selection }) {
  const idChars = Math.max(5, ...groups.flatMap(group => group.rows.map(issue => issue.id.length)))
  return groups.map(({ value, label, rows }) => (
    <div key={value} style={{ '--issue-key-width': idChars + 'ch' }}>
      <GroupHead label={label} glyph={<StatusIcon status={value} />} count={rows.length}
        open={!folded[value]} onToggle={() => fold(value)} />
      <Collapse open={!folded[value]}>
        {rows.map(issue => <IssueRow key={issue.id} {...issue} {...selection(issue)} />)}
      </Collapse>
    </div>
  ))
}

const defaults = { issues: exampleIssues, selected: ['MKT-1'] }

export function useIssueExample({ initial = defaults, snapshot, selectCreated = false } = {}) {
  const [issues, setIssues] = useState(snapshot?.issues ?? initial.issues)
  const [selected, setSelected] = useState(snapshot?.selected ?? initial.selected)
  const [folded, setFolded] = useState(snapshot?.folded ?? {})
  const [editing, edit] = useState(null)

  function save(issue) {
    if (issue.id) {
      setIssues(rows => rows.map(row => row.id === issue.id ? issue : row))
    } else {
      const id = 'MKT-' + (issues.length + 1)
      setIssues(rows => [...rows, { ...issue, id, priority: 'none', assignee: null }])
      if (selectCreated) setSelected(old => [...old, id])
    }
    setFolded(old => ({ ...old, [issue.status]: false }))
    edit(null)
  }

  return {
    issues, selected, setSelected, folded, edit, editing, save,
    setSelectedStatus: status => {
      setIssues(rows => rows.map(row => selected.includes(row.id) ? { ...row, status } : row))
      setFolded(old => ({ ...old, [status]: false }))
    },
    fold: key => setFolded(old => ({ ...old, [key]: !old[key] })),
    toggle: id => setSelected(old => old.includes(id) ? old.filter(item => item !== id) : [...old, id]),
    clear: () => setSelected([]),
    reset: () => { setIssues(initial.issues); setSelected(initial.selected); setFolded({}) },
  }
}
