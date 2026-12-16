import { useEffect, useRef, useState } from 'react'
import {
  Button, Checkbox, Composer, Crumbs, DocumentCard, DocumentCardGrid, Field, Input, LeganLogo, Panel, Select, Text,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { createDoc } from './docActions.js'
import { typeSummary } from './Inspector.jsx'
import { tasksFor, useProjects, useTasks } from './lookups.js'
import { actions } from '../../shell/actions.js'

const DRAFT_EXAMPLES = {
  'cong-van': 'đề nghị Sở Tài chính gia hạn nộp hồ sơ đến 31/01/2027',
  'legal-memo': 'rủi ro khi gia hạn hợp đồng thuê, kèm khuyến nghị',
  'consulting-memo': 'khuyến nghị thâm nhập thị trường dược phẩm bán lẻ',
  blank: 'ghi chú cuộc họp với khách hàng và các việc cần làm',
}
const NEW_PROJECT = '__new'

// Pick a template, place the document in a project and optionally let Legan write the first draft.
export function NewDoc({ query }) {
  const templates = useStore(s => s.docTemplates)
  const guidelines = useStore(s => s.docGuidelines)
  const projects = useProjects()
  const tasks = useTasks()
  // Asking Legan from the library says nothing about the format yet, so it starts from Blank.
  const initial = templates.find(t => t.id === (query.template || (query.draft != null && 'blank'))) || templates[0]
  const draftBox = useRef(null)
  const [template, setTemplate] = useState(initial.id)
  const [title, setTitle] = useState('')
  const [project, setProject] = useState(query.project || '')
  const [task, setTask] = useState(query.task || '')
  const [chosen, setChosen] = useState(initial.guidelines)
  const [prompt, setPrompt] = useState('')
  const current = templates.find(t => t.id === template)
  const projectTasks = project ? tasksFor(tasks, project) : []
  const pickTemplate = id => { setTemplate(id); setChosen(templates.find(t => t.id === id).guidelines) }
  const toggle = id => setChosen(list => list.includes(id) ? list.filter(g => g !== id) : [...list, id])
  // ?draft opens the page ready to describe the document to Legan.
  useEffect(() => { if (query.draft != null) draftBox.current?.querySelector('textarea')?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = () => createDoc({ template, title, project, task, guidelines: chosen, prompt })
  const pickProject = v => {
    if (v === NEW_PROJECT) actions.newBetaProject().then(id => { if (id) { setProject(id); setTask('') } })
    else { setProject(v); setTask('') }
  }
  const projectHint = projects.length ? undefined : 'Optional. Projects keep a client’s documents and tasks together.'
  const taskHint = !project ? 'Pick a project to link one of its tasks.' : !projectTasks.length ? 'This project has no tasks yet.' : undefined
  return (
    <Panel className="bd-panel" title={<Crumbs items={[{ label: 'Documents', to: '/beta/docs' }, { label: 'New document' }]} />}>
      <form className="bd-new" onSubmit={e => { e.preventDefault(); submit() }} aria-label="New document">
        <Text as="h1" variant="title" tone="heading">New document</Text>
        <section className="bd-new-section" aria-labelledby="bd-new-template">
          <Text as="h2" id="bd-new-template" variant="section" tone="heading">Template</Text>
          <DocumentCardGrid plain label="Templates">
            {templates.map(t => (
              <DocumentCard key={t.id} title={t.name} icon="file" selected={t.id === template}
                subtitle={typeSummary(t.format)} preview={t.summary} onClick={() => pickTemplate(t.id)} />
            ))}
          </DocumentCardGrid>
        </section>
        <section className="bd-new-section bd-new-fields">
          <Field label="Title" className="bd-new-title">
            <Input value={title} placeholder={prompt.trim() ? 'Named from your request to Legan' : 'Untitled'} onChange={e => setTitle(e.target.value)} />
          </Field>
          <Field label="Project" description={projectHint}>
            <Select ariaLabel="Project" value={project} search={projects.length > 6} width={320}
              options={[{ value: '', label: 'No project' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'projects' })),
                ...actions.newBetaProject ? [{ value: NEW_PROJECT, label: 'New project…', icon: 'plus' }] : []]}
              onChange={pickProject} />
          </Field>
          <Field label="Task" description={taskHint}>
            <Select ariaLabel="Task" value={task} disabled={!project || !projectTasks.length} width={360}
              options={[{ value: '', label: 'No task' }, ...projectTasks.map(t => ({ value: t.id, label: `${t.id} ${t.title}`, icon: 'issue' }))]}
              onChange={setTask} />
          </Field>
        </section>
        <section className="bd-new-section" aria-labelledby="bd-new-draft" ref={draftBox}>
          <span className="bd-new-legan"><LeganLogo size={16} /><Text as="h2" id="bd-new-draft" variant="section" tone="heading">Ask Legan to draft</Text><Text variant="caption" tone="muted">Optional</Text></span>
          <Text as="p" tone="muted">Describe the document and Legan writes the first draft in {current.name}. Leave it empty to start writing yourself.</Text>
          <Composer variant="comment" value={prompt} onChange={setPrompt} onSubmit={submit} submitLabel="Draft with Legan"
            placeholder={'Describe the document, for example: ' + DRAFT_EXAMPLES[template]} />
        </section>
        <section className="bd-new-section" aria-labelledby="bd-new-guides">
          <Text as="h2" id="bd-new-guides" variant="section" tone="heading">Guidelines</Text>
          <Text as="p" tone="muted">{current.guidelines.length
            ? `${current.name} turns on its defaults. Legan follows the checked guidelines when it drafts and edits.`
            : `${current.name} has no default guidelines. Check any Legan should follow when it drafts and edits.`}</Text>
          <div className="bd-new-guides">
            {guidelines.map(g => (
              <div key={g.id} className="bd-guide">
                <Checkbox checked={chosen.includes(g.id)} label={g.name} onChange={() => toggle(g.id)} />
                <span className="bd-guide-text">
                  <Text tone="heading">{g.name}</Text>
                  <Text variant="caption" tone="muted" className="bd-clamp" title={g.text}>{g.text}</Text>
                </span>
              </div>
            ))}
          </div>
        </section>
        <div className="bd-new-foot">
          <Button kind="ghost" onClick={() => navigate('/beta/docs')}>Cancel</Button>
          <Button kind="primary" type="submit" icon={prompt.trim() ? 'vessel' : undefined}>{prompt.trim() ? 'Create and draft' : 'Create document'}</Button>
        </div>
      </form>
    </Panel>
  )
}
