import { useId, useLayoutEffect, useState } from 'react'
import {
  Button, Checkbox, CodeBlock, Collection, Collapse, Field, FormDialog, Frame, GroupHead, Icon, Inline,
  Input, IssueRow, Row, SegmentedControl, Select, Stack, StatusIcon, Tabs, Text, useDesignSystem,
} from '../index.js'
import './Composition.css'

const layers = [
  {
    id: 'atoms', label: 'Atoms', part: 'Checkbox', story: 'components-forms-checkbox--playground',
    parts: [['Color roles', 'foundations-color--palette'], ['Corner radius', 'foundations-radius-and-elevation--radius']],
    code: `import { Checkbox } from '../../design-system'

<Checkbox
  label="Select MKT-1"
  checked={selected}
  onChange={setSelected}
/>`,
  },
  {
    id: 'molecules', label: 'Molecules', part: 'Row', story: 'molecules-layout-row--playground',
    parts: [['Checkbox', 'components-forms-checkbox--playground'], ['Icon', 'atoms-primitives-icon--playground']],
    code: `import { Row } from '../../design-system'

<Row
  title={issue.title}
  selected={selected}
  onSelect={setSelected}
  onOpen={() => edit(issue)}
/>`,
  },
  {
    id: 'organisms', label: 'Organisms', part: 'IssueRow', story: 'organisms-layout-issue-row--playground',
    parts: [['Row', 'molecules-layout-row--playground'], ['StatusIcon', 'components-data-display-status--playground'], ['Avatar', 'components-data-display-avatar--playground']],
    code: `import { IssueRow } from '../../design-system'

<IssueRow
  id={issue.id}
  title={issue.title}
  status={issue.status}
  priority={issue.priority}
  assignee={issue.assignee}
  selected={selected}
  onSelect={setSelected}
  onOpen={() => edit(issue)}
/>`,
  },
  {
    id: 'templates', label: 'Templates', part: 'Collection', story: 'templates-collection--playground',
    parts: [['Panel', 'layout-panel--playground'], ['Tabs', 'components-navigation-tabs--playground'], ['IssueRow', 'organisms-layout-issue-row--playground']],
    code: `import { Collection, IssueRow } from '../../design-system'

<Collection
  title="My issues" tabs={tabs}
  value={view} onChange={setView}
  actions={createButton}
>
  {issues.map(issue => (
    <IssueRow key={issue.id} {...issue} />
  ))}
</Collection>`,
  },
  {
    id: 'pages', label: 'Pages', part: 'My issues', story: 'pages--my-issues',
    parts: [['Frame', 'templates-frame--playground'], ['Collection', 'templates-collection--playground'], ['FormDialog', 'templates-form-dialog--playground']],
    code: `import { Frame, Collection, IssueRow } from '../../design-system'

function IssuesPage({ navigation, sidebar, issues, open }) {
  return (
    <Frame navigation={navigation} sidebar={sidebar}>
      <Collection title="My issues">
        {issues.map(issue => (
          <IssueRow key={issue.id} {...issue}
            onOpen={() => open(issue.id)} />
        ))}
      </Collection>
    </Frame>
  )
}`,
  },
]

const examples = [
  { id: 'MKT-1', title: 'Draft the launch email', status: 'in-progress', priority: 'high', assignee: 'ln', due: 'Jan 15', labels: [{ name: 'Email', color: 'var(--email)' }] },
  { id: 'MKT-2', title: 'Review the pricing page', status: 'in-progress', priority: 'medium', assignee: 'mv', due: 'Jan 16' },
  { id: 'MKT-3', title: 'Prepare the launch brief', status: 'todo', priority: 'low', assignee: 'hp', due: 'Jan 18', labels: [{ name: 'Brief', color: 'var(--pending)' }] },
  { id: 'MKT-4', title: 'Confirm the release date', status: 'todo', priority: 'none', assignee: null, due: 'Jan 19' },
]
const statuses = [{ value: 'in-progress', label: 'In progress' }, { value: 'todo', label: 'Todo' }, { value: 'done', label: 'Done' }]
const views = [{ id: 'all', label: 'All issues' }, { id: 'in-progress', label: 'In progress' }, { id: 'todo', label: 'Todo' }]
const formats = [{ id: 'preview', label: 'Preview' }, { id: 'code', label: 'Code' }]
const storyHref = id => './?path=/story/' + id

function EditIssue({ issue, onSave, onClose }) {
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

function Preview({ layer, example, local, theme }) {
  const { issues, selected, toggle, edit, view, changeView, folded, fold } = example
  const first = issues[0]
  const selection = issue => ({
    selected: selected.includes(issue.id), selecting: !!selected.length, onSelect: () => toggle(issue.id), onOpen: () => edit(issue),
  })
  if (layer === 'pages') {
    const src = local ? '?in#/issues' : './iframe.html?viewMode=story&id=pages--my-issues&globals=theme:' + theme
    return <iframe className="comp-page" title="Issues page" src={src} />
  }
  if (layer === 'atoms') return (
    <Stack align="center" gap={5} className="comp-atom">
      <label className="comp-atom-label">
        <Checkbox label="Select MKT-1" checked={selected.includes(first.id)} onChange={() => toggle(first.id)} />
        Select MKT-1
      </label>
      <Text as="code" mono size="xs" tone="muted">checked=&#123;{String(selected.includes(first.id))}&#125;</Text>
    </Stack>
  )
  if (layer === 'molecules' || layer === 'organisms') return (
    <div className="comp-single">
      {layer === 'molecules'
        ? <Row title={first.title} selectLabel="Select MKT-1" {...selection(first)} />
        : <IssueRow {...first} {...selection(first)} />}
    </div>
  )
  const shown = issues.filter(issue => view === 'all' || issue.status === view)
  return (
    <Frame className="comp-frame">
      <Collection as="section" title="My issues" tabs={views} value={view} onChange={changeView}
        actions={<Button kind="primary" icon="plus" onClick={() => edit({ status: view === 'all' ? 'todo' : view })}>New issue</Button>}
        tools={selected.length > 0 && <Button kind="ghost" className="comp-clear" onClick={example.clear} aria-label={`Clear selection, ${selected.length} selected`}><span>{selected.length}<span className="comp-selected-label"> selected</span></span><Icon name="close" size={10} /></Button>}>
        {statuses.map(({ value, label }) => {
          const rows = shown.filter(issue => issue.status === value)
          if (!rows.length) return null
          return <div key={value}>
            <GroupHead label={label} glyph={<StatusIcon status={value} />} count={rows.length}
              open={!folded[value]} onToggle={() => fold(value)} />
            <Collapse open={!folded[value]}>
              {rows.map(issue => <IssueRow key={issue.id} {...issue} {...selection(issue)} />)}
            </Collapse>
          </div>
        })}
        {!shown.length && <div className="comp-no-results">No issues in this view.</div>}
      </Collection>
    </Frame>
  )
}

function useExample(snapshot) {
  const [value, setValue] = useState(snapshot?.value ?? 'atoms')
  const [format, setFormat] = useState(snapshot?.format ?? 'preview')
  const [issues, setIssues] = useState(snapshot?.issues ?? examples)
  const [selected, setSelected] = useState(snapshot?.selected ?? ['MKT-1'])
  const [view, changeView] = useState(snapshot?.view ?? 'all')
  const [folded, setFolded] = useState(snapshot?.folded ?? {})
  const [editing, edit] = useState(null)
  useLayoutEffect(() => {
    if (snapshot) Object.assign(snapshot, { value, format, issues, selected, view, folded })
  }, [snapshot, value, format, issues, selected, view, folded])

  function save(issue) {
    setIssues(rows => issue.id
      ? rows.map(row => row.id === issue.id ? issue : row)
      : [...rows, { ...issue, id: 'MKT-' + (rows.length + 1), priority: 'none', assignee: null }])
    if (view !== 'all' && view !== issue.status) changeView('all')
    setFolded(old => ({ ...old, [issue.status]: false }))
    edit(null)
  }
  return {
    value, setValue, format, setFormat,
    issues, selected, view, changeView, folded, edit, editing, save,
    fold: key => setFolded(old => ({ ...old, [key]: !old[key] })),
    toggle: id => setSelected(old => old.includes(id) ? old.filter(item => item !== id) : [...old, id]),
    clear: () => setSelected([]),
    reset: () => { setIssues(examples); setSelected(['MKT-1']); changeView('all'); setFolded({}) },
  }
}

export function Composition({ local = false }) {
  const example = useExample()
  return <Explorer local={local} example={example} />
}

function Explorer({ local, example }) {
  const { theme = 'light' } = useDesignSystem()
  const id = useId()
  const { value, setValue, format, setFormat } = example
  const index = layers.findIndex(l => l.id === value)
  const layer = layers[index]
  const page = value === 'pages'
  return (
    <section className="comp" aria-label="Atomic design explorer">
      <header className="comp-heading"><h1>Composition</h1></header>
      <Tabs label="Design layers" tabs={layers}
        panelId={id} value={value} onChange={setValue} variant="line" className="comp-steps" />
      <div role="tabpanel" id={id} aria-labelledby={`${id}-${value}`} className="comp-explorer">
        <div className="comp-stage">
          <Inline justify="between" className="comp-bar">
            <SegmentedControl options={formats} value={format} onChange={setFormat} label="Example format" />
            {!page && <Button kind="ghost" size="sm" onClick={example.reset}>Reset example</Button>}
          </Inline>
          <div className={'comp-preview' + (page ? ' is-page' : '')}>
            {format === 'code'
              ? <CodeBlock code={layer.code} filename={page ? 'IssuesPage.jsx' : layer.part + 'Example.jsx'} language="jsx" />
              : <Preview layer={value} example={example} local={local} theme={theme} />}
          </div>
        </div>
        <div className="comp-notes">
          <h2>{layer.part}</h2>
          <div className="comp-parts">
            <Text as="h3" size="xs" weight="medium" tone="muted">{index === 0 ? 'Foundations' : 'Built with'}</Text>
            <Inline gap={1.5} wrap>
              {layer.parts.map(([name, story]) => local
                ? <code key={name}>{name}</code>
                : <a key={name} target="_top" href={storyHref(story)}>{name}</a>)}
            </Inline>
          </div>
          {(!local || page) && <a className="comp-open" href={local ? '?in#/issues' : storyHref(layer.story)} target="_top">
            {page ? 'Open full page' : 'Open playground'} <Icon name="arrowRight" />
          </a>}
        </div>
      </div>
      {example.editing && <EditIssue issue={example.editing} onSave={example.save} onClose={() => example.edit(null)} />}
    </section>
  )
}

// Keep edits when the manager remounts MDX on a theme change.
const overview = { selected: [] }
export function IssuePreview() {
  const example = useExample(overview)
  return (
    <div className="comp-preview">
      <Preview layer="templates" example={example} />
      {example.editing && <EditIssue issue={example.editing} onSave={example.save} onClose={() => example.edit(null)} />}
    </div>
  )
}

export function SharedSelection() {
  const [selected, setSelected] = useState(true)
  const issue = examples[0]
  const props = { selected, onSelect: setSelected, selecting: true }
  return (
    <Stack className="comp-shared" gap={5}>
      <Inline justify="between">
        <h1>Shared selection</h1>
        <Text role="status" tone="muted">{selected ? '1 selected' : 'None selected'}</Text>
      </Inline>
      <section aria-label="Checkbox">
        <h2>Checkbox</h2>
        <Inline as="label" className="comp-atom-label">
          <Checkbox label="Select MKT-1" checked={selected} onChange={setSelected} />
          MKT-1
        </Inline>
      </section>
      <section aria-label="Row">
        <h2>Row</h2>
        <Row {...props} title={issue.title} selectLabel="Select MKT-1" />
      </section>
      <section aria-label="Issue row">
        <h2>Issue row</h2>
        <IssueRow {...props} {...issue} />
      </section>
      <section aria-label="Collection">
        <h2>Collection</h2>
        <Collection as="section" title="My issues">
          <IssueRow {...props} {...issue} />
        </Collection>
      </section>
    </Stack>
  )
}
