import { Fragment, useMemo, useState } from 'react'
import {
  Button, Collapse, Collection, Crumbs, EmptyState, GroupHead, Icon, IconButton, Menu, Panel, PropertyList, PropertyRow, Row,
  Textarea, Toggle, copyWithToast, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { pageLink } from '../pageLink.js'
import { DocumentsTab } from './Documents.jsx'
import { dayOf, deleteProject, formatDate, newTask, patchProject, setContext, useWork } from './model.js'
import { FileIcon, Owner, RunBadge, TASK_STATUS, TaskStatus, useUpload } from './parts.jsx'

const TABS = ['overview', 'tasks', 'documents']

export function ProjectPage({ params, query }) {
  const project = useStore(s => s.betaProjects.find(p => p.id === params.id))
  const work = useWork()
  if (!project) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Projects', to: '/beta/projects' }, { label: 'Not found' }]} />}>
        <EmptyState icon="project" title="Project not found" text="It may have been deleted.">
          <Button kind="primary" onClick={() => navigate('/beta/projects')}>Back to projects</Button>
        </EmptyState>
      </Panel>
    )
  }
  const tab = TABS.includes(query.tab) ? query.tab : 'overview'
  const tasks = work.tasks.filter(t => t.project === project.id)
  const head = {
    className: 'bp-project',
    title: <Crumbs items={[{ label: 'Projects', to: '/beta/projects' }, { label: project.name }]} after={<MoreMenu p={project} />} />,
    label: 'Project',
    create: { label: 'New task', onClick: () => newTask(project.id) },
    tabs: [
      { id: 'overview', label: 'Overview' },
      { id: 'tasks', label: 'Tasks', count: tasks.length || null },
      { id: 'documents', label: 'Documents', count: project.files.length || null },
    ],
    value: tab,
    onChange: t => navigate(`/beta/project/${project.id}` + (t === 'overview' ? '' : '?tab=' + t)),
  }
  if (tab === 'documents') return <DocumentsTab key={project.id} p={project} head={head} fileId={query.file} />
  if (tab === 'tasks') return <TasksTab p={project} head={head} tasks={tasks} />
  return <Overview p={project} head={head} tasks={tasks} work={work} />
}

function MoreMenu({ p }) {
  const pop = usePopover()
  return (
    <span className="bp-crumb-acts">
      <IconButton ref={pop.ref} icon="more" size="sm" label="Project options" pressed={pop.open} onClick={pop.toggle} />
      {pop.open && <Menu anchor={pop.anchor} onClose={pop.close} width={220} items={[
        { id: 'task', label: 'New task in this project', icon: 'plus', onSelect: () => newTask(p.id) },
        { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink('/beta/project/' + p.id), 'Link copied') },
        { separator: true },
        { id: 'delete', label: 'Delete project', icon: 'trash', danger: true, onSelect: () => { deleteProject(p.id); navigate('/beta/projects') } },
      ]} />}
    </span>
  )
}

function Editable({ value, onChange, className, placeholder, label, multiline, fallback }) {
  return (
    <Textarea bare autoSize rows={1} className={className} placeholder={placeholder} aria-label={label} value={value}
      onChange={e => onChange(multiline ? e.target.value : e.target.value.replace(/\n/g, ' '))}
      onKeyDown={e => {
        if (!multiline && e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur() }
      }}
      onBlur={() => { if (fallback && !value.trim()) onChange(fallback) }} />
  )
}

function Section({ title, count, action, children }) {
  return (
    <section className="bp-sec" aria-label={title}>
      <header className="bp-sec-head">
        <span className="bp-sec-title">{title}{count > 0 && <span className="bp-sec-count">{count}</span>}</span>
        <span className="spacer" />
        {action}
      </header>
      {children}
    </section>
  )
}

function Card({ title, children }) {
  const [open, setOpen] = useState(true)
  return (
    <section className="bp-card" aria-label={title}>
      <header className="bp-card-head">
        <button type="button" className="bp-card-title" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          {title}<Icon name="caretDown" className={open ? '' : 'bp-shut'} />
        </button>
      </header>
      {open && <div className="bp-card-body">{children}</div>}
    </section>
  )
}

const byNewest = (a, b) => b.at - a.at

function Overview({ p, head, tasks, work }) {
  const set = changes => patchProject(p.id, changes)
  const goTab = t => head.onChange(t)
  // Chosen files upload on the Documents tab, where their progress shows.
  const upload = useUpload(p.id, () => goTab('documents'))
  const used = p.files.filter(f => f.usedByLegan)
  const recent = useMemo(() => [...p.files].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 4), [p.files])
  const open = tasks.filter(t => t.status !== 'done')
  const outputs = useMemo(() => [
    ...work.docs.filter(d => d.project === p.id).map(d => ({ ...d, href: '#/beta/doc/' + d.id, icon: 'docRow', type: 'Document' })),
    ...work.decks.filter(d => d.project === p.id).map(d => ({ ...d, href: '#/beta/deck/' + d.id, icon: 'bpSlides', type: 'Deck' })),
  ].map(d => ({ ...d, at: new Date(d.updatedAt).getTime() })).sort(byNewest), [work, p.id])
  const allUsed = p.files.length > 0 && used.length === p.files.length

  return (
    <Collection {...head}>
      <div className="bp-detail">
        <div className="bp-main">
          <div className="bp-tile"><Icon name="project" /></div>
          <Editable className="bp-title type-title" value={p.name} label="Project name" placeholder="Project name" fallback="Untitled project"
            onChange={name => set({ name })} />
          <Editable className="bp-client" value={p.client || ''} label="Client" placeholder="Add a client" onChange={client => set({ client })} />
          <Editable className="bp-desc type-reading" multiline value={p.description || ''} label="Description" placeholder="Add a description…"
            onChange={description => set({ description })} />
          <div className="bp-quick">
            <Button icon="plus" onClick={() => newTask(p.id)}>New task in this project</Button>
            <Button icon="bpUpload" onClick={upload.choose}>Add documents</Button>
            {upload.input}
          </div>

          <Section title="Context" count={p.files.length}
            action={p.files.length > 0 && <Button kind="ghost" size="sm" onClick={() => goTab('documents')}>View all</Button>}>
            <div className="bp-context-card">
              <span className="bp-context-icon"><Icon name="sparkle" /></span>
              <div>
                <p className="bp-context-lead">{contextLead(p.files.length, used.length)}</p>
                <p className="bp-context-note">{p.files.length
                  ? 'Whenever Legan works on a task in this project, it reads the documents that are switched on.'
                  : 'Add the briefs, contracts and data for this work. Whenever Legan works on a task in this project, it reads them first.'}</p>
              </div>
            </div>
            {recent.map(f => (
              <Row key={f.id} className="bp-orow" title={f.name} leading={<FileIcon kind={f.kind} />}
                href={`#/beta/project/${p.id}?tab=documents&file=${f.id}`}
                trailing={<span className="bp-muted bp-otrail">{formatDate(f.addedAt)}</span>} />
            ))}
          </Section>

          <Section title="Tasks" count={tasks.length}
            action={tasks.length > 0 && <Button kind="ghost" size="sm" onClick={() => goTab('tasks')}>View all</Button>}>
            {open.slice(0, 5).map(t => <TaskRow key={t.id} t={t} className="bp-orow" />)}
            {!open.length && (
              <p className="bp-none">{tasks.length
                ? 'All tasks in this project are done.'
                : 'No tasks yet. Do one yourself or hand it to Legan, and it shows up here.'}</p>
            )}
          </Section>

          <Section title="Documents and decks" count={outputs.length}>
            {outputs.map(d => (
              <Row key={d.id} className="bp-orow" title={d.title} href={d.href} leading={<Icon name={d.icon} className="bp-output-icon" />}
                trailing={<span className="bp-muted bp-otrail">{d.type}, edited {formatDate(dayOf(d.at))}</span>} />
            ))}
            {!outputs.length && <p className="bp-none">Documents and decks you or Legan write for this project show up here.</p>}
          </Section>
        </div>

        <aside className="bp-insp" aria-label="Project details">
          <Card title="Properties">
            <PropertyList className="bp-plist">
              <Prop label="Client"><PropertyRow icon="person" placeholder="No client">{p.client}</PropertyRow></Prop>
              <Prop label="Created"><PropertyRow icon="calendar">{formatDate(p.createdAt)}</PropertyRow></Prop>
              <Prop label="Open tasks"><PropertyRow icon="issues" placeholder="No open tasks">{open.length ? String(open.length) : null}</PropertyRow></Prop>
              <Prop label="Documents"><PropertyRow icon="file" placeholder="No documents">{p.files.length ? String(p.files.length) : null}</PropertyRow></Prop>
            </PropertyList>
          </Card>
          <Card title="Context">
            {p.files.length ? (
              <>
                <label className="bp-ctx-row">
                  <span>
                    <span className="bp-ctx-title">Use all documents</span>
                    <span className="bp-ctx-sub">{used.length ? `${used.length} of ${p.files.length} used by Legan` : 'None used by Legan'}</span>
                  </span>
                  <Toggle label="Use all documents as context" checked={allUsed} onChange={on => setContext(p.id, p.files.map(f => f.id), on)} />
                </label>
                <p className="bp-card-note">Turn a document off to keep Legan from reading it. You can change this for each file on the Documents tab.</p>
              </>
            ) : (
              <p className="bp-card-note">No documents yet. The documents you add become Legan’s context for this project.</p>
            )}
          </Card>
        </aside>
      </div>
    </Collection>
  )
}

function contextLead(total, used) {
  if (!total) return 'Legan has no context for this project yet'
  if (!used) return 'Legan reads none of this project’s documents'
  if (used === total) return total === 1 ? 'Legan reads the one document in this project' : `Legan reads all ${total} documents in this project`
  return `Legan reads ${used} of ${total} documents in this project`
}

function Prop({ label, children }) {
  return <div className="bp-prow"><span className="bp-pk">{label}</span><div className="bp-pv">{children}</div></div>
}

function TaskRow({ t, className }) {
  return (
    <Row className={'bp-task ' + (className || '')} title={t.title} href={'#/beta/task/' + t.id}
      leading={<span className="bp-task-status" role="img" aria-label={TASK_STATUS[t.status]?.label || 'Todo'}><TaskStatus status={t.status} /></span>}
      trailing={<span className="bp-task-trail"><RunBadge runs={t.runs} /><Owner owner={t.owner} /></span>} />
  )
}

const GROUPS = ['in_progress', 'todo', 'done']

function TasksTab({ p, head, tasks }) {
  const [closed, setClosed] = useState({})
  const upload = useUpload(p.id, () => head.onChange('documents'))
  const groups = GROUPS.map(id => ({ id, label: TASK_STATUS[id].label, items: tasks.filter(t => (TASK_STATUS[t.status] ? t.status : 'todo') === id) }))
    .filter(g => g.items.length)
  return (
    <Collection {...head}>
      {tasks.length ? (
        <div className="bp-tasks">
          {groups.map(g => (
            <Fragment key={g.id}>
              <GroupHead label={g.label} count={g.items.length} glyph={<TaskStatus status={g.id} />} open={!closed[g.id]}
                onToggle={() => setClosed(c => ({ ...c, [g.id]: !c[g.id] }))} onAdd={() => newTask(p.id)} addLabel="New task…" />
              <Collapse open={!closed[g.id]}>{g.items.map(t => <TaskRow key={t.id} t={t} />)}</Collapse>
            </Fragment>
          ))}
        </div>
      ) : (
        <EmptyState illustration="issues" variant="feature" title="No tasks yet"
          text="Add a task you’ll do yourself, or hand one to Legan. Legan starts from this project’s documents."
          secondaryText={p.files.length ? undefined : 'This project has no documents yet. Add them first so Legan has context.'}>
          <Button kind="primary" icon="plus" onClick={() => newTask(p.id)}>New task in this project</Button>
          {!p.files.length && <Button icon="bpUpload" onClick={upload.choose}>Add documents</Button>}
          {upload.input}
        </EmptyState>
      )}
    </Collection>
  )
}
