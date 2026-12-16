import { useState } from 'react'
import { Avatar, Badge, Button, Checkbox, Field, FormDialog, Input, Menu, openDialog, PropertyList, PropertyRow, PropertySection, Tabs, Text, Toggle, usePopover, Dialog } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { hasUnsavedVersion, saveVersion, setDocProps } from './docActions.js'
import { ago } from './docModel.js'
import { projectName, taskHref, tasksFor, taskTitle, useProjects, useTasks } from './lookups.js'
import { actions } from '../../shell/actions.js'

export const formatSummary = f => `${f.paper}, ${f.font} ${f.size} pt`
// Every template prints on A4, so cards name only the type, which fits their single line.
export const typeSummary = f => `${f.font} ${f.size} pt`
export const marginSummary = m => `${m.top}, ${m.right}, ${m.bottom}, ${m.left} mm`

function MenuRow({ icon, label, value, placeholder, items, width = 260, search }) {
  const p = usePopover()
  return (
    <>
      <PropertyRow ref={p.ref} icon={icon} label={label} placeholder={placeholder} onClick={p.toggle} aria-expanded={p.open}>{value}</PropertyRow>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} width={width} search={search} label={label} />}
    </>
  )
}

export function confirmTemplate(doc, template, templates) {
  const apply = () => setDocProps(doc.id, {
    template: template.id, guidelines: template.guidelines, exportError: null,
    fields: Object.fromEntries(template.fields.map(f => [f.id, doc.fields?.[f.id] || ''])),
  })
  const current = templates.find(t => t.id === doc.template)
  if (!doc.blocks.some(b => b.text || b.rows)) return apply()
  openDialog(close => (
    <Dialog title={`Switch to ${template.name}?`} onClose={close} width={440}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={() => { apply(); close() }}>Switch template</Button></>}>
      <Text as="p" tone="body">Your content stays. Header fields, page format and Word export follow {template.name} instead of {current?.name || 'the current template'}.</Text>
    </Dialog>
  ))
}

function Details({ doc, template, showAuthors, onShowAuthors }) {
  const templates = useStore(s => s.docTemplates)
  const guidelines = useStore(s => s.docGuidelines)
  const projects = useProjects()
  const tasks = useTasks()
  const options = tasksFor(tasks, doc.project)
  const leganBlocks = doc.blocks.filter(b => b.by === 'legan').length
  const toggleGuide = id => setDocProps(doc.id, { guidelines: doc.guidelines?.includes(id) ? doc.guidelines.filter(g => g !== id) : [...(doc.guidelines || []), id] })
  const f = template.format
  return (
    <PropertyList className="bd-props">
      <PropertySection title="Document">
        <MenuRow icon="file" label="Template" value={template.name}
          items={templates.map(t => ({ id: t.id, label: t.name, checked: t.id === template.id, onSelect: () => t.id !== template.id && confirmTemplate(doc, t, templates) }))} />
        <MenuRow icon="projects" label="Project" value={doc.project && projectName(projects, doc.project)} placeholder="Add to project" search
          items={[{ id: 'none', label: 'No project', checked: !doc.project, onSelect: () => setDocProps(doc.id, { project: null, task: null }) },
            ...projects.map(p => ({ id: p.id, label: p.name, icon: 'projects', checked: p.id === doc.project, onSelect: () => setDocProps(doc.id, { project: p.id, task: null }) })),
            ...actions.newBetaProject ? [{ separator: true }, { id: 'new', label: 'New project…', icon: 'plus',
              onSelect: () => actions.newBetaProject().then(id => id && setDocProps(doc.id, { project: id, task: null })) }] : []]} />
        <MenuRow icon="issue" label="Task" value={doc.task && `${doc.task} ${taskTitle(tasks, doc.task)}`} placeholder="Link a task" search
          items={[{ id: 'none', label: 'No task', checked: !doc.task, onSelect: () => setDocProps(doc.id, { task: null }) },
            ...options.map(t => ({ id: t.id, label: `${t.id} ${t.title}`, icon: 'issue', checked: t.id === doc.task, onSelect: () => setDocProps(doc.id, { task: t.id }) })),
            ...options.length ? [] : [{ id: 'hint', label: doc.project ? 'This project has no tasks yet' : 'Add the document to a project first', disabled: true }]]} />
        {doc.task && <a className="bd-task-link type-caption" href={taskHref(doc.task)}>Open {doc.task}</a>}
      </PropertySection>
      <PropertySection title="Guidelines">
        {guidelines.map(g => {
          const on = !!doc.guidelines?.includes(g.id)
          return (
            <div key={g.id} className="bd-guide">
              <Checkbox checked={on} label={g.name} onChange={() => toggleGuide(g.id)} />
              <span className="bd-guide-text">
                <Text tone={on ? 'heading' : 'body'}>{g.name}</Text>
                <Text variant="caption" tone="muted" className="bd-clamp" title={g.text}>{g.text}</Text>
              </span>
            </div>
          )
        })}
      </PropertySection>
      <PropertySection title="Page format">
        <PropertyRow icon="file" label="Paper">{`${f.paper}, ${f.width} × ${f.height} mm`}</PropertyRow>
        <PropertyRow icon="display" label="Margins">{`Margins ${marginSummary(f.margins)}`}</PropertyRow>
        <PropertyRow icon="edit" label="Type">{`${f.font}, ${f.size} pt, line ${f.line}`}</PropertyRow>
        <Text as="p" variant="caption" tone="muted" className="bd-props-note">{template.standard === 'Nghị định 30/2020/NĐ-CP' ? 'Follows Nghị định 30/2020/NĐ-CP, Phụ lục I.' : template.standard + '. Word export uses these settings.'}</Text>
      </PropertySection>
      <PropertySection title="Attribution">
        <div className="bd-toggle-row">
          <Text>Highlight Legan’s text</Text>
          <Toggle size="sm" checked={showAuthors} onChange={onShowAuthors} label="Highlight Legan’s text" />
        </div>
        <Text as="p" variant="caption" tone="muted" className="bd-props-note">{leganBlocks ? `${leganBlocks} of ${doc.blocks.length} blocks were written by Legan.` : 'No blocks written by Legan.'}</Text>
      </PropertySection>
    </PropertyList>
  )
}

function SaveVersionDialog({ id, close }) {
  const [note, setNote] = useState('')
  return (
    <FormDialog title="Save version" onClose={close} submitLabel="Save version" onSubmit={() => { saveVersion(id, note); close() }}>
      <Field label="What changed">
        <Input autoFocus value={note} placeholder="For example: Updated the legal basis" onChange={e => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  )
}

function History({ doc, selected }) {
  const me = useStore(s => s.session.me)
  const unsaved = hasUnsavedVersion(doc)
  const open = n => navigate(`/beta/doc/${doc.id}?panel=history${n ? '&v=' + n : ''}`, { replace: true })
  return (
    <div className="bd-history">
      <div className="bd-history-head">
        <Text weight="medium" tone="heading">{doc.versions.length} {doc.versions.length === 1 ? 'version' : 'versions'}</Text>
        <Button size="sm" disabled={!unsaved} onClick={() => openDialog(close => <SaveVersionDialog id={doc.id} close={close} />)}>Save version</Button>
      </div>
      {unsaved && (
        <div className="bd-version is-draft">
          <Avatar id={me} size={18} />
          <span className="bd-version-text">
            <Text weight="medium" tone="heading">Unsaved edits</Text>
            <Text variant="caption" tone="muted">Since version {doc.versions[0]?.n || 0}. Saved automatically, not yet a version.</Text>
          </span>
        </div>
      )}
      <div role="listbox" aria-label="Versions" className="bd-versions">
        {doc.versions.map((v, i) => (
          <button key={v.n} type="button" role="option" aria-selected={v.n === selected} className="bd-version" onClick={() => open(v.n === selected ? null : v.n)}>
            <Avatar id={v.by === 'legan' ? 'legan' : me} size={18} />
            <span className="bd-version-text">
              <span className="bd-version-title">
                <Text weight="medium" tone="heading">Version {v.n}</Text>
                {i === 0 && !unsaved && <Badge size="sm">Current</Badge>}
              </span>
              <Text className="bd-clamp">{v.note}</Text>
              <Text variant="caption" tone="muted">{v.by === 'legan' ? 'Legan' : 'You'}, {ago(v.at)}</Text>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function Inspector({ doc, template, tab, selected, showAuthors, onShowAuthors }) {
  const setTab = t => navigate(`/beta/doc/${doc.id}${t === 'history' ? '?panel=history' : '?panel=details'}`, { replace: true })
  return (
    <aside className="bd-inspector" aria-label="Document details">
      <div className="bd-inspector-tabs">
        <Tabs label="Inspector" value={tab} onChange={setTab} tabs={[{ id: 'details', label: 'Details' }, { id: 'history', label: 'History', count: doc.versions.length }]} />
      </div>
      <div className="bd-inspector-body">
        {tab === 'history'
          ? <History doc={doc} selected={selected} />
          : <Details doc={doc} template={template} showAuthors={showAuthors} onShowAuthors={onShowAuthors} />}
      </div>
    </aside>
  )
}
