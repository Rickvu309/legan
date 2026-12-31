import { useEffect, useRef, useState, type ComponentProps, type RefObject } from 'react'
import type { IssueTemplate } from '../../../../shared/index.ts'
import { useStore, update, insert, remove, uid } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { navigate, hrefTo, useRoute } from '../../lib/router.ts'
import { stamped, whenText } from '../../lib/when.ts'
import { may } from '../../lib/rights/rights.ts'
import { whenSaved } from '../../lib/saved/saved.ts'
import { Input, Button, Icon, Avatar, CutText, EmptyState, Menu, SegmentedControl, usePopover, toast } from '../../design-system/index.ts'
import { FieldError, Page, SettingsTable, confirmDialog, me, nameOf, MetaGap } from './kit.tsx'
import { DocumentTemplateTable, EditDocumentTemplate } from './documentTemplates.tsx'

const FIELDS = ['first name', 'last name', 'company', 'meeting day', 'deliverable', 'due date', 'project', 'amount', 'invoice number', 'sender']
const TYPE_LABEL: Record<IssueTemplate['type'], string> = { draft: 'Draft template', issue: 'Issue template' }

type RowActions = NonNullable<ComponentProps<typeof SettingsTable<IssueTemplate>>['rowActions']>
type EditorApi = { insert: (name: string) => void }

const isElement = (n: Node): n is HTMLElement => n.nodeType === 1
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const chipHtml = (name: string) => `<span class="s-field" contenteditable="false" data-field="${esc(name)}">${esc(name)}</span>`
const inlineHtml = (text: string) => esc(text).replace(/\{\{([^}]+)\}\}/g, (_, n: string) => chipHtml(n)).replace(/\n/g, '<br>')
const toHtml = (text: string) => text.split('\n\n').map(p => `<p>${inlineHtml(p) || '<br>'}</p>`).join('')
function inlineText(node: Node): string {
  let out = ''
  node.childNodes.forEach(n => {
    if (n.nodeType === 3) out += n.nodeValue
    else if (isElement(n)) {
      if (n.dataset?.['field']) out += `{{${n.dataset['field']}}}`
      else if (n.tagName === 'BR') { if (n.nextSibling || !n.parentElement || n.parentElement.childNodes.length > 1) out += '\n' }
      else out += inlineText(n)
    }
  })
  return out
}
function fromDom(root: Node) {
  const paras: string[] = []
  let loose = ''
  root.childNodes.forEach(n => {
    if (isElement(n) && /^(P|DIV)$/.test(n.tagName)) { if (loose) { paras.push(loose); loose = '' } paras.push(inlineText(n)) }
    else if (n.nodeType === 3) loose += n.nodeValue
    else if (isElement(n)) loose += n.dataset?.['field'] ? `{{${n.dataset['field']}}}` : inlineText(n)
  })
  if (loose) paras.push(loose)
  return paras.join('\n\n')
}

type TokenEditorProps = { initial: string; onChange: (text: string) => void; apiRef: RefObject<EditorApi | null>; label: string }

function TokenEditor({ initial, onChange, apiRef, label }: TokenEditorProps) {
  const ref = useRef<HTMLDivElement>(null)
  const range = useRef<Range | null>(null)
  useEffect(() => {
    ref.current!.innerHTML = toHtml(initial)
    document.execCommand('defaultParagraphSeparator', false, 'p')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const remember = () => {
    const sel = getSelection()!
    if (sel.rangeCount && ref.current!.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange()
  }
  useEffect(() => {
    apiRef.current = {
      insert(name) {
        const el = ref.current!
        el.focus()
        const sel = getSelection()!
        let r = range.current
        if (!r || !el.contains(r.startContainer)) { r = document.createRange(); const last = el.lastElementChild || el; r.selectNodeContents(last); r.collapse(false) }
        sel.removeAllRanges(); sel.addRange(r)
        r.deleteContents()
        const tpl = document.createElement('template')
        tpl.innerHTML = chipHtml(name)
        const chip = tpl.content.firstChild!
        r.insertNode(chip)
        r.setStartAfter(chip); r.collapse(true)
        sel.removeAllRanges(); sel.addRange(r)
        range.current = r.cloneRange()
        onChange(fromDom(el))
      },
    }
  })
  return (
    <div ref={ref} className="s-editor" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label}
      onInput={() => { remember(); onChange(fromDom(ref.current!)) }} onKeyUp={remember} onMouseUp={remember} onBlur={remember} spellCheck={false}
      onPaste={e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')) }} />
  )
}

const KINDS = [
  { id: 'issue', label: 'Issue', menu: 'Issue template', icon: 'issue', empty: 'No issue templates yet', text: 'A template starts new issues with the same title, description and team.' },
  ...available('reviews') ? [{ id: 'draft', label: 'Draft', menu: 'Draft template', icon: 'file', empty: 'No draft templates yet', text: 'A template starts new drafts with the same text.' }] : [],
  { id: 'document', label: 'Document', menu: 'Document template', icon: 'template', empty: 'No document templates yet', text: 'A template starts letters and memos in your house style.' },
]
export const templatesPath = (kind: string) => '/settings/templates' + (kind && kind !== 'issue' ? '?kind=' + kind : '')

export function Templates() {
  const templates = useStore(s => s.templates)
  const documentTemplates = useStore(s => s.documentTemplates)
  const teams = useStore(s => s.teams)
  const writes = useStore(s => may('templates', 'change', s))
  const asked = useRoute().query['kind']
  const [kind, setKind] = useState(() => KINDS.some(k => k.id === asked) ? asked! : 'issue')
  const newMenu = usePopover<HTMLButtonElement>()
  const teamName = (id: string | undefined) => teams.find(t => t.id === id)?.name ?? 'No team'
  const current = KINDS.find(k => k.id === kind)!

  const dup = (t: IssueTemplate) => whenSaved(() => insert('templates', { ...t, id: uid('tpl'), name: t.name + ' copy', owner: me().id, updated: stamped('Jan 15') }), () => toast('Template duplicated'))
  const del = (t: IssueTemplate) => confirmDialog({ title: `Delete “${t.name}”?`, confirm: 'Delete template', tone: 'danger', body: t.type === 'draft' ? 'Drafts already made from it stay as they are.' : 'Issues already made from it stay as they are.', onConfirm: () => whenSaved(() => remove('templates', t.id), () => toast('Template deleted')) })
  const menu: RowActions = t => [
    { id: 'edit', label: 'Edit template', icon: 'edit', onSelect: () => navigate('/settings/templates/' + t.id) },
    { id: 'dup', label: 'Duplicate', icon: 'copy', onSelect: () => dup(t) },
    { separator: true },
    { id: 'del', label: 'Delete template', icon: 'trash', danger: true, onSelect: () => del(t) },
  ]
  const workRows = templates.filter(t => t.type === kind)
  const rows = kind === 'document' ? documentTemplates : workRows

  return (
    <Page title="Templates" docs="templates" sub={available('reviews') ? 'Starting points for issues, drafts and documents.' : 'Starting points for issues and documents.'}
      actions={writes && <>
        <Button ref={newMenu.ref} kind="primary" onClick={newMenu.toggle} aria-haspopup="menu" aria-expanded={newMenu.open}>New template</Button>
        {newMenu.open && <Menu anchor={newMenu.anchor} onClose={newMenu.close} align="end" width={200}
          items={KINDS.map(k => ({ id: k.id, label: k.menu, icon: k.icon, onSelect: () => navigate('/settings/templates/new?type=' + k.id) }))} />}
      </>}>
      <div className="s-tools">
        <SegmentedControl label="Template kind" options={KINDS.map(k => ({ id: k.id, label: k.label }))} value={kind} onChange={setKind} />
      </div>
      {!rows.length ? (
        <EmptyState title={current.empty} />
      ) : kind === 'document' ? <DocumentTemplateTable /> : <SettingsTable<IssueTemplate> label={current.menu + 's'} className="s-templates"
        {...(writes && { rowActions: menu, onRowClick: t => navigate('/settings/templates/' + t.id) })}
        rows={workRows}
        columns={[
          { key: 'name', label: 'Name', render: t => {
            const named = <><Icon name={current.icon} /><CutText>{t.name}</CutText></>
            return writes ? <a className="s-cell-title" href={hrefTo('/settings/templates/' + t.id)}>{named}</a> : <span className="s-cell-title">{named}</span>
          } },
          { key: 'team', label: 'Team', width: 120, render: t => teamName(t.team) },
          { key: 'owner', label: 'Owner', width: 150, render: t => (
            <span className="s-cell-person"><Avatar id={t.owner} size={18} /><span>{nameOf(t.owner)}</span></span>
          ) },
          { key: 'updated', label: 'Updated', width: 106, render: t => whenText(t.updated, { day: true }) },
        ]} />}
    </Page>
  )
}

const CRUMBS = { to: '/settings/templates', label: 'Templates' }

type EditTemplateProps = { id: string; type: string | undefined }

export function EditTemplate({ id, type }: EditTemplateProps) {
  const documentTemplate = useStore(s => (id === 'new' ? type === 'document' : s.documentTemplates.some(t => t.id === id)))
  const writes = useStore(s => may('templates', 'change', s))
  if (!writes) return <Templates />
  if (documentTemplate) return <EditDocumentTemplate key={id} id={id} />
  return <EditWorkTemplate id={id} type={type} />
}

function EditWorkTemplate({ id, type }: EditTemplateProps) {
  const templates = useStore(s => s.templates)
  const teams = useStore(s => s.teams)
  const existing = templates.find(t => t.id === id)
  const isNew = id === 'new'
  const tType = existing?.type ?? (type === 'issue' || !available('reviews') ? 'issue' : 'draft')
  const [name, setName] = useState(existing?.name ?? '')
  const [subject, setSubject] = useState(existing?.subject ?? '')
  const [body, setBody] = useState(existing?.body ?? '')
  const [team, setTeam] = useState(existing?.team ?? teams.find(t => !t.archived)?.id)
  const [err, setErr] = useState('')
  const api = useRef<EditorApi | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const fieldMenu = usePopover<HTMLButtonElement>()
  const teamMenu = usePopover<HTMLButtonElement>()
  const back = () => navigate(templatesPath(tType))

  if (!existing && !isNew) {
    return <Page crumbs={CRUMBS}><EmptyState title="Template not found" /></Page>
  }
  const ownerId = existing?.owner ?? me().id
  const teamName = teams.find(t => t.id === team)?.name ?? 'Team'
  const save = () => {
    if (!name.trim()) { setErr('Enter a template name'); nameField.current?.focus(); return }
    const rec = { name: name.trim(), subject, body, team, updated: stamped('Jan 15') }
    whenSaved(() => {
      if (isNew) insert('templates', { id: uid('tpl'), type: tType, owner: ownerId, ...rec })
      else update(s => ({ templates: s.templates.map(t => t.id === id ? { ...t, ...rec } : t) }))
    }, () => toast(isNew ? 'Template created' : 'Template saved'))
    back()
  }
  const isDraft = tType === 'draft'

  return (
    <Page crumbs={CRUMBS} title={isNew ? 'New template' : 'Edit template'}
      sub={<>
        <button ref={teamMenu.ref} type="button" className="pick" onClick={teamMenu.toggle} aria-haspopup="menu" aria-label={'Change team: ' + teamName}>{teamName}</button>
        <MetaGap />{TYPE_LABEL[tType]}<MetaGap />{nameOf(ownerId)}
        {teamMenu.open && <Menu anchor={teamMenu.anchor} onClose={teamMenu.close} width={200} items={teams.filter(t => !t.archived).map(t => ({ id: t.id, label: t.name, checked: t.id === team, onSelect: () => setTeam(t.id) }))} />}
      </>}>
      <div className="s-form">
        <div className="grp">
          <label className="s-fl" htmlFor="tpl-name">Name</label>
          <Input ref={nameField} id="tpl-name" autoFocus={isNew} invalid={!!err} aria-describedby={err ? 'tpl-name-error' : undefined} value={name} onChange={e => { setName(e.target.value); setErr('') }} spellCheck={false} />
          {err && <FieldError id="tpl-name-error">{err}</FieldError>}
        </div>
        <div className="grp">
          <label className="s-fl" htmlFor="tpl-subject">{isDraft ? 'Subject' : 'Issue title'}</label>
          <Input id="tpl-subject" value={subject} onChange={e => setSubject(e.target.value)} spellCheck={false} />
        </div>
        <div>
          <div className="s-fl" style={{ minHeight: 24, marginBottom: 5, marginTop: -4 }}>
            <span>{isDraft ? 'Message' : 'Description'}</span>
            {isDraft && <button ref={fieldMenu.ref} type="button" className="s-fieldbtn" onMouseDown={e => e.preventDefault()} onClick={fieldMenu.toggle} aria-haspopup="menu" aria-expanded={fieldMenu.open}>Insert field</button>}
            {isDraft && fieldMenu.open && <Menu anchor={fieldMenu.anchor} onClose={fieldMenu.close} align="end" width={180} items={FIELDS.map(f => ({ id: f, label: f, onSelect: () => api.current?.insert(f) }))} />}
          </div>
          <TokenEditor initial={body} onChange={setBody} apiRef={api} label={isDraft ? 'Message' : 'Description'} />
        </div>
        {isDraft && <div className="s-hint">Legan asks about missing details before preparing a private draft.</div>}
      </div>
      <div className="s-actions" style={{ marginTop: 25 }}>
        <Button onClick={back}>Cancel</Button>
        <Button kind="primary" onClick={save}>Save template</Button>
      </div>
    </Page>
  )
}
