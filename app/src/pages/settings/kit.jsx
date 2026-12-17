import { Fragment, useEffect, useRef, useState } from 'react'
import { DataTable, SettingsPage, SettingsRow, IconButton, Icon, Button, Menu, Dialog, PrefixInput, usePopover, openDialog, toast } from '../../design-system'
import { update, getState } from '../../lib/store.js'
import { hrefTo } from '../../lib/router.js'

export const NOW_LABEL = 'Jan 15, 2027'

export function setIn(group, changes) {
  update(s => ({ settings: { ...s.settings, [group]: { ...s.settings[group], ...changes } } }))
}

export { logAudit } from '../../lib/audit.js'

export const initialsOf = n => {
  const w = n.split(/\s+/).filter(Boolean)
  if (!w.length) return 'ME'
  return (w.length === 1 ? w[0].slice(0, 2) : w[0][0] + w[w.length - 1][0]).toUpperCase()
}
export const me = () => getState().people.find(p => p.id === getState().session.me) || getState().people[0]
export const nameOf = id => id === 'legan' ? 'Legan' : id === 'gmail' ? 'Gmail' : getState().people.find(p => p.id === id)?.name ?? id

export function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`

export function Page({ title, sub, icon, crumbs, wide, actions, children }) {
  return (
    <SettingsPage className={'s-page' + (wide ? ' wide' : '')} wide={wide} title={title || undefined} description={sub ?? undefined}
      icon={icon} actions={actions} above={crumbs && (
        <a className="s-backlink" href={hrefTo(crumbs.to)}><Icon name="sBack" />{crumbs.label}</a>
      )}>
      {children}
    </SettingsPage>
  )
}

export const MetaGap = () => <span className="s-meta-gap" aria-hidden="true"> </span>

export const Go = () => <Icon name="sChev" />
export const Val = ({ children, strong }) => <span className={'s-val' + (strong ? ' strong' : '')}>{children}</span>

export function MenuRow({ label, help, value, items, icon, width = 200, compact, chevron = true, search, placeholder }) {
  const p = usePopover()
  return (
    <>
      <SettingsRow ref={p.ref} icon={icon} label={label} description={help} compact={compact}
        aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        <Val>{value}</Val>{chevron && <Go />}
      </SettingsRow>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} align="end" width={width} items={items} search={search} placeholder={placeholder} />}
    </>
  )
}

export function TextField({ value, onCommit, validate, normalize, prefix, label, placeholder, width }) {
  const [v, setV] = useState(value)
  const [err, setErr] = useState('')
  const [suggestion, setSuggestion] = useState(null)
  const refused = useRef(null)
  const latest = useRef(0)
  const clear = () => { setErr(''); setSuggestion(null); refused.current = null }
  useEffect(() => { setV(value); setErr(''); setSuggestion(null); refused.current = null }, [value])
  const cancel = useRef(false)
  const save = async next => {
    const msg = validate?.(next)
    if (msg) { setErr(msg); return }
    clear()
    const turn = ++latest.current
    const refusal = await onCommit(next)
    if (!refusal || turn !== latest.current) return
    refused.current = next
    setErr(refusal.message)
    setSuggestion(refusal.suggestion ?? null)
  }
  const commit = () => {
    if (cancel.current) {
      cancel.current = false
      setV(value)
      clear()
      return
    }
    const next = normalize ? normalize(v) : v
    if (next === value) { setV(value); clear(); return }
    if (next !== refused.current) save(next)
  }
  const takeSuggestion = () => { setV(suggestion); save(suggestion) }
  const error = err && suggestion
    ? <>{err} <Button kind="ghost" size="sm" onMouseDown={e => e.preventDefault()} onClick={takeSuggestion}>Use {suggestion}</Button></>
    : err
  return (
    <div className="s-fieldbox" style={width ? { width } : undefined}>
      <PrefixInput value={v} prefix={prefix} aria-label={label} placeholder={placeholder} error={error || undefined} spellCheck={false}
        onChange={x => { setV(x); if (err) clear() }} onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel.current = true; e.currentTarget.blur() }
        }} />
    </div>
  )
}

export function SettingsTable({ className = '', ...props }) {
  return <DataTable minWidth={1068} showActions stackOnNarrow className={'s-table ' + className} {...props} />
}

export function RowMenu({ items, label = 'More actions' }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon="more" size="sm" className="more" label={label} aria-haspopup="menu" aria-expanded={p.open} onClick={e => { e.stopPropagation(); p.toggle() }} />
      {p.open && <span style={{ display: 'contents' }} onClick={e => e.stopPropagation()}><Menu anchor={p.anchor} onClose={p.close} align="end" items={items} width={200} /></span>}
    </>
  )
}

export function Bar({ value, full }) {
  return <div className={'s-bar' + (full ? ' full' : '')}><i style={{ width: Math.max(0, Math.min(100, value)) + '%' }} /></div>
}

export function confirmDialog({ title, body, confirm = 'Confirm', danger, onConfirm, width = 520 }) {
  openDialog(close => (
    <Dialog onClose={close} width={width} title={title} className="s-dlg"
      footer={<>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind={danger ? 'danger' : 'primary'} onClick={() => { close(); onConfirm?.() }}>{confirm}</Button>
      </>}>
      <div className="dialog-body" style={{ paddingTop: 15 }}>{body}</div>
    </Dialog>
  ))
}

export { toast, Fragment }
