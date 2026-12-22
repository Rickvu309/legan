import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Block, Criterion } from '../../../../../shared/index.ts'
import { Button, Dialog, Icon, IconButton, Input, Menu, Textarea, toast, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { Criteria, pathOf, type Tab } from './kit.tsx'
import { useWorld } from './state.tsx'
import { PROJECT, REPO, REPO_NAME } from './world.ts'

type Links = { requirements?: string[]; blueprint?: string }

let show: ((tab: Tab, links?: Links) => void) | null = null
export const openComposer = (tab: Tab, links: Links = {}) => show?.(tab, links)

const WORDS: Record<Tab, { name: string; body: string }> = {
  requirements: { name: 'requirement', body: 'What should it do, for whom, and why?' },
  blueprints: { name: 'blueprint', body: 'How will it be built?' },
  'work-orders': { name: 'work order', body: 'What should the agent build?' },
}

const blocksOf = (text: string): Block[] => text.split('\n').filter(l => l.trim()).map((line, i) => ({ id: 'n' + i, type: line.startsWith('- ') ? 'li' : 'p', text: line.replace(/^- /, '') }))

function PickChip({ icon, label, on, items, search }: { icon: string; label: ReactNode; on: boolean; items: Parameters<typeof Menu>[0]['items']; search?: boolean }) {
  const p = usePopover<HTMLButtonElement>()
  return (
    <>
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button ref={p.ref} type="button" className={'ni-chip' + (on ? ' on' : '')} aria-expanded={p.open} onClick={p.toggle}><Icon name={icon} /><span className="ni-chip-label">{label}</span></button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={320} search={search} items={items} />}
    </>
  )
}

function NewRecord({ tab, links, onClose }: { tab: Tab; links: Links; onClose: () => void }) {
  const { world, change } = useWorld()
  const words = WORDS[tab]
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [missing, setMissing] = useState(false)
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const [requirements, setRequirements] = useState(links.requirements ?? [])
  const criteriaOf = (id: string | undefined) => world.requirements.filter(r => world.blueprints.find(b => b.id === id)?.requirements.includes(r.id)).flatMap(r => r.criteria)
  const [blueprint, setBlueprint] = useState(links.blueprint)
  const [criteria, setCriteria] = useState<Criterion[]>(() => criteriaOf(links.blueprint))
  const [wide, setWide] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const chosen = world.blueprints.find(b => b.id === blueprint)
  const approved = world.blueprints.filter(b => b.approved)
  const create = () => {
    if (!title.trim()) { setMissing(true); titleRef.current?.focus(); return }
    setState('busy')
    setTimeout(() => {
      if (!world.reachable) { change(w => ({ ...w, reachable: true })); setState('failed'); return }
      const now = '2026-12-21T05:00:00.000Z'
      const kind = tab === 'requirements' ? 'requirements' : tab === 'blueprints' ? 'blueprints' : 'orders'
      const n = Math.max(0, ...world[kind].map(r => Number(r.key.split('-')[1]))) + 1
      const key = `${{ requirements: 'REQ', blueprints: 'BP', 'work-orders': 'WO' }[tab]}-${n}`
      const shared = { id: key.toLowerCase(), key, project: PROJECT.id, title: title.trim(), body: blocksOf(text), createdAt: now, updatedAt: now }
      change(w => tab === 'requirements' ? { ...w, requirements: [...w.requirements, { ...shared, criteria, revision: null, revisionMark: null }] }
        : tab === 'blueprints' ? { ...w, blueprints: [...w.blueprints, { ...shared, requirements, revision: null, revisionMark: null, approved: null }] }
          : { ...w, orders: [...w.orders, { ...shared, criteria, outOfScope: '', ready: false, repository: REPO, target: null, stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null,
              pins: chosen?.approved ? { blueprint: { id: chosen.id, revision: chosen.approved.revision }, requirements: chosen.approved.requirements, at: now } : null }] })
      toast(`${key} created`, { action: 'View', onAction: () => navigate(pathOf(tab, key)) })
      onClose()
    }, 500)
  }
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); create() } }
  return (
    <Dialog width={wide ? 820 : 750} top={wide ? 54 : 117} className={'ni' + (wide ? ' wide' : '')} label={`New ${words.name}`} onClose={onClose} initialFocus={titleRef}>
      <div className="ni-frame" onKeyDown={keys}>
        <div className="ni-head">
          <span className="pf-ni-name">New {words.name}</span><span className="spacer" />
          <IconButton size="sm" icon={wide ? 'collapse' : 'expand'} label={wide ? 'Collapse' : 'Expand'} onClick={() => setWide(v => !v)} />
          <IconButton size="sm" icon="close" label="Close" keys="Esc" onClick={onClose} />
        </div>
        <div className="ni-body">
          <div className="ni-fields">
            <Input bare ref={titleRef} className={'ni-title' + (missing ? ' error' : '')} placeholder={`${words.name[0]!.toUpperCase()}${words.name.slice(1)} title`} aria-label="Title" value={title}
              onChange={e => { setTitle(e.target.value); setMissing(false) }} onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); bodyRef.current?.focus() } }} />
            <Textarea bare autoSize rows={1} ref={bodyRef} className="ni-desc" placeholder={words.body} aria-label="Description" value={text} onChange={e => setText(e.target.value)} />
            {tab !== 'blueprints' && <div className="pf-ni-crit"><Criteria value={criteria} onChange={setCriteria} /></div>}
          </div>
          {state === 'failed' && <p className="pf-ni-error" role="alert">Legan can’t be reached. Your text is kept here.</p>}
          <div className="ni-foot">
            <div className="ni-chips">
              <PickChip icon="project" label={PROJECT.name} on items={[{ id: PROJECT.id, label: PROJECT.name, icon: 'project', radio: true, checked: true }]} />
              {tab === 'blueprints' && <PickChip icon="docRow" search on={requirements.length > 0} label={requirements.length ? world.requirements.filter(r => requirements.includes(r.id)).map(r => r.key).join(', ') : 'Requirements'}
                items={world.requirements.map(r => ({ id: r.id, label: `${r.key} ${r.title}`, checked: requirements.includes(r.id), keepOpen: true, onSelect: () => setRequirements(l => l.includes(r.id) ? l.filter(x => x !== r.id) : [...l, r.id]) }))} />}
              {tab === 'work-orders' && <>
                <PickChip icon="docRow" on={!!chosen} label={chosen ? `${chosen.key}, revision ${chosen.approved!.revision}` : 'Blueprint'}
                  items={approved.length ? approved.map(b => ({ id: b.id, label: `${b.key} ${b.title}`, shortcut: `Revision ${b.approved!.revision}`, radio: true, checked: b.id === blueprint, onSelect: () => { setBlueprint(b.id); setCriteria(criteriaOf(b.id)) } })) : [{ id: 'none', label: 'No approved blueprint in this project', disabled: true }]} />
                <PickChip icon="folder" on label={REPO_NAME} items={[{ id: REPO, label: REPO_NAME, icon: 'folder', radio: true, checked: true }]} />
              </>}
            </div>
            <div className="ni-submit"><Button kind="primary" size="sm" loading={state === 'busy'} onClick={create}>{state === 'failed' ? 'Try again' : `Create ${words.name}`}</Button></div>
          </div>
        </div>
      </div>
    </Dialog>
  )
}

export function ComposerHost({ open: first }: { open?: Tab | undefined }) {
  const [shown, setShown] = useState<{ tab: Tab; links: Links } | null>(first ? { tab: first, links: first === 'work-orders' ? { blueprint: 'bp-1' } : {} } : null)
  show = (tab, links = {}) => setShown({ tab, links })
  return shown && <NewRecord key={shown.tab} tab={shown.tab} links={shown.links} onClose={() => setShown(null)} />
}
