import { useState, type CSSProperties, type ReactNode } from 'react'
import { Collapse, Field, FormDialog, GroupHead, Input, IssueRow, Select, StatusIcon } from '../index.ts'
import type { RowProps } from '../layout/Row/Row.tsx'

export interface ExampleLabel {
  name: string
  color: string
}

export interface ExampleIssue {
  id: string
  title: string
  status: string
  priority: string
  assignee: string | null
  due?: string
  labels?: ExampleLabel[]
}

export interface NewIssueDraft {
  id?: undefined
  title?: undefined
  status?: string
}

export type IssueDraft = ExampleIssue | NewIssueDraft

export type SavedIssue = ExampleIssue | { id?: undefined, title: string, status: string }

export interface StatusOption {
  value: string
  label: string
  iconNode: ReactNode
}

export interface IssueGroup extends StatusOption {
  rows: ExampleIssue[]
}

export type IssueSelection = Pick<RowProps, 'selected' | 'selecting' | 'onSelect' | 'onOpen'>

export type FoldState = Record<string, boolean>

export interface IssueExampleState {
  issues: ExampleIssue[]
  selected: string[]
}

export interface IssueExampleSnapshot extends Partial<IssueExampleState> {
  folded?: FoldState
}

export const exampleIssues: ExampleIssue[] = [
  { id: 'ADV-1', title: 'Draft the launch email', status: 'in-progress', priority: 'high', assignee: 'ln', due: 'Jan 15', labels: [{ name: 'Email', color: 'var(--email)' }] },
  { id: 'ADV-2', title: 'Review the pricing page', status: 'in-progress', priority: 'medium', assignee: 'mv', due: 'Jan 16' },
  { id: 'ADV-3', title: 'Prepare the launch brief', status: 'todo', priority: 'low', assignee: 'hp', due: 'Jan 18', labels: [{ name: 'Brief', color: 'var(--pending)' }] },
  { id: 'ADV-4', title: 'Confirm the release date', status: 'todo', priority: 'none', assignee: null, due: 'Jan 19' },
]
export const statuses: StatusOption[] = [
  { value: 'in-progress', label: 'In progress' },
  { value: 'todo', label: 'Todo' },
  { value: 'done', label: 'Done' },
].map(option => ({ ...option, iconNode: <StatusIcon status={option.value} /> }))

export interface EditIssueProps {
  issue: IssueDraft
  onSave: (issue: SavedIssue) => void
  onClose: () => void
}

export function EditIssue({ issue, onSave, onClose }: EditIssueProps) {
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

export function groupIssues(issues: ExampleIssue[]): IssueGroup[] {
  return statuses.map(status => ({
    ...status, rows: issues.filter(issue => issue.status === status.value),
  })).filter(group => group.rows.length)
}

export interface IssueGroupsProps {
  groups: IssueGroup[]
  folded: FoldState
  fold: (key: string) => void
  selection: (issue: ExampleIssue) => IssueSelection
}

type IssueKeyStyle = CSSProperties & { '--issue-key-width': string }

export function IssueGroups({ groups, folded, fold, selection }: IssueGroupsProps) {
  const idChars = Math.max(5, ...groups.flatMap(group => group.rows.map(issue => issue.id.length)))
  const keyStyle: IssueKeyStyle = { '--issue-key-width': idChars + 'ch' }
  return groups.map(({ value, label, rows }) => (
    <div key={value} style={keyStyle}>
      <GroupHead label={label} glyph={<StatusIcon status={value} />} count={rows.length}
        open={!folded[value]} onToggle={() => fold(value)} />
      <Collapse open={!folded[value]}>
        {rows.map(issue => <IssueRow key={issue.id} {...issue} {...selection(issue)} />)}
      </Collapse>
    </div>
  ))
}

const defaults: IssueExampleState = { issues: exampleIssues, selected: ['ADV-1'] }

export interface IssueExampleOptions {
  initial?: IssueExampleState
  snapshot?: IssueExampleSnapshot | undefined
  selectCreated?: boolean
}

export function useIssueExample({ initial = defaults, snapshot, selectCreated = false }: IssueExampleOptions = {}) {
  const [issues, setIssues] = useState<ExampleIssue[]>(snapshot?.issues ?? initial.issues)
  const [selected, setSelected] = useState<string[]>(snapshot?.selected ?? initial.selected)
  const [folded, setFolded] = useState<FoldState>(snapshot?.folded ?? {})
  const [editing, edit] = useState<IssueDraft | null>(null)

  function save(issue: SavedIssue) {
    if (issue.id) {
      setIssues(rows => rows.map(row => row.id === issue.id ? issue : row))
    } else {
      const id = 'ADV-' + (issues.length + 1)
      setIssues(rows => [...rows, { ...issue, id, priority: 'none', assignee: null }])
      if (selectCreated) setSelected(old => [...old, id])
    }
    setFolded(old => ({ ...old, [issue.status]: false }))
    edit(null)
  }

  return {
    issues, selected, setSelected, folded, edit, editing, save,
    setSelectedStatus: (status: string) => {
      setIssues(rows => rows.map(row => selected.includes(row.id) ? { ...row, status } : row))
      setFolded(old => ({ ...old, [status]: false }))
    },
    fold: (key: string) => setFolded(old => ({ ...old, [key]: !old[key] })),
    toggle: (id: string) => setSelected(old => old.includes(id) ? old.filter(item => item !== id) : [...old, id]),
    clear: () => setSelected([]),
    reset: () => { setIssues(initial.issues); setSelected(initial.selected); setFolded({}) },
  }
}
