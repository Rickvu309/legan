import { useState } from 'react'
import { Button, Crumbs, Field, Input, Panel, SegmentedControl, Select, Text, Textarea } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { createDeck } from './deckModel.js'
import { SlideView } from './SlideView.jsx'

const MODES = [{ id: 'template', label: 'Start from a template' }, { id: 'build', label: 'Ask Legan to build' }]
const NEW_PROJECT = '__new'
const PROMPTS = [
  'A 7-slide board deck recommending our market entry, with sources from the project files',
  'Summarize the due diligence findings for the investment committee in 6 slides',
]

export function NewDeck({ query }) {
  const templates = useStore(s => s.deckTemplates)
  const projects = useStore(s => s.betaProjects)
  const allTasks = useStore(s => s.tasks)
  // A link may name a project, task or template that no longer exists; start empty rather than on a dead id.
  const fromTask = allTasks.find(t => t.id === query.task)
  const fromProject = projects.find(p => p.id === query.project)
  const [mode, setMode] = useState(query.build ? 'build' : 'template')
  const [title, setTitle] = useState('')
  const [project, setProject] = useState(fromProject?.id || fromTask?.project || '')
  const [task, setTask] = useState(fromTask?.id || '')
  const [template, setTemplate] = useState(templates.find(t => t.id === query.template)?.id || templates[0]?.id)
  const [prompt, setPrompt] = useState('')
  const tasks = allTasks.filter(t => !project || t.project === project)
  const building = mode === 'build'
  // Legan builds a full storyline, so the one-slide Blank template is only for starting by hand.
  const choices = building ? templates.filter(t => t.id !== 'blank') : templates
  const chosen = choices.some(t => t.id === template) ? template : choices[0]?.id
  const canCreate = building ? prompt.trim().length > 0 : true
  const pickProject = v => {
    if (v === NEW_PROJECT) return newProject()
    setProject(v)
    if (v && tasks.find(t => t.id === task)?.project !== v) setTask('')
  }
  // The new project holds this deck. A task from elsewhere no longer fits it.
  const newProject = () => actions.newBetaProject().then(id => { if (id) { setProject(id); setTask('') } })

  const submit = e => {
    e?.preventDefault()
    if (!canCreate) return
    const id = createDeck({
      title: title.trim(), template: chosen, project: project || undefined, task: task || undefined,
      prompt: building ? prompt.trim() : undefined,
    })
    navigate('/beta/deck/' + id, { replace: true })
  }

  return (
    <Panel className="dk-new-panel" title={<Crumbs items={[{ label: 'Decks', to: '/beta/decks' }, { label: 'New deck' }]} />}>
      <form className="dk-new" onSubmit={submit} noValidate>
        <div className="dk-new-head">
          <Text as="h1" variant="title" tone="heading">New deck</Text>
          <Text as="p" tone="muted">A deck can live in a project and open from the task it answers.</Text>
        </div>
        <SegmentedControl label="How to start" options={MODES} value={mode} onChange={setMode} />

        <div className="dk-new-fields">
          {!building && (
            <Field label="Title" className="dk-new-title">
              <Input value={title} placeholder="Untitled deck" onChange={e => setTitle(e.target.value)} />
            </Field>
          )}
          {!projects.length && !allTasks.length ? (
            <Text as="p" size="sm" tone="muted" className="dk-new-alone">
              This deck will stand on its own. To keep a deck with its files and tasks, <a href="#/beta/projects" onClick={e => { e.preventDefault(); newProject() }}>create a project</a> first.
            </Text>
          ) : <>
          <Field label="Project">
            <Select ariaLabel="Project" value={project} placeholder="No project" search width={280}
              options={[{ value: '', label: 'No project' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'projects' })),
                ...actions.newBetaProject ? [{ value: NEW_PROJECT, label: 'New project…', icon: 'plus' }] : []]}
              onChange={pickProject} />
          </Field>
          <Field label="Task">
            <Select ariaLabel="Task" value={task} placeholder="No task" search width={320}
              options={[{ value: '', label: 'No task' }, ...tasks.map(t => ({ value: t.id, label: `${t.id} ${t.title}`, icon: 'issue' }))]}
              onChange={setTask} />
          </Field>
          </>}
        </div>

        {building && (
          <Field label="What should the deck say" description="Name the audience, the answer and the files Legan should use.">
            <Textarea bordered autoSize rows={4} value={prompt} placeholder="For example, a 7-slide board deck recommending our market entry" autoFocus
              onChange={e => setPrompt(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e) }} />
          </Field>
        )}
        {building && (
          <div className="dk-new-prompts" role="group" aria-label="Example prompts">
            {PROMPTS.map(p => <Button key={p} kind="secondary" size="sm" onClick={() => setPrompt(p)}>{p}</Button>)}
          </div>
        )}

        <section className="dk-new-section" aria-label="Template">
          <Text as="h2" variant="section" tone="heading">{building ? 'Structure' : 'Template'}</Text>
          <div className="dk-templates" role="radiogroup" aria-label="Template">
            {choices.map(t => (
              <button key={t.id} type="button" role="radio" aria-checked={chosen === t.id} className="dk-template" onClick={() => setTemplate(t.id)}>
                <span className="dk-template-cover"><SlideView slide={{ notes: '', source: '', body: '', ...(t.slides[1] || t.slides[0]) }} number={2} label="" /></span>
                <span className="dk-template-name">{t.name}</span>
                <span className="dk-template-text">{t.description}</span>
                <span className="dk-template-count">{t.slides.length} {t.slides.length === 1 ? 'slide' : 'slides'}</span>
              </button>
            ))}
          </div>
        </section>

        <div className="dk-new-actions">
          <Button kind="ghost" onClick={() => navigate('/beta/decks')}>Cancel</Button>
          <Button kind="primary" type="submit" disabled={!canCreate} kbd={building ? '⌘↵' : undefined}>{building ? 'Build deck' : 'Create deck'}</Button>
        </div>
      </form>
    </Panel>
  )
}
