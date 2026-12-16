import { useMemo, useState } from 'react'
import { Button, Collection, DataTable, EmptyState, Icon, copyWithToast } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { pageLink } from '../pageLink.js'
import { deleteProject, formatDate, newTask, useWork } from './model.js'
import { MenuButton } from './parts.jsx'
import { openNewProject } from './NewProject.jsx'

const collator = new Intl.Collator('vi')
const ORDERS = [
  { id: 'createdAt', label: 'Created', firstDir: 'desc' },
  { id: 'name', label: 'Name', firstDir: 'asc' },
  { id: 'client', label: 'Client', firstDir: 'asc' },
  { id: 'tasks', label: 'Open tasks', firstDir: 'desc' },
  { id: 'files', label: 'Documents', firstDir: 'desc' },
]

export function ProjectsList() {
  const projects = useStore(s => s.betaProjects)
  const { tasks } = useWork()
  const [sort, setSort] = useState({ key: 'createdAt', dir: 'desc' })

  const rows = useMemo(() => {
    const open = id => tasks.filter(t => t.project === id && t.status !== 'done').length
    const value = {
      createdAt: p => p.createdAt, name: p => p.name, client: p => p.client || '',
      tasks: p => open(p.id), files: p => p.files.length,
    }[sort.key]
    const dir = sort.dir === 'desc' ? -1 : 1
    return projects
      .map(p => ({ ...p, openTasks: open(p.id), inContext: p.files.filter(f => f.usedByLegan).length }))
      .sort((a, b) => {
        const x = value(a), y = value(b)
        return ((typeof x === 'number' ? x - y : collator.compare(x, y)) || collator.compare(a.name, b.name)) * dir
      })
  }, [projects, tasks, sort])

  const open = p => navigate('/beta/project/' + p.id)
  const newProject = () => openNewProject().then(id => id && open({ id }))
  const create = { label: 'New project', onClick: newProject }
  const orderItems = [{ header: 'Ordering' }, ...ORDERS.map(o => ({
    id: o.id, label: o.label, checked: sort.key === o.id, keepOpen: true,
    onSelect: () => setSort(s => ({ key: o.id, dir: s.key === o.id ? (s.dir === 'asc' ? 'desc' : 'asc') : o.firstDir })),
  }))]
  const tools = projects.length > 0 && <MenuButton icon="display" label="Display options" items={orderItems} width={200} />

  if (!projects.length) {
    return (
      <Collection title="Projects" create={create} tabs={[{ id: 'all', label: 'All projects' }]} value="all">
        <EmptyState illustration="projects" variant="feature" title="No projects yet"
          text="A project keeps the tasks and documents for one engagement together. Legan reads a project’s documents as context whenever it works on one of its tasks."
          secondaryText="Create a project, add its documents, then hand Legan a task.">
          <Button kind="primary" icon="plus" onClick={newProject}>New project</Button>
        </EmptyState>
      </Collection>
    )
  }

  const columns = [
    { key: 'name', label: 'Name', sortable: true, render: p => (
      <span className="bp-name"><Icon name="project" className="bp-project-icon" /><b>{p.name}</b></span>
    ) },
    { key: 'client', label: 'Client', width: 200, sortable: true, render: p => <span className="bp-muted bp-ellipsis">{p.client || 'No client'}</span> },
    { key: 'tasks', label: 'Open tasks', width: 104, align: 'right', sortable: true, render: p => p.openTasks },
    { key: 'files', label: 'Documents', width: 104, align: 'right', sortable: true, render: p => p.files.length },
    { key: 'context', label: 'Used by Legan', width: 128, render: p => (
      <span className="bp-muted bp-context"><Icon name="sparkle" />{p.files.length ? `${p.inContext} of ${p.files.length}` : 'None yet'}</span>
    ) },
    { key: 'createdAt', label: 'Created', width: 112, sortable: true, render: p => <span className="bp-muted">{formatDate(p.createdAt)}</span> },
  ]
  const rowActions = p => [
    { id: 'open', label: 'Open project', icon: 'project', onSelect: () => open(p) },
    { id: 'task', label: 'New task in this project', icon: 'plus', onSelect: () => newTask(p.id) },
    { id: 'docs', label: 'Add documents', icon: 'bpUpload', onSelect: () => navigate(`/beta/project/${p.id}?tab=documents`) },
    { separator: true },
    { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink('/beta/project/' + p.id), 'Link copied') },
    { separator: true },
    { id: 'delete', label: 'Delete project', icon: 'trash', danger: true, onSelect: () => deleteProject(p.id) },
  ]

  return (
    <Collection title="Projects" label="Projects" create={create} tabs={[{ id: 'all', label: 'All projects', count: projects.length }]} value="all" tools={tools}>
      <DataTable label="Projects" stackOnNarrow minWidth={860} className="bp-table" columns={columns} rows={rows}
        sort={sort} onSort={setSort} onRowClick={open} rowActions={rowActions} />
    </Collection>
  )
}
