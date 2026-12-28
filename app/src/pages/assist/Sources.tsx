import { useMemo, useRef, type ComponentProps } from 'react'
import { IconButton, Menu, ResourceLink, usePopover } from '../../design-system/index.ts'
import { agentDocument, agentIssue } from './access.ts'
import { useStore } from '../../lib/store.ts'
import { documentMark } from '../../lib/documentMark.ts'
import { keepFocus } from './kit/keepFocus.ts'

const PER_KIND = 30

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

export const cutRow = (id: string, shown: number, total: number): MenuItem[] => total > shown ? [{ id, label: `Showing ${shown} of ${total.toLocaleString('en-US')}. Type to narrow.`, disabled: true }] : []

export function useSources(ids: string[], onChange: (ids: string[]) => void, { onFiles, project }: { onFiles?: ((files: File[]) => void) | undefined; project?: string | undefined } = {}) {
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
  const menu = usePopover<HTMLButtonElement>()
  const picker = useRef<HTMLInputElement>(null)
  const toggle = (id: string) => onChange(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const item = (id: string, label: string, icon: string): MenuItem => ({
    id, label, icon, checked: ids.includes(id), keepOpen: true, onSelect: () => toggle(id),
  })
  const tools = (
    <>
      <IconButton ref={menu.ref} icon="asPlusC" label="Add to chat" aria-expanded={menu.open}
        aria-haspopup="menu" disabled={!onFiles && !issues.length && !docs.length} onClick={menu.toggle} />
      {onFiles && <input ref={picker} type="file" multiple hidden aria-label="Upload files" onChange={e => { onFiles([...e.target.files!]); e.target.value = '' }} />}
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} search side="top" align="end"
        className="as-attach" width={280} placeholder="Add to chat…" items={(query: string): MenuItem[] => {
          const words = query.toLowerCase()
          const pick = <T extends { id: string; project?: string | null | undefined }>(list: T[], text: (x: T) => string) => {
            const near = (x: T) => Number(!!project && x.project === project)
            const found = list.filter(x => text(x).toLowerCase().includes(words)).sort((a, b) => near(b) - near(a))
            return { shown: [...found.filter(x => ids.includes(x.id)), ...found.filter(x => !ids.includes(x.id))].slice(0, PER_KIND), total: found.length }
          }
          const shownDocs = pick(docs, d => d.title)
          const shownIssues = pick(issues, i => i.id + ' ' + i.title)
          return [
            ...(onFiles && 'upload files…'.includes(words) ? [{ id: 'upload', label: 'Upload files…', icon: 'attach', onSelect: () => picker.current?.click() }] : []),
            ...(shownDocs.total ? [{ header: 'Documents' }] : []),
            ...shownDocs.shown.map(d => item(d.id, d.title, documentMark(d))),
            ...cutRow('more-docs', shownDocs.shown.length, shownDocs.total),
            ...(shownIssues.total ? [{ header: 'Issues' }] : []),
            ...shownIssues.shown.map(i => item(i.id, i.id + ' ' + i.title, 'issues')),
            ...cutRow('more-issues', shownIssues.shown.length, shownIssues.total),
          ]
        }} />}
    </>
  )
  const chips = ids.length > 0 && ids.map(id => {
    const doc = docs.find(d => d.id === id)
    if (!doc && !issues.some(i => i.id === id)) return null
    return <ResourceLink key={id} title={doc?.title || id} icon={doc ? documentMark(doc) : 'issues'} onRemove={e => { keepFocus(e.currentTarget); toggle(id) }} />
  })
  const selected = chips && (
    <div className="as-sources" role="group" aria-label="Chat sources">{chips}</div>
  )
  return { tools, selected, chips }
}
