import { useState } from 'react'
import { Button, Crumbs, Field, Input, Panel, SegmentedControl, Select, Text, Textarea } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { createDeck } from './deckModel.js'
import { SlideView } from './SlideView.jsx'

const MODES = [{ id: 'template', label: 'Start from a template' }, { id: 'build', label: 'Ask Legan to build' }]
const PROMPTS = [
  'A 7-slide board deck recommending our market entry, with sources from the project files',
  'Summarize the due diligence findings for the investment committee in 6 slides',
]

export function NewDeck({ query }) {
  const templates = useStore(s => s.deckTemplates)
  const projects = useStore(s => s.betaProjects)
  const allTasks = useStore(s => s.tasks)
  const fromTask = allTasks.find(t => t.id === query.task)
  const [mode, setMode] = useState(query.build ? 'build' : 'template')
  const [title, setTitle] = useState('')
  const [project, setProject] = useState(query.project || fromTask?.project || '')
  const [task, setTask] = useState(query.task || '')
  const [template, setTemplate] = useState(templates[0]?.id)
  const [prompt, setPrompt] = useState('')
  const tasks = allTasks.filter(t => !project || t.project === project)
  const building = mode === 'build'
  const canCreate = building ? prompt.trim().length > 0 : true

  const submit = e => {
    e?.preventDefault()
    if (!canCreate) return
    const id = createDeck({
      title: title.trim(), template, project: project || undefined, task: task || undefined,
      prompt: building ? prompt.trim() : undefined,
    })
    navigate('/beta/deck/' + id, { replace: true })
  }

  return (
    <Panel className="bd-new-panel" title={<Crumbs items={[{ label: 'Decks', to: '/beta/decks' }, { label: 'New deck' }]} />}>
      <form className="bd-new" onSubmit={submit} noValidate>
        <div className="bd-new-head">
          <Text as="h1" variant="title" tone="heading">New deck</Text>
          <Text as="p" tone="muted">A deck lives in its project and opens from the task it answers.</Text>
        </div>
        <SegmentedControl label="How to start" options={MODES} value={mode} onChange={setMode} />

        <div className="bd-new-fields">
          {!building && (
            <Field label="Title" className="bd-new-title">
              <Input value={title} placeholder="Untitled deck" onChange={e => setTitle(e.target.value)} />
            </Field>
          )}
          <Field label="Project">
            <Select ariaLabel="Project" value={project} placeholder="No project" search width={280}
              options={[{ value: '', label: 'No project' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'projects' }))]}
              onChange={v => { setProject(v); if (v && tasks.find(t => t.id === task)?.project !== v) setTask('') }} />
          </Field>
          <Field label="Task">
            <Select ariaLabel="Task" value={task} placeholder="No task" search width={320}
              options={[{ value: '', label: 'No task' }, ...tasks.map(t => ({ value: t.id, label: `${t.id} ${t.title}`, icon: 'issue' }))]}
              onChange={setTask} />
          </Field>
        </div>

        {building && (
          <Field label="What should the deck say" description="Name the audience, the answer and the files Legan should use.">
            <Textarea bordered autoSize rows={4} value={prompt} placeholder="For example, a 7-slide board deck recommending our market entry" autoFocus
              onChange={e => setPrompt(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e) }} />
          </Field>
        )}
        {building && (
          <div className="bd-new-prompts" role="group" aria-label="Example prompts">
            {PROMPTS.map(p => <Button key={p} kind="secondary" size="sm" onClick={() => setPrompt(p)}>{p}</Button>)}
          </div>
        )}

        <section className="bd-new-section" aria-label="Template">
          <Text as="h2" variant="section" tone="heading">{building ? 'Structure' : 'Template'}</Text>
          <div className="bd-templates" role="radiogroup" aria-label="Template">
            {templates.map(t => (
              <button key={t.id} type="button" role="radio" aria-checked={template === t.id} className="bd-template" onClick={() => setTemplate(t.id)}>
                <span className="bd-template-cover"><SlideView slide={{ notes: '', source: '', body: '', ...(t.slides[1] || t.slides[0]) }} number={2} label="" /></span>
                <span className="bd-template-name">{t.name}</span>
                <span className="bd-template-text">{t.description}</span>
                <span className="bd-template-count">{t.slides.length} {t.slides.length === 1 ? 'slide' : 'slides'}</span>
              </button>
            ))}
          </div>
        </section>

        <div className="bd-new-actions">
          <Button kind="ghost" onClick={() => navigate('/beta/decks')}>Cancel</Button>
          <Button kind="primary" type="submit" disabled={!canCreate} kbd={building ? '⌘↵' : undefined}>{building ? 'Build deck' : 'Create deck'}</Button>
        </div>
      </form>
    </Panel>
  )
}
