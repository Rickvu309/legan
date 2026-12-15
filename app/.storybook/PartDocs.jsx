import { useContext, useId, useState } from 'react'
import { DocsContext, DocsPage, Story } from '@storybook/addon-docs/blocks'
import { RESET_STORY_ARGS } from 'storybook/internal/core-events'
import { Button, CodeBlock, Icon, Inline, Select, Tabs, copyWithToast } from '../src/design-system'
import { StoryLink } from '../src/design-system/docs/Guide.jsx'
import { Properties, StoryControls } from './Properties.jsx'
import catalog from 'virtual:legan-parts'
import './PartDocs.css'

// One file supplies both the rendered example and its copyable source.
// Imports target a page one directory below src/pages in the application.
const examples = import.meta.glob('./examples/*.jsx', { eager: true, import: 'default' })
const sources = import.meta.glob('./examples/*.jsx', { eager: true, query: '?raw', import: 'default' })
const modes = [{ id: 'example', label: 'Example' }, { id: 'code', label: 'Code' }, { id: 'playground', label: 'Playground' }]

// CSF expands export names into title case. Keep hand-written labels and acronyms intact.
function storyLabel({ name, moduleExport }) {
  if (moduleExport?.name) return name
  return name.replace(/\bUrl\b/g, 'URL').replace(/ (?:[A-Z][a-z]+)\b/g, word => word.toLowerCase())
}

function ReferenceHeader({ story, statement }) {
  const parts = story.title.split('/')
  const name = parts.pop()
  const [section, ...path] = parts
  return (
    <header className="reference-header">
      <Inline className="reference-path" gap={1.5}>
        <StoryLink id="introduction-overview--docs">Overview</StoryLink>
        <Icon name="chevronRight" size={11} />
        {section === 'Foundations' ? section : <StoryLink id="introduction-atomic-architecture--docs">{section}</StoryLink>}
        {path.length > 0 && <><Icon name="chevronRight" size={11} />{path.join(' / ')}</>}
      </Inline>
      <Inline justify="between" gap={2} wrap>
        <h1 className="reference-title">{name}</h1>
        {statement && <div className="part-import">
          <Button size="sm" icon="copy" title={statement} onClick={() => copyWithToast(statement, 'Import copied')}>Copy import</Button>
        </div>}
      </Inline>
    </header>
  )
}

function Related({ label, titles }) {
  const [expanded, setExpanded] = useState(false)
  if (!titles.length) return null
  const limit = 7
  return (
    <div className="part-related">
      <h3>{label}</h3>
      <Inline gap={2} wrap>
        {(expanded ? titles : titles.slice(0, limit)).map(title =>
          <StoryLink key={title} id={catalog[title].id}>{title.split('/').at(-1)}</StoryLink>
        )}
        {titles.length > limit && (
          <Button size="sm" kind="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show less' : 'Show ' + (titles.length - limit) + ' more'}
          </Button>
        )}
      </Inline>
    </div>
  )
}

function StoryPreview({ story }) {
  return <div className={'reference-story is-' + (story.parameters.layout || 'centered')}>
    <Story of={story.moduleExport} inline autoplay={false} />
  </div>
}

function Foundation({ stories }) {
  const [selected, select] = useState(stories[0].id)
  const current = stories.find(s => s.id === selected) || stories[0]
  const group = useId()
  return (
    <main className="reference reference-foundation sb-unstyled">
      <ReferenceHeader story={stories[0]} />
      {stories.length > 1 && (
        <Tabs label="Examples" value={current.id} onChange={select} variant="line" panelId={group}
          tabs={stories.map(s => ({ id: s.id, label: storyLabel(s) }))} />
      )}
      <div id={group} role={stories.length > 1 ? 'tabpanel' : undefined}
        aria-labelledby={stories.length > 1 ? group + '-' + current.id : undefined}>
        <StoryPreview key={current.id} story={current} />
        {Object.keys(current.initialArgs).length > 0 && <StoryControls key={'controls-' + current.id} story={current} />}
      </div>
    </main>
  )
}

// The story args also supply these passive state previews. Only mount simple controls.
const variants = {
  'Atoms/Actions/Button': ['Primary', 'Secondary', 'Ghost', 'Danger', 'Loading', 'Disabled'],
  'Atoms/Forms/Checkbox': ['Unchecked', 'Checked', 'Disabled'],
  'Atoms/Forms/Input': ['Large', 'Pill', 'Error'],
  'Atoms/Forms/Toggle': ['On', 'Off', 'Large', 'Disabled'],
  'Molecules/Actions/Split button': ['Primary', 'Secondary', 'Danger', 'Disabled'],
  'Molecules/Forms/Select': ['Field', 'Searchable', 'Placeholder', 'Disabled'],
}

function Examples({ stories }) {
  const Component = stories[0].component
  const order = variants[stories[0].title] || []
  const samples = order.map(name => stories.find(s => s.name === name)).filter(Boolean)
  const rest = stories.filter(story => !samples.includes(story))
  return (
    <nav className="reference-states" aria-label="More examples">
      {samples.length > 0 && (
        <div className="reference-variants">
          {samples.map(s => (
            <div className="reference-variant" key={s.id}>
              <div inert aria-hidden="true"><Component {...s.initialArgs} /></div>
              <StoryLink id={s.id}>{storyLabel(s)}</StoryLink>
            </div>
          ))}
        </div>
      )}
      {rest.length > 0 && <div className="reference-more">
        {rest.map(s => <StoryLink key={s.id} id={s.id}>{storyLabel(s)}<Icon name="chevronRight" size={10} /></StoryLink>)}
      </div>}
    </nav>
  )
}

function Reference({ part, stories }) {
  const { channel } = useContext(DocsContext)
  const file = './examples/' + part.example
  const Example = examples[file]
  const code = sources[file].replace(/(from\s+['"])\.\.\/\.\.\/src\/design-system(?=['"])/g, '$1../../design-system').trim()
  const [mode, chooseMode] = useState('example')
  const [selected, select] = useState(stories[0].id)
  const [revision, reset] = useState(0)
  const group = useId()
  const first = stories[0]
  const current = stories.find(s => s.id === selected) || first
  const statement = `import { ${part.exports.join(', ')} } from '../../design-system'`
  function resetExample() {
    if (mode === 'playground') channel.emit(RESET_STORY_ARGS, { storyId: current.id })
    reset(n => n + 1)
  }
  return (
    <article className="reference sb-unstyled">
      <ReferenceHeader story={first} statement={statement} />
      <section className="reference-lab" aria-label="Try the component">
        <div className="reference-toolbar">
          <Tabs label="Example view" tabs={modes} variant="line" panelId={group} value={mode} onChange={chooseMode} />
          {mode !== 'code' && <Button kind="ghost" size="sm" onClick={resetExample}>Reset</Button>}
        </div>
        <div id={group} role="tabpanel" aria-labelledby={group + '-' + mode}>
          {mode === 'example' && (
            <div key={revision} className="reference-sample">
              <Example />
            </div>
          )}
          {mode === 'code' && <CodeBlock code={code} filename={part.example} language="jsx" />}
          {mode === 'playground' && (
            <div className="reference-play" key={current.id}>
              <Inline gap={2} wrap justify="between" className="reference-choice">
                {stories.length > 1 && <Select value={current.id} onChange={select} ariaLabel="State"
                  options={stories.map(s => ({ value: s.id, label: s.name === 'Playground' ? 'Default' : storyLabel(s) }))} />}
                <StoryLink id={current.id}>Open story <Icon name="arrowRight" /></StoryLink>
              </Inline>
              <StoryPreview story={current} key={revision} />
              <StoryControls story={current} />
            </div>
          )}
        </div>
      </section>
      {stories.length > 1 && (
        <Examples stories={stories.slice(1)} />
      )}
      <Properties story={first} />
      {(part.uses.length > 0 || part.usedBy.length > 0) && (
        <details className="reference-related">
          <summary>Related components</summary>
          <Related label="Uses" titles={part.uses} />
          <Related label="Used by" titles={part.usedBy} />
        </details>
      )}
    </article>
  )
}

export function PartDocs() {
  const context = useContext(DocsContext)
  const stories = context.componentStories().filter(s => s.tags.includes('autodocs'))
  const title = stories[0]?.title
  if (title?.startsWith('Foundations/')) return <Foundation key={title} stories={stories} />
  const part = catalog[title]
  return part ? <Reference key={title} part={part} stories={stories} /> : <DocsPage />
}
