import { useMemo, useRef } from 'react'
import { IconButton, Menu, ResourceLink, usePopover } from '../../design-system'
import { agentDocument, agentIssue } from './access.js'
import { useStore } from '../../lib/store.js'

export function useSources(ids, onChange, { onFiles } = {}) {
  const settings = useStore(s => s.settings)
  const people = useStore(s => s.people)
  const session = useStore(s => s.session)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const allIssues = useStore(s => s.issues)
  const docs = useMemo(() => {
    const state = { settings, people, session, teams, projects }
    return documents.filter(d => agentDocument(state, d))
  }, [settings, people, session, teams, projects, documents])
  const issues = useMemo(() => {
    const state = { settings, people, session, teams, projects }
    return allIssues.filter(i => agentIssue(state, i))
  }, [settings, people, session, teams, projects, allIssues])
  const menu = usePopover()
  const picker = useRef(null)
  const toggle = id => onChange(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const item = (id, label, icon) => ({
    id, label, icon, checked: ids.includes(id), keepOpen: true, onSelect: () => toggle(id),
  })
  const tools = (
    <>
      <IconButton ref={menu.ref} icon="asPlusC" label="Add to chat" aria-expanded={menu.open}
        aria-haspopup="menu" disabled={!onFiles && !issues.length && !docs.length} onClick={menu.toggle} />
      {onFiles && <input ref={picker} type="file" multiple hidden onChange={e => { onFiles([...e.target.files]); e.target.value = '' }} />}
      <IconButton icon="asMic" label="Dictation unavailable in this preview" disabled />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} search side="top" align="end"
        className="as-attach" width={280} placeholder="Add to chat…" items={[
          ...(onFiles ? [{ id: 'upload', label: 'Upload files…', icon: 'attach', onSelect: () => picker.current?.click() }] : []),
          ...(docs.length ? [{ header: 'Documents' }] : []),
          ...docs.map(d => item(d.id, d.title, 'docLink')),
          ...(issues.length ? [{ header: 'Issues' }] : []),
          ...issues.map(i => item(i.id, i.id + ' ' + i.title, 'issues')),
        ]} />}
    </>
  )
  const selected = ids.length > 0 && (
    <div className="as-sources" role="group" aria-label="Chat sources">
      {ids.map(id => {
        const doc = docs.find(d => d.id === id)
        if (!doc && !issues.some(i => i.id === id)) return null
        return <ResourceLink key={id} title={doc?.title || id} icon={doc ? 'docLink' : 'issues'} onRemove={() => toggle(id)} />
      })}
    </div>
  )
  return { tools, selected }
}
