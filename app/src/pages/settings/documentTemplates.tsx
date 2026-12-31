import { useRef, useState, type ComponentProps } from 'react'
import type { Block, BlockType, DocumentTemplate, PageMargins } from '../../../../shared/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { update, uid, useStore } from '../../lib/store.ts'
import { may } from '../../lib/rights/rights.ts'
import { whenSaved } from '../../lib/saved/saved.ts'
import { Button, Checkbox, CutText, EmptyState, Icon, IconButton, Input, Textarea, Tooltip, toast } from '../../design-system/index.ts'
import { FieldError, Page, SettingsTable, confirmDialog } from './kit.tsx'
import { NO_CHANGES, editField, removeField, templateNow, templateSaved, type FieldsDraft, type TemplateDraft } from './formDrafts.ts'

type RowActions = NonNullable<ComponentProps<typeof SettingsTable<DocumentTemplate>>['rowActions']>

const pageOf = (t: DocumentTemplate) => `${t.format.paper}, ${t.format.font} ${t.format.size} pt`
const fieldCount = (t: DocumentTemplate) => t.fields?.length ? `${t.fields.length} ${t.fields.length === 1 ? 'field' : 'fields'}` : 'No fields'
const CRUMBS = { to: '/settings/templates?kind=document', label: 'Templates' }
const back = () => navigate(CRUMBS.to)

export function DocumentTemplateTable() {
  const templates = useStore(s => s.documentTemplates)
  const writes = useStore(s => may('documentTemplates', 'change', s))
  const dup = (t: DocumentTemplate) => {
    const id = uid('dt')
    whenSaved(() => update(s => ({ documentTemplates: [...s.documentTemplates, { ...t, id, layout: t.layout || t.id, name: t.name + ' copy', blocks: t.blocks }] })), () => toast('Template duplicated'))
  }
  const del = (t: DocumentTemplate) => confirmDialog({
    title: `Delete “${t.name}”?`, confirm: 'Delete template', tone: 'danger',
    body: 'Documents already made from it keep their text, and export to Word as plain documents.',
    onConfirm: () => whenSaved(() => update(s => ({ documentTemplates: s.documentTemplates.filter(x => x.id !== t.id) })), () => toast('Template deleted')),
  })
  const menu: RowActions = t => [
    { id: 'edit', label: 'Edit template', icon: 'edit', onSelect: () => navigate('/settings/templates/' + t.id) },
    { id: 'dup', label: 'Duplicate', icon: 'copy', onSelect: () => dup(t) },
    { separator: true },
    { id: 'del', label: 'Delete template', icon: 'trash', danger: true, onSelect: () => del(t) },
  ]
  return (
    <SettingsTable<DocumentTemplate> label="Document templates" className="s-templates"
      {...(writes && { rowActions: menu, onRowClick: t => navigate('/settings/templates/' + t.id) })}
      rows={templates}
      columns={[
        { key: 'name', label: 'Name', render: t => {
          const named = <><Icon name="template" /><CutText>{t.name}</CutText></>
          return writes ? <a className="s-cell-title" href={hrefTo('/settings/templates/' + t.id)}>{named}</a> : <span className="s-cell-title">{named}</span>
        } },
        { key: 'standard', label: 'Standard', width: 176, render: t => <Clip text={t.standard || 'House style'} /> },
        { key: 'page', label: 'Page', width: 190, render: t => <Clip text={pageOf(t)} /> },
        { key: 'fields', label: 'Fields', width: 104, render: fieldCount },
      ]} />
  )
}

const Clip = ({ text }: { text: string }) => <Tooltip label={text}><span className="s-clip" tabIndex={0}>{text}</span></Tooltip>

const PREFIX: Partial<Record<BlockType, string>> = { h: '# ', li: '- ', ol: '1. ' }
const outlineText = (blocks: readonly Block[] | undefined) => (blocks || []).filter(b => b.type !== 'table' && b.type !== 'picture').map(b => (PREFIX[b.type] || '') + (('text' in b && b.text) || '')).join('\n')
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
  const [draft, setDraft] = useState(NO_CHANGES)
  const [typedOutline, setOutline] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const nameField = useRef<HTMLInputElement>(null)
  if (!existing && !isNew) {
    return <Page crumbs={CRUMBS}><EmptyState title="Template not found" /></Page>
  }
  const num = (v: string) => Math.max(0, Number(String(v).replace(',', '.')) || 0)
  const { name, summary, standard, format, fields } = templateNow(base, draft)
  const outline = typedOutline ?? outlineText(base.blocks)
  const change = (part: 'words' | 'page' | 'margins', changes: TemplateDraft[typeof part]) => setDraft(d => ({ ...d, [part]: { ...d[part], ...changes } }))
  const setFields = (next: (fields: FieldsDraft) => FieldsDraft) => setDraft(d => ({ ...d, fields: next(d.fields) }))
  const save = () => {
    if (!name.trim()) { setErr('Enter a template name'); nameField.current?.focus(); return }
    const saved = <T extends typeof base>(now: T): T => {
      const next = templateSaved(now, draft)
      const text = typedOutline ?? outlineText(now.blocks)
      return isNew || text !== outlineText(now.blocks) ? { ...next, blocks: outlineBlocks(text) } : next
    }
    whenSaved(() => {
      if (isNew) update(s => ({ documentTemplates: [...s.documentTemplates, saved({ ...BLANK, id: uid('dt') })] }))
      else update(s => ({ documentTemplates: s.documentTemplates.map(t => t.id === id ? saved(t) : t) }))
    }, () => toast(isNew ? 'Template created' : 'Template saved'))
    back()
  }
  return (
    <Page crumbs={CRUMBS} title={isNew ? 'New document template' : 'Edit document template'} sub="New documents start with these fields, outline, and page setup for Word export.">
      <div className="s-form s-dtpl">
        <div className="grp">
          <label className="s-fl" htmlFor="dt-name">Name</label>
          <Input ref={nameField} id="dt-name" autoFocus={isNew} invalid={!!err} aria-describedby={err ? 'dt-name-error' : undefined} value={name} onChange={e => { change('words', { name: e.target.value }); setErr('') }} spellCheck={false} />
          {err && <FieldError id="dt-name-error">{err}</FieldError>}
        </div>
        <div className="grp">
          <label className="s-fl" htmlFor="dt-summary">Description</label>
          <Input id="dt-summary" value={summary || ''} onChange={e => change('words', { summary: e.target.value })} />
        </div>
        <div className="grp">
          <label className="s-fl" htmlFor="dt-standard">Standard</label>
          <Input id="dt-standard" value={standard || ''} placeholder="For example, Nghị định 30/2020/NĐ-CP" onChange={e => change('words', { standard: e.target.value })} />
        </div>
        <div className="grp">
          <div className="s-fl">Page</div>
          <div className="s-dtpl-page">
            {MARGINS.map(([k, label]) => (
              <label key={k} className="s-dtpl-num"><span>{label} margin</span>
                <Input inputMode="decimal" value={String(format.margins[k])} aria-label={`${label} margin in millimeters`} onChange={e => change('margins', { [k]: num(e.target.value) })} /><i>mm</i></label>
            ))}
            <label className="s-dtpl-num s-dtpl-font"><span>Font</span><Input value={format.font} aria-label="Font" onChange={e => change('page', { font: e.target.value })} /></label>
            <label className="s-dtpl-num"><span>Size</span><Input inputMode="decimal" value={String(format.size)} aria-label="Font size in points" onChange={e => change('page', { size: num(e.target.value) || 11 })} /><i>pt</i></label>
          </div>
          <div className="s-hint">{format.paper}, {format.width} by {format.height} mm.</div>
        </div>
        <div className="grp">
          <div className="s-fl"><span>Fields</span>
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" className="s-fieldbtn" onClick={() => setFields(d => ({ ...d, added: [...d.added, { id: uid('field'), label: '', required: false }] }))}>Add field</button>
          </div>
          <div className="s-dtpl-fields" role={fields.length ? 'list' : 'group'} aria-label="Fields">
            {fields.map((f, i) => (
              <div key={f.id} className="s-dtpl-field" role="listitem">
                <Input value={f.label} placeholder="Field name" aria-label={`Field ${i + 1} name`} onChange={e => setFields(d => editField(d, f, { label: e.target.value }))} />
                <label className="s-dtpl-req"><Checkbox checked={!!f.required} label={`${f.label || 'Field ' + (i + 1)} is required`} onChange={on => setFields(d => editField(d, f, { required: on }))} />Required</label>
                <IconButton icon="close" size="sm" label={`Remove ${f.label || 'field ' + (i + 1)}`} onClick={() => setFields(d => removeField(d, base.fields || [], f.id))} />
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
