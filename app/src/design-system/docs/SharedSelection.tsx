import { useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import {
  Button, Checkbox, Collection, EmptyIllustration, Icon, IconButton, Row, Select, StatusIcon,
  Text, copyWithToast, useHotkey,
} from '../index.ts'
import { StoryLink } from './Guide.tsx'
import {
  EditIssue, exampleIssues, groupIssues, IssueGroups, statuses, useIssueExample,
  type ExampleIssue, type IssueDraft, type IssueExampleState,
} from './IssueExample.tsx'
import './SharedSelection.css'

const initial: IssueExampleState = {
  issues: [
    ...exampleIssues,
    { id: 'MKT-5', title: 'Update the product tour', status: 'in-progress', priority: 'medium', assignee: 'hp', due: 'Jan 17' },
    { id: 'MKT-6', title: 'Schedule the announcement', status: 'todo', priority: 'low', assignee: 'mv', due: 'Jan 20' },
  ],
  selected: ['MKT-1', 'MKT-3'],
}

const parts: [layer: string, name: string, story: string][] = [
  ['Atom', 'Checkbox', 'components-forms-checkbox'],
  ['Molecule', 'Row', 'molecules-layout-row'],
  ['Organism', 'Issue row', 'organisms-layout-issue-row'],
  ['Template', 'Collection', 'templates-collection'],
]

interface SelectionPanelProps {
  rows: ExampleIssue[]
  edit: (issue: IssueDraft) => void
  remove: (id: string) => void
  clear: () => void
  selectAll: RefObject<HTMLButtonElement | null>
  setStatus: (status: string) => void
}

function SelectionPanel({ rows, edit, remove, clear, selectAll, setStatus }: SelectionPanelProps) {
  const buttons = useRef(new Map<string, HTMLButtonElement | null>())
  const status = rows.every(row => row.status === rows[0]!.status) ? rows[0]?.status : undefined
  function dismiss(index: number) {
    const next = rows[index + 1] || rows[index - 1]
    const target = next ? buttons.current.get(next.id) : selectAll.current
    remove(rows[index]!.id)
    target?.focus()
  }
  return (
    <aside className="shared-side" aria-label="Selected issues">
      <header>
        <div role="status">{rows.length} selected</div>
        <Button kind="ghost" size="sm" aria-label="Clear selection" disabled={!rows.length} onClick={clear}>Clear</Button>
      </header>
      {rows.length > 0 ? (
        <div className="shared-picked">
          {rows.map((issue, index) => (
            <Row key={issue.id} onOpen={() => edit(issue)}
              title={<>
                <span className="shared-key"><StatusIcon status={issue.status} size={12} />{issue.id}</span>
                <span className="shared-title">{issue.title}</span>
              </>}
              trailing={<IconButton icon="close" size="sm" label={'Remove ' + issue.id}
                ref={node => {
                  buttons.current.set(issue.id, node)
                  return () => { buttons.current.delete(issue.id) }
                }}
                onClick={() => dismiss(index)} />} />
          ))}
        </div>
      ) : (
        <div className="shared-empty">
          <EmptyIllustration name="issues" size={56} />
          <span>No issues selected</span>
        </div>
      )}
      {rows.length > 0 && (
        <div className="shared-status">
          Status
          <Select ariaLabel="Status of selected issues" size="sm" options={statuses} width={184} align="end"
            value={status} placeholder="Mixed" onChange={setStatus} />
        </div>
      )}
    </aside>
  )
}

export function SharedSelection() {
  const { issues, selected, setSelected, folded, fold, edit, editing, save, reset, toggle, setSelectedStatus } =
    useIssueExample({ initial, selectCreated: true })
  const selectAll = useRef<HTMLButtonElement>(null)
  const anchor = useRef<string | null>(null)
  const groups = groupIssues(issues)
  const rows = groups.flatMap(group => group.rows)
  const picked = rows.filter(issue => selected.includes(issue.id))
  const ids = JSON.stringify(picked.map(issue => issue.id)).replaceAll(',', ', ')
  const all = selected.length === rows.length

  function changeAll(checked: boolean) {
    anchor.current = null
    setSelected(checked ? rows.map(issue => issue.id) : [])
  }
  function clearSelection() {
    changeAll(false)
    selectAll.current?.focus()
  }
  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      changeAll(true)
    }
  }
  function select(id: string, event: MouseEvent<HTMLButtonElement>) {
    if (event.shiftKey) {
      const visible = groups.flatMap(group => folded[group.value] ? [] : group.rows.map(row => row.id))
      const from = anchor.current === null ? -1 : visible.indexOf(anchor.current)
      const to = visible.indexOf(id)
      if (from >= 0 && to >= 0) {
        const range = visible.slice(Math.min(from, to), Math.max(from, to) + 1)
        setSelected(old => [...new Set([...old, ...range])])
        return
      }
    }
    anchor.current = id
    toggle(id)
  }
  useHotkey('escape', clearSelection, { enabled: !!picked.length })

  return (
    <main className="shared-selection">
      <header className="comp-heading">
        <h1>Shared selection</h1>
        <Button size="sm" aria-label="Reset example" onClick={() => { anchor.current = null; reset() }}>Reset</Button>
      </header>
      <div className="shared-example">
        <div className="shared-panels">
          <div className="shared-list" role="region" aria-label="Issue list" onKeyDown={onListKeyDown}>
            <Collection as="section" title={<>
              <Checkbox ref={selectAll} label="Select all issues" checked={all} indeterminate={!!picked.length && !all}
                onChange={changeAll} />
              My issues <Text tone="muted">{issues.length}</Text>
            </>} actions={<Button size="sm" kind="ghost" icon="plus" onClick={() => edit({})}>New issue</Button>}>
              <IssueGroups groups={groups} folded={folded} fold={fold} selection={issue => ({
                selected: selected.includes(issue.id), selecting: true,
                onSelect: (_, event) => select(issue.id, event), onOpen: () => edit(issue),
              })} />
            </Collection>
          </div>
          <SelectionPanel rows={picked} edit={edit} remove={toggle} clear={clearSelection}
            selectAll={selectAll} setStatus={setSelectedStatus} />
        </div>
        <div className="shared-output">
          <code><span>selectedIds = </span>{ids}</code>
          <IconButton size="sm" icon="copy" label="Copy selected IDs" onClick={() => copyWithToast(ids, 'Issue IDs copied')} />
        </div>
      </div>
      <nav className="shared-parts" aria-label="Component references">
        {parts.map(([layer, name, story]) => (
          <StoryLink key={story} id={story + '--docs'} data-part={layer}>
            <span>{layer}</span>
            <strong>{name} <Icon name="arrowRight" size={12} /></strong>
          </StoryLink>
        ))}
      </nav>
      {editing && <EditIssue issue={editing} onSave={save} onClose={() => edit(null)} />}
    </main>
  )
}
