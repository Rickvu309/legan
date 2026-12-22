import { useId, useLayoutEffect, useState } from 'react'
import {
  Button, Checkbox, CodeBlock, Collection, Frame, Icon, Inline, IssueRow, Row,
  SegmentedControl, Stack, Tabs, Text, useDesignSystem,
} from '../index.ts'
import type { ResolvedTheme } from '../provider/DesignSystemProvider.tsx'
import {
  EditIssue, groupIssues, IssueGroups, useIssueExample,
  type ExampleIssue, type IssueExampleSnapshot, type IssueSelection, type SavedIssue,
} from './IssueExample.tsx'
import './Composition.css'

interface Layer {
  id: string
  label: string
  part: string
  story: string
  parts: [name: string, story: string][]
  code: string
}

export interface CompositionSnapshot extends IssueExampleSnapshot {
  value?: string
  format?: string
  view?: string
}

const layers: Layer[] = [
  {
    id: 'atoms', label: 'Atoms', part: 'Checkbox', story: 'components-forms-checkbox--playground',
    parts: [['Color roles', 'foundations-color--palette'], ['Corner radius', 'foundations-radius-and-elevation--radius']],
    code: `import { Checkbox } from '../index.ts'

<Checkbox
  label="Select ADV-1"
  checked={selected}
  onChange={setSelected}
/>`,
  },
  {
    id: 'molecules', label: 'Molecules', part: 'Row', story: 'molecules-layout-row--playground',
    parts: [['Checkbox', 'components-forms-checkbox--playground'], ['Icon', 'atoms-primitives-icon--playground']],
    code: `import { Row } from '../index.ts'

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
    code: `import { IssueRow } from '../index.ts'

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
    code: `import { Collection, IssueRow } from '../index.ts'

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
    code: `import { Frame, Collection, IssueRow } from '../index.ts'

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

const views = [{ id: 'all', label: 'All issues' }, { id: 'in-progress', label: 'In progress' }, { id: 'todo', label: 'Todo' }]
const formats = [{ id: 'preview', label: 'Preview' }, { id: 'code', label: 'Code' }]
const storyHref = (id: string) => './?path=/story/' + id

type Example = ReturnType<typeof useExample>

interface PreviewProps {
  layer: string
  example: Example
  local?: boolean
  theme?: ResolvedTheme
}

function Preview({ layer, example, local, theme }: PreviewProps) {
  const { issues, selected, toggle, edit, view, changeView, folded, fold } = example
  const first = issues[0]!
  const selection = (issue: ExampleIssue): IssueSelection => ({
    selected: selected.includes(issue.id), selecting: !!selected.length, onSelect: () => toggle(issue.id), onOpen: () => edit(issue),
  })
  if (layer === 'pages') {
    const src = local ? '?in#/issues' : './iframe.html?viewMode=story&id=pages--my-issues&globals=theme:' + theme
    return <iframe className="comp-page" title="Issues page" src={src} />
  }
  if (layer === 'atoms') return (
    <Stack align="center" gap={5} className="comp-atom">
      <label className="comp-atom-label">
        <Checkbox label="Select ADV-1" checked={selected.includes(first.id)} onChange={() => toggle(first.id)} />
        Select ADV-1
      </label>
      <Text as="code" mono size="xs" tone="muted">checked=&#123;{String(selected.includes(first.id))}&#125;</Text>
    </Stack>
  )
  if (layer === 'molecules' || layer === 'organisms') return (
    <div className="comp-single">
      {layer === 'molecules'
        ? <Row title={first.title} selectLabel="Select ADV-1" {...selection(first)} />
        : <IssueRow {...first} {...selection(first)} />}
    </div>
  )
  const shown = issues.filter(issue => view === 'all' || issue.status === view)
  return (
    <Frame className="comp-frame">
      <Collection as="section" title="My issues" tabs={views} value={view} onChange={changeView}
        actions={<Button kind="ghost" icon="plus" onClick={() => edit({ status: view === 'all' ? 'todo' : view })}>New issue</Button>}
        tools={selected.length > 0 && <Button kind="ghost" className="comp-clear" onClick={example.clear} aria-label={`Clear selection, ${selected.length} selected`}><span>{selected.length}<span className="comp-selected-label"> selected</span></span><Icon name="close" size={10} /></Button>}>
        <IssueGroups groups={groupIssues(shown)} folded={folded} fold={fold} selection={selection} />
        {!shown.length && <div className="comp-no-results">No issues in this view.</div>}
      </Collection>
    </Frame>
  )
}

function useExample(snapshot?: CompositionSnapshot) {
  const [value, setValue] = useState(snapshot?.value ?? 'atoms')
  const [format, setFormat] = useState(snapshot?.format ?? 'preview')
  const list = useIssueExample({ snapshot })
  const { issues, selected, folded } = list
  const [view, changeView] = useState(snapshot?.view ?? 'all')
  useLayoutEffect(() => {
    if (snapshot) Object.assign(snapshot, { value, format, issues, selected, view, folded })
  }, [snapshot, value, format, issues, selected, view, folded])

  return {
    ...list, value, setValue, format, setFormat, view, changeView,
    save: (issue: SavedIssue) => {
      list.save(issue)
      if (view !== 'all' && view !== issue.status) changeView('all')
    },
    reset: () => { list.reset(); changeView('all') },
  }
}

export interface CompositionProps {
  local?: boolean
}

export function Composition({ local = false }: CompositionProps) {
  const example = useExample()
  return <Explorer local={local} example={example} />
}

interface ExplorerProps {
  local: boolean
  example: Example
}

function Explorer({ local, example }: ExplorerProps) {
  const { theme = 'light' } = useDesignSystem()
  const id = useId()
  const { value, setValue, format, setFormat } = example
  const index = layers.findIndex(l => l.id === value)
  const layer = layers[index]!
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

const overview: CompositionSnapshot = { selected: [] }
export function IssuePreview() {
  const example = useExample(overview)
  return (
    <div className="comp-preview">
      <Preview layer="templates" example={example} />
      {example.editing && <EditIssue issue={example.editing} onSave={example.save} onClose={() => example.edit(null)} />}
    </div>
  )
}
