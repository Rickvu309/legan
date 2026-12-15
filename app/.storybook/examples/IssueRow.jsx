import { useState } from 'react'
import { Field, FormDialog, Inline, Input, IssueRow, Select, Stack, STATUSES, Text } from '../../src/design-system'

const issues = [
  { id: 'MKT-17', title: 'Approve the brief', status: 'in-review', priority: 'high', assignee: 'ln', due: 'Jan 15' },
  { id: 'MKT-18', title: 'Schedule the launch email', status: 'todo', priority: 'medium', assignee: null, due: 'Jan 16' },
  { id: 'MKT-19', title: 'Update the pricing page', status: 'in-progress', priority: 'low', assignee: 'mv', due: 'Jan 17' },
]

export default function LaunchChecklist() {
  const [rows, setRows] = useState(issues)
  const [selected, setSelected] = useState(['MKT-17'])
  const [draft, edit] = useState(null)
  function save() {
    setRows(rows.map(row => row.id === draft.id ? { ...draft, title: draft.title.trim() } : row))
    edit(null)
  }
  return (
    <Stack gap={0} fullWidth>
      <Inline padding={2} justify="between">
        <Text weight="semibold">Q1 launch</Text>
        <Text size="xs" tone="muted" role="status">{selected.length} selected</Text>
      </Inline>
      {rows.map(issue =>
        <IssueRow key={issue.id} {...issue} onOpen={() => edit(issue)}
          selecting={selected.length > 0} selected={selected.includes(issue.id)}
          onSelect={checked => setSelected(checked
            ? [...selected, issue.id]
            : selected.filter(id => id !== issue.id))} />
      )}
      {draft && (
        <FormDialog title={'Edit ' + draft.id} submitLabel="Save" onClose={() => edit(null)}
          disabled={!draft.title.trim()} onSubmit={save}>
          <Field label="Title" required>
            <Input value={draft.title} onChange={event => edit({ ...draft, title: event.target.value })} />
          </Field>
          <Select ariaLabel="Status" value={draft.status} onChange={status => edit({ ...draft, status })}
            options={STATUSES.map(({ id, label, icon }) => ({ value: id, label, icon }))} />
        </FormDialog>
      )}
    </Stack>
  )
}
