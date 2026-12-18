import { useEffect, useRef, useState } from 'react'
import { useStore, update, insert, remove, uid } from '../../lib/store.js'
import { available } from '../../lib/available.js'
import { navigate, hrefTo } from '../../lib/router.js'
import { stamped, whenText } from '../../lib/when.js'
import { Input, Button, Icon, Avatar, EmptyState, Menu, usePopover, toast } from '../../design-system'
import { Page, SettingsTable, confirmDialog, me, nameOf, MetaGap } from './kit.jsx'
import { DocumentTemplateTable, EditDocumentTemplate } from './documentTemplates.jsx'

const FIELDS = ['first name', 'last name', 'company', 'meeting day', 'deliverable', 'due date', 'project', 'amount', 'invoice number', 'sender']
const TYPE_LABEL = { draft: 'Draft template', issue: 'Issue template' }

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const chipHtml = name => `<span class="s-field" contenteditable="false" data-field="${esc(name)}">${esc(name)}</span>`
const inlineHtml = text => esc(text).replace(/\{\{([^}]+)\}\}/g, (_, n) => chipHtml(n)).replace(/\n/g, '<br>')
const toHtml = text => text.split('\n\n').map(p => `<p>${inlineHtml(p) || '<br>'}</p>`).join('')
function inlineText(node) {
  let out = ''
  node.childNodes.forEach(n => {
    if (n.nodeType === 3) out += n.nodeValue
    else if (n.nodeType === 1) {
      if (n.dataset?.field) out += `{{${n.dataset.field}}}`
      else if (n.tagName === 'BR') { if (n.nextSibling || !n.parentElement || n.parentElement.childNodes.length > 1) out += '\n' }
      else out += inlineText(n)
    }
  })
  return out
}
function fromDom(root) {
  const paras = []
  let loose = ''
  root.childNodes.forEach(n => {
    if (n.nodeType === 1 && /^(P|DIV)$/.test(n.tagName)) { if (loose) { paras.push(loose); loose = '' } paras.push(inlineText(n)) }
    else if (n.nodeType === 3) loose += n.nodeValue
    else if (n.nodeType === 1) loose += n.dataset?.field ? `{{${n.dataset.field}}}` : inlineText(n)
  })
  if (loose) paras.push(loose)
  return paras.join('\n\n')
}

function TokenEditor({ initial, onChange, apiRef, label }) {
  const ref = useRef(null)
  const range = useRef(null)
  useEffect(() => {
    ref.current.innerHTML = toHtml(initial)
    document.execCommand('defaultParagraphSeparator', false, 'p')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const remember = () => {
    const sel = getSelection()
    if (sel.rangeCount && ref.current.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange()
  }
  useEffect(() => {
    apiRef.current = {
      insert(name) {
        const el = ref.current
        el.focus()
        const sel = getSelection()
        let r = range.current
        if (!r || !el.contains(r.startContainer)) { r = document.createRange(); const last = el.lastElementChild || el; r.selectNodeContents(last); r.collapse(false) }
        sel.removeAllRanges(); sel.addRange(r)
        r.deleteContents()
        const tpl = document.createElement('template')
        tpl.innerHTML = chipHtml(name)
        const chip = tpl.content.firstChild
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
      onInput={() => { remember(); onChange(fromDom(ref.current)) }} onKeyUp={remember} onMouseUp={remember} onBlur={remember} spellCheck={false}
      onPaste={e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')) }} />
  )
}

export function Templates() {
  const templates = useStore(s => s.templates)
  const teams = useStore(s => s.teams)
  const newMenu = usePopover()
  const teamName = id => teams.find(t => t.id === id)?.name ?? 'No team'

  const dup = t => { insert('templates', { ...t, id: uid('tpl'), name: t.name + ' copy', owner: me().id, updated: stamped('Jan 15') }); toast('Template duplicated') }
  const del = t => confirmDialog({ title: `Delete “${t.name}”?`, confirm: 'Delete template', danger: true, body: available('reviews') ? 'Issues and drafts already made from it stay as they are.' : 'Issues already made from it stay as they are.', onConfirm: () => { remove('templates', t.id); toast('Template deleted') } })
  const menu = t => [
    { id: 'edit', label: 'Edit template', icon: 'edit', onSelect: () => navigate('/settings/templates/' + t.id) },
    { id: 'dup', label: 'Duplicate', icon: 'copy', onSelect: () => dup(t) },
    { separator: true },
    { id: 'del', label: 'Delete template', icon: 'trash', danger: true, onSelect: () => del(t) },
  ]
  const groups = [...available('reviews') ? [['draft', 'Draft templates']] : [], ['issue', 'Issue templates']].map(([type, label]) => [label, type, templates.filter(t => t.type === type)])

  return (
    <Page wide title="Templates" sub={available('reviews') ? 'Starting points for issues, drafts and documents.' : 'Starting points for issues and documents.'}
      actions={<>
        <Button ref={newMenu.ref} kind="primary" style={{ width: 115 }} onClick={newMenu.toggle} aria-haspopup="menu" aria-expanded={newMenu.open}>New template</Button>
        {newMenu.open && <Menu anchor={newMenu.anchor} onClose={newMenu.close} align="end" width={200} items={[
          available('reviews') && { id: 'draft', label: 'Draft template', icon: 'file', onSelect: () => navigate('/settings/templates/new?type=draft') },
          { id: 'issue', label: 'Issue template', icon: 'issue', onSelect: () => navigate('/settings/templates/new?type=issue') },
          { id: 'document', label: 'Document template', icon: 'libTemplate', onSelect: () => navigate('/settings/templates/new?type=document') },
        ].filter(Boolean)} />}
      </>}>
      {groups.every(([, , rows]) => !rows.length) ? available('reviews') ? (
        <EmptyState title="No issue or draft templates yet" text="A template fills in a new issue or draft with the same title, fields and text, so repeat work starts from the same place.">
          <Button kind="primary" onClick={() => navigate('/settings/templates/new?type=issue')}>New issue template</Button>
          <Button onClick={() => navigate('/settings/templates/new?type=draft')}>New draft template</Button>
        </EmptyState>
      ) : (
        <EmptyState title="No issue templates yet" text="A template fills in a new issue with the same title, fields and text, so repeat work starts from the same place.">
          <Button kind="primary" onClick={() => navigate('/settings/templates/new?type=issue')}>New issue template</Button>
        </EmptyState>
      ) : <SettingsTable label="Templates" className="s-templates" rowActions={menu}
        onRowClick={t => navigate('/settings/templates/' + t.id)}
        groups={groups.map(([label, id, rows]) => ({ label, id, rows }))}
        columns={[
          { key: 'name', label: 'Name', width: 360, render: t => (
            <a className="s-cell-title" href={hrefTo('/settings/templates/' + t.id)}>
              <Icon name={t.type === 'draft' ? 'file' : 'issue'} /><span>{t.name}</span>
            </a>
          ) },
          { key: 'team', label: 'Team', width: 200, render: t => teamName(t.team) },
          { key: 'owner', label: 'Owner', width: 240, render: t => (
            <span className="s-cell-person"><Avatar id={t.owner} size={18} /><span>{nameOf(t.owner)}</span></span>
          ) },
          { key: 'updated', label: 'Updated', render: t => whenText(t.updated, { day: true }) },
        ]} />}
      <DocumentTemplateTable />
    </Page>
  )
}

export function EditTemplate({ id, type }) {
  const documentTemplate = useStore(s => (id === 'new' ? type === 'document' : s.documentTemplates.some(t => t.id === id)))
  if (documentTemplate) return <EditDocumentTemplate key={id} id={id} />
  return <EditWorkTemplate id={id} type={type} />
}

function EditWorkTemplate({ id, type }) {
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
  const api = useRef(null)
  const fieldMenu = usePopover()
  const teamMenu = usePopover()
  const back = () => navigate('/settings/templates')

  if (!existing && !isNew) {
    return <div style={{ height: '100%' }}><EmptyState title="Template not found" text="It may have been deleted."><Button kind="primary" onClick={back}>Back to templates</Button></EmptyState></div>
  }
  const ownerId = existing?.owner ?? me().id
  const teamName = teams.find(t => t.id === team)?.name ?? 'Team'
  const save = () => {
    if (!name.trim()) { setErr('Enter a template name'); return }
    const rec = { name: name.trim(), subject, body, team, updated: stamped('Jan 15') }
    if (isNew) insert('templates', { id: uid('tpl'), type: tType, owner: ownerId, ...rec })
    else update(s => ({ templates: s.templates.map(t => t.id === id ? { ...t, ...rec } : t) }))
    toast(isNew ? 'Template created' : 'Template saved')
    back()
  }
  const isDraft = tType === 'draft'

  return (
    <Page title={isNew ? 'New template' : 'Edit template'}
      sub={<>
        <button ref={teamMenu.ref} type="button" className="pick" onClick={teamMenu.toggle} aria-haspopup="menu" aria-label={'Change team: ' + teamName}>{teamName}</button>
        <MetaGap />{TYPE_LABEL[tType]}<MetaGap />{nameOf(ownerId)}
        {teamMenu.open && <Menu anchor={teamMenu.anchor} onClose={teamMenu.close} width={200} items={teams.filter(t => !t.archived).map(t => ({ id: t.id, label: t.name, checked: t.id === team, onSelect: () => setTeam(t.id) }))} />}
      </>}>
      <div className="s-form">
        <div className="grp">
          <label className="s-fl" htmlFor="tpl-name">Name</label>
          <Input id="tpl-name" autoFocus={isNew} invalid={!!err} value={name} onChange={e => { setName(e.target.value); setErr('') }} spellCheck={false} />
          {err && <div className="s-err" style={{ padding: '6px 0 0' }}>{err}</div>}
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
