import { IconButton, Menu, ResourceLink, usePopover } from '../../design-system'
import { agentDocument, agentIssue } from './access.js'
import { useStore } from '../../lib/store.js'

// The picker and every composer use the same document and issue ids.
export function useSources(ids, onChange) {
  const state = useStore()
  const docs = state.documents.filter(d => agentDocument(state, d))
  const issues = state.issues.filter(i => agentIssue(state, i))
  const menu = usePopover()
  const toggle = id => onChange(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const item = (id, label, icon) => ({
    id, label, icon, checked: ids.includes(id), keepOpen: true, onSelect: () => toggle(id),
  })
  const tools = (
    <>
      <IconButton ref={menu.ref} icon="asPlusC" label="Add to chat" aria-expanded={menu.open}
        aria-haspopup="menu" disabled={!issues.length && !docs.length} onClick={menu.toggle} />
      <IconButton icon="asMic" label="Dictation unavailable in this preview" disabled />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} search side="top" align="end"
        className="as-attach" width={280} placeholder="Add to chat…" items={[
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
