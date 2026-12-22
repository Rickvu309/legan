import { useRef, useState } from 'react'
import type { Blueprint, Criterion, Requirement } from '../../../../../shared/index.ts'
import {
  ActivityItem, ActivityTimeline, Badge, Button, Callout, Dialog, Icon, Menu, PropertyRow, PropertySection, SplitButton, Toggle, openDialog, toast, usePopover,
} from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { openComposer } from './newRecord.tsx'
import { Body, Criteria, NotFound, RecordPage, RefRow, STAGES, Section, SpecMark, StageMark, specWords, tabPath } from './kit.tsx'
import { day, edited, useWorld } from './state.tsx'
import { PROJECT, type World } from './world.ts'

type Entry = { n: number | 'now'; name: string; note: string; body: Requirement['body']; criteria: Criterion[] }

const listText = (criteria: Criterion[]) => criteria.map(c => ({ id: c.id, type: 'ol' as const, text: c.text }))

function Revisions({ record, world, onClose }: { record: Requirement | Blueprint; world: World; onClose: () => void }) {
  const kept = world.revisions.filter(r => r.of === record.id).toSorted((a, b) => b.n - a.n)
  const criteria = 'criteria' in record ? record.criteria : []
  const approved = 'approved' in record ? record.approved?.revision : null
  const list: Entry[] = [
    ...(edited(record) ? [{ n: 'now' as const, name: 'Now', note: approved != null ? 'Not approved yet' : `Edited since revision ${record.revision}`, body: record.body, criteria }] : []),
    ...kept.map(r => ({ n: r.n, name: `Revision ${r.n}`, note: r.cause === 'approved' && r.kind === 'blueprint' ? `Approved by you, ${day(r.at)}` : `Frozen with BP-1, ${day(r.at)}`, body: r.body, criteria: r.criteria })),
  ]
  const [at, setAt] = useState(0)
  const [highlight, setHighlight] = useState(true)
  const shown = list[at]!
  const before = list[at + 1]
  const join = (e: Entry) => [...e.body, ...(e.criteria.length ? [{ id: 'crit', type: 'h' as const, text: 'Acceptance criteria' }, ...listText(e.criteria)] : [])]
  const old = new Map(before && highlight ? join(before).map(b => [b.id, JSON.stringify(b)]) : [])
  const entries = join(shown).map(block => ({ block, kind: !old.size || old.get(block.id) === JSON.stringify(block) ? 'same' : old.has(block.id) ? 'changed' : 'added' }))
  let count = 0
  return (
    <Dialog className="ws-vh pf-revs" width={1020} top={59} onClose={onClose} label={`Revisions of ${record.key}`} title={<span className="ws-vh-head">Revisions of <b>{record.key} {record.title}</b></span>}>
      <div className="ws-vh-body">
        <div className="ws-vh-main">
          <div className="ws-vh-doc" tabIndex={0} role="region" aria-label={shown.name}>
            <h1 className="ws-vh-title type-title">{record.title}</h1>
            {entries.map((e, i) => {
              const b = e.block
              const text = 'text' in b ? b.text ?? '' : ''
              count = b.type === 'ol' ? count + 1 : 0
              return (
                <div key={i} className={`ws-vh-b wx-${b.type === 'h' ? 'h2' : b.type === 'li' || b.type === 'ol' ? 'list' : 'p'}${highlight && e.kind !== 'same' ? ' is-' + e.kind : ''}`}>
                  {b.type === 'h' ? <h2 className="type-editor-heading">{text}</h2>
                    : <p className={'type-reading' + (b.type === 'li' || b.type === 'ol' ? ' ws-vh-item' : '')}>{b.type === 'li' && <span className="ws-vh-dot" />}{b.type === 'ol' && <span className="ws-vh-num">{count}.</span>}<span>{text}</span></p>}
                </div>
              )
            })}
          </div>
          <div className="ws-vh-bar" role="toolbar" aria-label="Changes"><Toggle size="lg" checked={highlight} onChange={setHighlight} label="Highlight changes" /><span>Highlight changes{before ? ` since ${before.name.toLowerCase()}` : ''}</span></div>
        </div>
        <div className="ws-vh-rail" role="listbox" aria-label="Revisions">
          {list.map((e, i) => (
            // oxlint-disable-next-line outtrue/no-rebuilt-primitives
            <button key={e.n} type="button" role="option" aria-selected={i === at} className={'pf-rev' + (i === at ? ' is-on' : '')} onClick={() => setAt(i)}>
              <span><b>{e.name}</b>{e.n === approved && <Badge size="sm">Approved</Badge>}</span><small>{e.note}</small>
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  )
}

const openRevisions = (record: Requirement | Blueprint, world: World) => openDialog(close => <Revisions record={record} world={world} onClose={close} />)

const Events = ({ lines }: { lines: [string, string][] }) => (
  <ActivityTimeline className="iss-activity">
    {lines.map(([text, when]) => <ActivityItem key={text} actor="mv" actorName="Tuấn Đỗ" action={text} time={when} />)}
  </ActivityTimeline>
)

const seeRevisions = (record: Requirement | Blueprint, world: World) => ({ id: 'revs', label: 'See revisions', icon: 'clock', disabled: !record.revision, onSelect: () => openRevisions(record, world) })
const archive = (key: string, tab: 'requirements' | 'blueprints') => ({ id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => { navigate(tabPath(tab)); toast(`${key} archived`, { action: 'Undo', onAction: () => {} }) } })

export function RequirementPage({ id }: { id: string }) {
  const { world, edit } = useWorld()
  const r = world.requirements.find(x => x.key === id)
  if (!r) return <NotFound tab="requirements" id={id} />
  const blueprints = world.blueprints.filter(b => b.requirements.includes(r.id))
  const orders = world.orders.filter(o => o.pins?.requirements.some(p => p.id === r.id))
  const using = blueprints.find(b => b.approved)
  const add = () => openComposer('blueprints', { requirements: [r.id] })
  return (
    <RecordPage key={r.id} tab="requirements" record={r} siblings={world.requirements.map(x => x.key)} onTitle={title => edit('requirements', r.id, { title })}
      menu={[seeRevisions(r, world), { separator: true }, archive(r.key, 'requirements')]}
      callout={edited(r) && using?.approved && (
        <Callout tone="pending" size="sm" icon="pencil" title={`${using.key} was approved with revision ${r.revision}`}>
          <p>Your later edits aren’t part of it. Work orders keep using revision {r.revision} until you approve {using.key} again.</p>
          <Button size="sm" onClick={() => openRevisions(r, world)}>See changes</Button>
        </Callout>
      )}
      side={{
        primary: <Button icon="plus" onClick={add}>New blueprint</Button>,
        properties: (
          <PropertySection title="Properties">
            <PropertyRow icon={<SpecMark record={r} />} label="Revision" {...(r.revision && { onClick: () => openRevisions(r, world) })}>{specWords(r)}</PropertyRow>
            <PropertyRow icon={<Icon name="project" style={{ color: PROJECT.color }} />} label="Project" onClick={() => navigate(tabPath('requirements'))}>{PROJECT.name}</PropertyRow>
          </PropertySection>
        ),
        more: <>
          <PropertySection title="Blueprints">
            {blueprints.map(b => <PropertyRow key={b.id} icon={<SpecMark record={b} />} label={b.key} onClick={() => navigate('/blueprint/' + b.key)}>{b.key} {b.title}</PropertyRow>)}
            {!blueprints.length && <PropertyRow icon="plus" label="Blueprint" placeholder="Add blueprint" onClick={add} />}
          </PropertySection>
          {orders.length > 0 && (
            <PropertySection title="Work orders">
              {orders.slice(0, 5).map(o => <PropertyRow key={o.id} icon={<StageMark stage={o.stage} />} label={STAGES[o.stage].words} onClick={() => navigate('/work-order/' + o.key)}>{o.key} {o.title}</PropertyRow>)}
            </PropertySection>
          )}
        </>,
      }}>
      <Body id={r.id} value={r.body} placeholder="What should it do, for whom, and why?" onChange={body => edit('requirements', r.id, { body })} />
      <Criteria value={r.criteria} onChange={criteria => edit('requirements', r.id, { criteria })} />
      <div className="iss-rule" />
      <Events lines={[['created the requirement', day(r.createdAt)], ...(using ? [[`approved ${using.key} with revision ${r.revision}`, day(using.approved!.at)] as [string, string]] : [])]} />
    </RecordPage>
  )
}

export function BlueprintPage({ id }: { id: string }) {
  const { world, edit, change } = useWorld()
  const pick = usePopover<HTMLElement>()
  const latest = useRef(world)
  latest.current = world
  const b = world.blueprints.find(x => x.key === id)
  if (!b) return <NotFound tab="blueprints" id={id} />
  const reqs = b.requirements.map(rid => world.requirements.find(r => r.id === rid)!)
  const orders = world.orders.filter(o => o.pins?.blueprint.id === b.id)
  const using = orders.filter(o => o.stage !== 'delivered' && o.stage !== 'canceled').length
  const moved = reqs.find(r => b.approved && r.revisionMark === 'changed')
  const stale = !!b.approved && (edited(b) || !!moved)
  const empty = !b.body.some(x => 'text' in x && x.text?.trim())
  const bare = reqs.find(r => !r.criteria.length)
  const blocked = !reqs.length ? 'Link a requirement first.' : empty ? 'Write how it will be built first.' : bare ? `${bare.key} has no acceptance criteria yet.` : null
  const next = (b.revision ?? 0) + 1
  const newOrder = () => openComposer('work-orders', { blueprint: b.id })
  const approve = () => {
    const now = '2026-12-21T05:00:00.000Z'
    change(w => ({
      ...w,
      blueprints: w.blueprints.map(x => x.id !== b.id ? x : { ...x, revision: next, revisionMark: 'kept', approved: { revision: next, at: now, by: 'mv', requirements: reqs.map(r => ({ id: r.id, revision: (r.revision ?? 0) + (edited(r) || !r.revision ? 1 : 0) })) } }),
      requirements: w.requirements.map(r => b.requirements.includes(r.id) ? { ...r, revision: (r.revision ?? 0) + (edited(r) || !r.revision ? 1 : 0), revisionMark: 'kept' } : r),
      revisions: [...w.revisions, { id: `${b.id}-r${next}`, kind: 'blueprint', of: b.id, key: b.key, project: b.project, n: next, title: b.title, body: b.body, criteria: [], requirements: [], mark: 'kept', at: now, by: 'mv', cause: 'approved' }],
    }))
    toast(`${b.key} approved, revision ${next}`, { action: 'New work order', onAction: newOrder })
  }
  const primary = b.approved && !stale ? <Button kind="primary" icon="plus" onClick={newOrder}>New work order</Button>
    : b.approved ? <SplitButton variant="primary" onClick={approve} menuLabel="More actions" menuItems={[{ id: 'wo', label: 'New work order', icon: 'plus', onSelect: newOrder }]}>Approve revision {next}</SplitButton>
      : <Button kind="primary" disabled={!!blocked} onClick={approve}>Approve</Button>
  const note = b.approved ? stale ? using ? `Approved revision ${b.approved.revision} is still used by ${using} work ${using === 1 ? 'order' : 'orders'}.` : undefined : `Approved revision ${b.approved.revision}, ${day(b.approved.at)}`
    : blocked ?? `Freezes this blueprint and ${reqs.map(r => r.key).join(', ')} as they are now.`
  const toggle = (rid: string) => edit('blueprints', b.id, { requirements: b.requirements.includes(rid) ? b.requirements.filter(x => x !== rid) : [...b.requirements, rid] })
  const revOf = (rid: string) => b.approved?.requirements.find(p => p.id === rid)?.revision
  return (
    <RecordPage key={b.id} tab="blueprints" record={b} siblings={world.blueprints.map(x => x.key)} onTitle={title => edit('blueprints', b.id, { title })}
      menu={[seeRevisions(b, world), { separator: true }, archive(b.key, 'blueprints')]}
      callout={stale && (
        <Callout tone="pending" size="sm" icon="pencil" title={`Edited since revision ${b.approved!.revision}`}>
          <p>{moved && !edited(b) ? `${moved.key} changed since you approved this. Work orders keep using the approved revisions.` : `Work orders keep using revision ${b.approved!.revision} until you approve again.`}</p>
          <Button size="sm" onClick={() => openRevisions(edited(b) ? b : moved!, latest.current)}>See changes</Button>
        </Callout>
      )}
      side={{
        primary, note,
        properties: (
          <PropertySection title="Properties">
            <PropertyRow icon={<SpecMark record={stale ? { ...b, revisionMark: 'changed' } : b} />} label="State" {...(b.revision && { onClick: () => openRevisions(b, world) })}>{specWords(stale ? { ...b, revisionMark: 'changed' } : b)}</PropertyRow>
            <PropertyRow icon={<Icon name="project" style={{ color: PROJECT.color }} />} label="Project" onClick={() => navigate(tabPath('blueprints'))}>{PROJECT.name}</PropertyRow>
          </PropertySection>
        ),
        more: orders.length > 0 && (
          <PropertySection title="Work orders">
            {orders.slice(0, 5).map(o => <PropertyRow key={o.id} icon={<StageMark stage={o.stage} />} label={STAGES[o.stage].words} onClick={() => navigate('/work-order/' + o.key)}>{o.key} {o.title}</PropertyRow>)}
          </PropertySection>
        ),
      }}>
      <Section title="Requirements" count={reqs.length || undefined} action={<Button ref={pick.ref as never} kind="ghost" size="sm" icon="plus" onClick={pick.toggle}>Add requirement</Button>}>
        <div className="pf-refs">{reqs.map(r => <RefRow key={r.id} mark={<SpecMark record={r} />} id={r.key} title={r.title} to={'/requirement/' + r.key} end={edited(r) && revOf(r.id) ? `Edited since revision ${revOf(r.id)}` : revOf(r.id) ? `Revision ${revOf(r.id)}` : specWords(r)} />)}</div>
        {!reqs.length && <p className="pf-hint">A blueprint is written for one or more requirements.</p>}
      </Section>
      {pick.open && <Menu anchor={pick.anchor} onClose={pick.close} align="end" search width={320} label="Requirements" placeholder="Add requirement…"
        items={world.requirements.map(r => ({ id: r.id, label: `${r.key} ${r.title}`, checked: b.requirements.includes(r.id), keepOpen: true, onSelect: () => toggle(r.id) }))} />}
      <Body id={b.id} value={b.body} placeholder="How will it be built? Name the parts, the data and the choices you made." onChange={body => edit('blueprints', b.id, { body })} />
      <div className="iss-rule" />
      <Events lines={[['created the blueprint', day(b.createdAt)], ...(b.approved ? [[`approved revision ${b.approved.revision}`, day(b.approved.at)] as [string, string]] : [])]} />
    </RecordPage>
  )
}
