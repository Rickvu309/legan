import { useState } from 'react'
import {
  Button, Checkbox, Composer, Crumbs, DocumentCard, DocumentCardGrid, Field, Input, LeganLogo, Panel, Select, Text,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { createDoc } from './docActions.js'
import { formatSummary } from './Inspector.jsx'
import { tasksFor, useProjects, useTasks } from './lookups.js'

const PLACEHOLDERS = {
  'cong-van': 'Công văn đề nghị gia hạn nộp hồ sơ',
  'legal-memo': 'Rủi ro pháp lý khi gia hạn hợp đồng thuê',
  'consulting-memo': 'Khuyến nghị thâm nhập thị trường',
  blank: 'Untitled',
}

// Pick a template, place the document in a project and optionally let Legan write the first draft.
export function NewDoc({ query }) {
  const templates = useStore(s => s.docTemplates)
  const guidelines = useStore(s => s.docGuidelines)
  const projects = useProjects()
  const tasks = useTasks()
  const initial = templates.find(t => t.id === query.template) || templates[0]
  const [template, setTemplate] = useState(initial.id)
  const [title, setTitle] = useState('')
  const [project, setProject] = useState(query.project || '')
  const [task, setTask] = useState(query.task || '')
  const [chosen, setChosen] = useState(initial.guidelines)
  const [prompt, setPrompt] = useState('')
  const current = templates.find(t => t.id === template)
  const projectTasks = project ? tasksFor(projects, tasks, project) : []
  const pickTemplate = id => { setTemplate(id); setChosen(templates.find(t => t.id === id).guidelines) }
  const toggle = id => setChosen(list => list.includes(id) ? list.filter(g => g !== id) : [...list, id])
  const ready = title.trim() || prompt.trim()
  const submit = () => {
    if (!ready) return
    createDoc({ template, title: title.trim() || PLACEHOLDERS[template], project, task, guidelines: chosen, prompt })
  }
  return (
    <Panel className="bd-panel" title={<Crumbs items={[{ label: 'Documents', to: '/beta/docs' }, { label: 'New document' }]} />}>
      <form className="bd-new" onSubmit={e => { e.preventDefault(); submit() }} aria-label="New document">
        <Text as="h1" variant="title" tone="heading">New document</Text>
        <section className="bd-new-section" aria-labelledby="bd-new-template">
          <Text as="h2" id="bd-new-template" variant="section" tone="heading">Template</Text>
          <DocumentCardGrid plain label="Templates">
            {templates.map(t => (
              <DocumentCard key={t.id} title={t.name} icon="file" selected={t.id === template}
                subtitle={formatSummary(t.format)} preview={t.summary} onClick={() => pickTemplate(t.id)} />
            ))}
          </DocumentCardGrid>
        </section>
        <section className="bd-new-section bd-new-fields">
          <Field label="Title" className="bd-new-title">
            <Input value={title} placeholder={PLACEHOLDERS[template]} onChange={e => setTitle(e.target.value)} />
          </Field>
          <Field label="Project">
            <Select ariaLabel="Project" value={project} search={projects.length > 6} width={320}
              options={[{ value: '', label: 'No project' }, ...projects.map(p => ({ value: p.id, label: p.name || p.title, icon: 'projects' }))]}
              onChange={v => { setProject(v); setTask('') }} />
          </Field>
          <Field label="Task" description={project ? undefined : 'Pick a project to link one of its tasks.'}>
            <Select ariaLabel="Task" value={task} disabled={!project || !projectTasks.length} width={360}
              options={[{ value: '', label: 'No task' }, ...projectTasks.map(t => ({ value: t.id, label: `${t.id} ${t.title}`, icon: 'issue' }))]}
              onChange={setTask} />
          </Field>
        </section>
        <section className="bd-new-section" aria-labelledby="bd-new-guides">
          <Text as="h2" id="bd-new-guides" variant="section" tone="heading">Guidelines</Text>
          <Text as="p" tone="muted">{current.name} turns on its defaults. Legan follows the checked guidelines when it drafts and edits.</Text>
          <div className="bd-new-guides">
            {guidelines.map(g => (
              <div key={g.id} className="bd-guide">
                <Checkbox checked={chosen.includes(g.id)} label={g.name} onChange={() => toggle(g.id)} />
                <span className="bd-guide-text">
                  <Text tone="heading">{g.name}</Text>
                  <Text variant="caption" tone="muted" className="bd-clamp">{g.text}</Text>
                </span>
              </div>
            ))}
          </div>
        </section>
        <section className="bd-new-section" aria-labelledby="bd-new-draft">
          <span className="bd-new-legan"><LeganLogo size={16} /><Text as="h2" id="bd-new-draft" variant="section" tone="heading">Ask Legan to draft</Text><Text variant="caption" tone="muted">Optional</Text></span>
          <Composer variant="comment" value={prompt} onChange={setPrompt} onSubmit={submit} submitLabel="Draft with Legan"
            placeholder={'Describe the document, for example: ' + (template === 'cong-van' ? 'đề nghị Sở Tài chính gia hạn nộp hồ sơ đến 31/01/2027' : 'rủi ro khi gia hạn hợp đồng thuê, kèm khuyến nghị')} />
        </section>
        <div className="bd-new-foot">
          <Button kind="ghost" onClick={() => navigate('/beta/docs')}>Cancel</Button>
          <Button kind="primary" type="submit" disabled={!ready} icon={prompt.trim() ? 'vessel' : undefined}>{prompt.trim() ? 'Create and draft' : 'Create document'}</Button>
        </div>
      </form>
    </Panel>
  )
}
