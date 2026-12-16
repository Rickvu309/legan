import { useMemo, useState } from 'react'
import {
  Button, Chip, Collection, EmptyChord, EmptyState, Field, FormDialog, Input, Row, Select, StatusIcon, Text, Textarea, Toggle,
  openDialog, useHotkey,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, update, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { AGENT_NAME, createTask, latestRun, nextTaskId, STATUS_LABEL } from './model.js'
import { runner } from './live.js'
import { EngineNote, OwnerMark, RunState, STATUS_ICON, agentOptions, ownerLabel, useEngine, useProject, useProjects, useWhen } from './parts.jsx'
import { engine } from './transport.js'
import { TaskPage } from './TaskPage.jsx'
import './tasks.css'

export const routes = [
  { path: '/beta/tasks', area: 'home', layout: 'home', Component: TasksPage },
  { path: '/beta/task/:id', area: 'home', layout: 'home', Component: TaskPage },
]

// New tasks run with the default agent from Setup when this computer has it, otherwise with the engine's default.
const defaultAgent = (info, picked) => info.agents.some(a => a.id === picked && a.available) ? picked : info.defaultAgent

// The one way to add a task. Legan starts on it right away unless the person keeps it (owner 'me') or start is false.
// The folder carries the time, so a task id reused after a reload never opens an older task's files.
export function addTask({ title, request = '', project = null, source = null, owner = 'legan', agent, start = owner === 'legan' }) {
  const id = nextTaskId(getState().tasks)
  const task = createTask({
    id, folder: `${id}-${Date.now().toString(36)}`, title, request, project, source, owner,
    agent: agent ?? defaultAgent(engine.get(), getState().betaSetup.computer.agent), now: new Date().toISOString(),
  })
  update(s => ({ tasks: [task, ...s.tasks] }))
  if (start) runner.start(id)
  return id
}
actions.createTask = addTask

// A first task that shows the whole loop: Legan writes a file, you read it, then ask for a change.
export const EXAMPLE_TASK = {
  title: 'Ghi nhớ hạn nộp tờ khai thuế GTGT quý 4/2026',
  request: 'Tóm tắt trong 5 gạch đầu dòng hạn nộp tờ khai và tiền thuế GTGT quý 4/2026, mức phạt nếu nộp chậm và hai việc kế toán cần làm trước hạn. Lưu vào ghi-nho-thue.md.',
}

const NEW_PROJECT = '__new'

function NewTask({ close, project: initialProject = null, title: initialTitle = '', request: initialRequest = '' }) {
  const projects = useProjects()
  const info = useEngine()
  const setupAgent = useStore(s => s.betaSetup.computer.agent)
  const [title, setTitle] = useState(initialTitle)
  const [request, setRequest] = useState(initialRequest)
  const [project, setProject] = useState(initialProject)
  const [picked, setAgent] = useState(null)
  const agent = picked ?? defaultAgent(info, setupAgent)
  const blocked = info.agents.find(a => a.id === agent)?.problem === 'sandbox'
  const [hand, setHand] = useState(true)
  const [error, setError] = useState(false)
  const pickProject = v => {
    if (v === NEW_PROJECT) actions.newBetaProject().then(id => id && setProject(id))
    else setProject(v === 'none' ? null : v)
  }
  const create = () => {
    if (!title.trim()) return setError(true)
    const id = addTask({ title: title.trim(), request: request.trim(), project, agent, owner: hand ? 'legan' : 'me' })
    close()
    navigate('/beta/task/' + id)
  }
  return (
    <FormDialog title="New task" onClose={close} onSubmit={create} submitLabel={hand ? 'Create and hand to Legan' : 'Create task'} width={560}>
      <Field label="Title" error={error && 'Enter a title for the task.'}>
        <Input autoFocus value={title} placeholder="Soạn thư tư vấn về hạn nộp thuế GTGT" onChange={e => { setTitle(e.target.value); setError(false) }} />
      </Field>
      <Field label="Request" description="Say what to produce and the file to save it in, for example memo.md.">
        <Textarea bordered autoSize rows={4} value={request} placeholder="Details, sources and the result you expect" onChange={e => setRequest(e.target.value)} />
      </Field>
      <div className="tk-field-pair">
        <Field label="Project" description={projects.length === 0 ? 'No projects yet. A task works on its own too.' : undefined}>
          <Select variant="field" width={280} ariaLabel="Project" value={project ?? 'none'} onChange={pickProject}
            options={[{ value: 'none', label: 'No project', icon: 'project' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'project' })),
              ...actions.newBetaProject ? [{ value: NEW_PROJECT, label: 'New project…', icon: 'plus' }] : []]} />
        </Field>
        <Field label="Run with" description={blocked ? `${AGENT_NAME[agent]} can’t write files on this computer.` : undefined}>
          <Select variant="field" width={280} align="end" ariaLabel="Run with" value={agent} onChange={setAgent} options={agentOptions(info)} />
        </Field>
      </div>
      <div className="tk-hand">
        <div className="tk-hand-copy">
          <Text weight="medium" tone="heading">Hand to Legan</Text>
          <Text as="p" size="xs" tone="muted">{hand
            ? 'Legan starts right away and saves its files with this task.'
            : 'You keep the task. Hand it to Legan from the task page any time.'}</Text>
        </div>
        <Toggle checked={hand} onChange={setHand} label="Hand to Legan" />
      </div>
    </FormDialog>
  )
}

// project: a beta project id to file the new task under. title and request fill the form, as the example does.
export const openNewTask = ({ project, title, request } = {}) => openDialog(close => <NewTask close={close} project={project} title={title} request={request} />)
actions.newTask = openNewTask

function TaskRow({ task }) {
  const project = useProject(task.project)
  const when = useWhen()
  return (
    <Row className="tk-row" href={'#/beta/task/' + task.id} title={task.title}
      leading={<span className="tk-row-status" title={STATUS_LABEL[task.status]}>
        <StatusIcon status={STATUS_ICON[task.status]} /><span className="sr-only">{STATUS_LABEL[task.status]}</span>
      </span>}
      trailing={<span className="tk-row-meta">
        {project && <Chip icon="project" className="tk-row-project" title={project.name}><span className="tk-row-project-name">{project.name}</span></Chip>}
        <span className="tk-row-run"><RunState run={latestRun(task)} /></span>
        <span className="tk-owner"><OwnerMark owner={task.owner} /><span className="tk-owner-name">{ownerLabel(task.owner)}</span></span>
        <Text variant="caption" tone="muted" className="tk-row-date">{when(task.createdAt)}</Text>
      </span>} />
  )
}

function TasksPage({ query }) {
  const tasks = useStore(s => s.tasks)
  const tab = query.tab === 'done' ? 'done' : 'active'
  const groups = useMemo(() => {
    const sorted = [...tasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return { active: sorted.filter(t => t.status !== 'done'), done: sorted.filter(t => t.status === 'done') }
  }, [tasks])
  useHotkey('c', () => openNewTask())
  const show = next => navigate('/beta/tasks' + (next === 'done' ? '?tab=done' : ''), { replace: true })
  const list = groups[tab]
  // An empty tab shows no count, so a new workspace doesn't open on a row of zeros.
  const count = n => n || undefined
  return (
    <Collection title={<Text tone="heading" weight="medium">Tasks</Text>} label="Task status" value={tab}
      tabs={[{ id: 'active', label: 'Active', count: count(groups.active.length) }, { id: 'done', label: 'Done', count: count(groups.done.length) }]}
      onChange={show} create={{ label: 'New task', onClick: () => openNewTask() }} tools={<EngineNote />}>
      {tasks.length === 0 ? (
        <EmptyState illustration="work" title="Tasks"
          text="Write what you need and hand it to Legan. Watch each step as it works, read the files it saves, then ask for changes until it’s right."
          secondaryText="Doing it yourself? Keep the task and hand it over later.">
          <Button kind="primary" onClick={() => openNewTask()}>New task<EmptyChord keys={['C']} /></Button>
          <Button onClick={() => openNewTask(EXAMPLE_TASK)}>Try an example</Button>
        </EmptyState>
      ) : list.length === 0 ? (tab === 'active' ? (
        <EmptyState variant="compact" illustration="work" title="No active tasks" text="Finished tasks are in Done.">
          <Button onClick={() => show('done')}>Show Done</Button>
          <Button kind="primary" onClick={() => openNewTask()}>New task</Button>
        </EmptyState>
      ) : (
        <EmptyState variant="compact" illustration="work" title="No finished tasks yet"
          text="A task moves here when Legan finishes it or you mark it Done." />
      )) : list.map(task => <TaskRow key={task.id} task={task} />)}
    </Collection>
  )
}
