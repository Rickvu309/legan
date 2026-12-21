import { useState, type ComponentProps } from 'react'
import type { Block, BlockType, DocumentTemplate, PageMargins, TemplateField } from '../../../../shared/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { update, uid, useStore } from '../../lib/store.ts'
import { Button, Checkbox, EmptyState, Icon, IconButton, Input, Textarea, Tooltip, toast } from '../../design-system/index.ts'
import { Page, SettingsTable, confirmDialog } from './kit.tsx'

type RowActions = NonNullable<ComponentProps<typeof SettingsTable<DocumentTemplate>>['rowActions']>

const pageOf = (t: DocumentTemplate) => `${t.format.paper}, ${t.format.font} ${t.format.size} pt`
const fieldCount = (t: DocumentTemplate) => t.fields?.length ? `${t.fields.length} ${t.fields.length === 1 ? 'field' : 'fields'}` : 'No fields'
const CRUMBS = { to: '/settings/templates?kind=document', label: 'Templates' }
const back = () => navigate(CRUMBS.to)

export function DocumentTemplateTable() {
  const templates = useStore(s => s.documentTemplates)
  const dup = (t: DocumentTemplate) => {
    const id = uid('dt')
    update(s => ({ documentTemplates: [...s.documentTemplates, { ...t, id, layout: t.layout || t.id, name: t.name + ' copy', blocks: t.blocks }] }))
    toast('Template duplicated')
  }
  const del = (t: DocumentTemplate) => confirmDialog({
    title: `Delete “${t.name}”?`, confirm: 'Delete template', danger: true,
    body: 'Documents already made from it keep their text, and export to Word as plain documents.',
    onConfirm: () => { update(s => ({ documentTemplates: s.documentTemplates.filter(x => x.id !== t.id) })); toast('Template deleted') },
  })
  const menu: RowActions = t => [
    { id: 'edit', label: 'Edit template', icon: 'edit', onSelect: () => navigate('/settings/templates/' + t.id) },
    { id: 'dup', label: 'Duplicate', icon: 'copy', onSelect: () => dup(t) },
    { separator: true },
    { id: 'del', label: 'Delete template', icon: 'trash', danger: true, onSelect: () => del(t) },
  ]
  return (
    <SettingsTable label="Document templates" className="s-templates" rowActions={menu}
      onRowClick={t => navigate('/settings/templates/' + t.id)}
      rows={templates}
      columns={[
        { key: 'name', label: 'Name', render: t => (
          <a className="s-cell-title" href={hrefTo('/settings/templates/' + t.id)}><Icon name="template" /><span>{t.name}</span></a>
        ) },
        { key: 'standard', label: 'Standard', width: 176, render: t => <Clip text={t.standard || 'House style'} /> },
        { key: 'page', label: 'Page', width: 190, render: t => <Clip text={pageOf(t)} /> },
        { key: 'fields', label: 'Fields', width: 104, render: fieldCount },
      ]} />
  )
}

const Clip = ({ text }: { text: string }) => <Tooltip label={text}><span className="s-clip" tabIndex={0}>{text}</span></Tooltip>

const PREFIX: Partial<Record<BlockType, string>> = { h: '# ', li: '- ', ol: '1. ' }
const outlineText = (blocks: readonly Block[] | undefined) => (blocks || []).filter(b => b.type !== 'table').map(b => (PREFIX[b.type] || '') + (('text' in b && b.text) || '')).join('\n')
const outlineBlocks = (text: string): Block[] => text.split('\n').map(line => {
  const m = /^(# |- |1[.)] )/.exec(line)
  const type = !m ? 'p' : m[1] === '# ' ? 'h' : m[1] === '- ' ? 'li' : 'ol'
  return { id: uid('b'), type, text: m ? line.slice(m[1]!.length) : line }
})
const MARGINS: [keyof PageMargins, string][] = [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']]
const BLANK: Omit<DocumentTemplate, 'id'> = { name: '', summary: '', standard: '', layout: 'plain', guidelines: [], fields: [],
  format: { paper: 'A4', width: 210, height: 297, margins: { top: 25, bottom: 25, left: 25, right: 25 }, font: 'Arial', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' } }

export function EditDocumentTemplate({ id }: { id: string }) {
  const templates = useStore(s => s.documentTemplates)
  const existing = templates.find(t => t.id === id)
  const isNew = id === 'new'
  const base = existing || BLANK
  const [name, setName] = useState(base.name)
  const [summary, setSummary] = useState(base.summary || '')
  const [standard, setStandard] = useState(base.standard || '')
  const [format, setFormat] = useState(base.format)
  const [fields, setFields] = useState(() => (base.fields || []).map(f => ({ ...f })))
  const [outline, setOutline] = useState(() => outlineText(base.blocks || []))
  const [err, setErr] = useState('')
  if (!existing && !isNew) {
    return <Page crumbs={CRUMBS}><EmptyState title="Template not found" text="It may have been deleted." /></Page>
  }
  const num = (v: string) => Math.max(0, Number(String(v).replace(',', '.')) || 0)
  const setMargin = (k: keyof PageMargins, v: string) => setFormat(f => ({ ...f, margins: { ...f.margins, [k]: num(v) } }))
  const setField = (i: number, changes: Partial<TemplateField>) => setFields(list => list.map((f, j) => j === i ? { ...f, ...changes } : f))
  const save = () => {
    if (!name.trim()) { setErr('Enter a template name'); return }
    const rec = {
      name: name.trim(), summary: summary.trim(), standard: standard.trim(), format,
      fields: fields.filter(f => f.label.trim()).map(f => ({ ...f, label: f.label.trim(), id: f.id || uid('field') })),
      blocks: outlineBlocks(outline),
    }
    if (isNew) update(s => ({ documentTemplates: [...s.documentTemplates, { ...BLANK, id: uid('dt'), ...rec }] }))
    else update(s => ({ documentTemplates: s.documentTemplates.map(t => t.id === id ? { ...t, ...rec } : t) }))
    toast(isNew ? 'Template created' : 'Template saved')
    back()
  }
  return (
    <Page crumbs={CRUMBS} title={isNew ? 'New document template' : 'Edit document template'} sub="Documents made from it start with these fields and this outline, and export to Word on this page.">
      <div className="s-form s-dtpl">
        <div className="grp">
          <label className="s-fl" htmlFor="dt-name">Name</label>
          <Input id="dt-name" autoFocus={isNew} invalid={!!err} value={name} onChange={e => { setName(e.target.value); setErr('') }} spellCheck={false} />
          {err && <div className="s-err" style={{ padding: '6px 0 0' }}>{err}</div>}
        </div>
        <div className="grp">
          <label className="s-fl" htmlFor="dt-summary">Description</label>
          <Input id="dt-summary" value={summary} onChange={e => setSummary(e.target.value)} />
        </div>
        <div className="grp">
          <label className="s-fl" htmlFor="dt-standard">Standard</label>
          <Input id="dt-standard" value={standard} placeholder="For example, Nghị định 30/2020/NĐ-CP" onChange={e => setStandard(e.target.value)} />
        </div>
        <div className="grp">
          <div className="s-fl">Page</div>
          <div className="s-dtpl-page">
            {MARGINS.map(([k, label]) => (
              <label key={k} className="s-dtpl-num"><span>{label} margin</span>
                <Input inputMode="decimal" value={String(format.margins[k])} aria-label={`${label} margin in millimetres`} onChange={e => setMargin(k, e.target.value)} /><i>mm</i></label>
            ))}
            <label className="s-dtpl-num s-dtpl-font"><span>Font</span><Input value={format.font} aria-label="Font" onChange={e => setFormat(f => ({ ...f, font: e.target.value }))} /></label>
            <label className="s-dtpl-num"><span>Size</span><Input inputMode="decimal" value={String(format.size)} aria-label="Font size in points" onChange={e => setFormat(f => ({ ...f, size: num(e.target.value) || 11 }))} /><i>pt</i></label>
          </div>
          <div className="s-hint">{format.paper}, {format.width} by {format.height} mm.</div>
        </div>
        <div className="grp">
          <div className="s-fl"><span>Fields</span>
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" className="s-fieldbtn" onClick={() => setFields(list => [...list, { id: '', label: '', required: false }])}>Add field</button>
          </div>
          <div className="s-dtpl-fields" role="list" aria-label="Fields">
            {fields.map((f, i) => (
              <div key={f.id || 'new' + i} className="s-dtpl-field" role="listitem">
                <Input value={f.label} placeholder="Field name" aria-label={`Field ${i + 1} name`} onChange={e => setField(i, { label: e.target.value })} />
                <label className="s-dtpl-req"><Checkbox checked={!!f.required} label={`${f.label || 'Field ' + (i + 1)} is required`} onChange={on => setField(i, { required: on })} />Required</label>
                <IconButton icon="close" size="sm" label={`Remove ${f.label || 'field ' + (i + 1)}`} onClick={() => setFields(list => list.filter((_, j) => j !== i))} />
              </div>
            ))}
            {!fields.length && <div className="s-hint" style={{ marginTop: 0 }}>No fields. The document starts with its outline only.</div>}
          </div>
        </div>
        <div className="grp">
          <label className="s-fl" htmlFor="dt-outline">Starting outline</label>
          <Textarea id="dt-outline" autoSize rows={4} value={outline} onChange={e => setOutline(e.target.value)} spellCheck={false} />
          <div className="s-hint">One block per line. Start a line with # for a heading, - for a bullet or 1. for a numbered item.</div>
        </div>
      </div>
      <div className="s-actions" style={{ marginTop: 25 }}>
        <Button onClick={back}>Cancel</Button>
        <Button kind="primary" onClick={save}>Save template</Button>
      </div>
    </Page>
  )
}
