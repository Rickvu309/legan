import { Fragment, useEffect, useRef, useState } from 'react'
import { Icon, Button, Menu, Dialog, PrefixInput, usePopover, openDialog, toast } from '../../design-system'
import { update, uid, getState } from '../../lib/store.js'

export const NOW_LABEL = 'Jan 15, 2027'

export function setIn(group, changes) {
  update(s => ({ settings: { ...s.settings, [group]: { ...s.settings[group], ...changes } } }))
}

export function logAudit(actor, event, issue = null) {
  const time = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  update(s => ({ auditLog: [{ id: uid('au'), date: 'Jan 15', time, actor, event, issue }, ...(s.auditLog || [])] }))
}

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

/* ---------- Layout ---------- */

export function Page({ title, sub, crumbs, wide, actions, children }) {
  return (
    <div className={'s-page' + (wide ? ' wide' : '')}>
      {crumbs && (
        <nav className="s-crumbs" aria-label="Breadcrumb">
          <a href={'#' + crumbs.to}><span className="cico"><Icon name={crumbs.icon} /></span>{crumbs.label}</a>
          <Icon name="chevronRight" />
          <span className="cur">{crumbs.current}</span>
        </nav>
      )}
      {title && <h1 className="s-title">{title}</h1>}
      {sub != null && <div className="s-sub">{sub}</div>}
      {actions && <div className="s-head-actions">{actions}</div>}
      {children}
    </div>
  )
}

export const Dot = () => <span className="dot">·</span>

export function Section({ title, children, style, gap }) {
  return (
    <section className="s-section" style={style}>
      {title && <h2 className="s-h2" style={gap != null ? { marginBottom: gap } : undefined}>{title}</h2>}
      {children}
    </section>
  )
}

export const Card = ({ children, className = '', style }) => <div className={'s-card ' + className} style={style}>{children}</div>

export function Row({ label, help, children, compact, to, onClick, className = '' }) {
  const body = (
    <>
      <div className="s-text">
        <div className="s-label">{label}</div>
        {help && <div className="s-help">{help}</div>}
      </div>
      {children != null && <div className="s-end">{children}</div>}
    </>
  )
  const cls = 's-row' + (compact ? ' compact' : '') + (className ? ' ' + className : '')
  if (to) return <a className={cls} href={'#' + to}>{body}</a>
  if (onClick) return <button type="button" className={cls} onClick={onClick}>{body}</button>
  return <div className={cls}>{body}</div>
}

export const Go = () => <Icon name="sChev" />
export const Val = ({ children, strong }) => <span className={'s-val' + (strong ? ' strong' : '')}>{children}</span>

export function SToggle({ checked, onChange, label }) {
  return <button type="button" role="switch" aria-checked={!!checked} aria-label={label} className="s-toggle" onClick={() => onChange(!checked)}><i /></button>
}

export function Select({ value, options, onChange, width, label, className = '' }) {
  const p = usePopover()
  const opts = options.map(o => typeof o === 'string' ? { value: o, label: o } : o)
  const cur = opts.find(o => o.value === value)
  return (
    <>
      <button ref={p.ref} type="button" className={'s-select ' + className} aria-haspopup="menu" aria-expanded={p.open} aria-label={label} onClick={p.toggle} style={width ? { width } : undefined}>
        <span>{cur?.label ?? value}</span><Icon name="selectCaret" />
      </button>
      {p.open && (
        <Menu anchor={p.anchor} onClose={p.close} width={Math.max(width || 98, 160)}
          items={opts.map(o => ({ id: String(o.value), label: o.label, checked: o.value === value, onSelect: () => onChange(o.value) }))} />
      )}
    </>
  )
}

// A row whose value ("Linked only") opens a menu when the row is clicked.
export function MenuRow({ label, help, value, items, width = 200, compact, chevron = true, search, placeholder }) {
  const p = usePopover()
  return (
    <>
      <button ref={p.ref} type="button" className={'s-row' + (compact ? ' compact' : '')} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        <div className="s-text">
          <div className="s-label">{label}</div>
          {help && <div className="s-help">{help}</div>}
        </div>
        <div className="s-end"><Val>{value}</Val>{chevron && <Go />}</div>
      </button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} align="end" width={width} items={items} search={search} placeholder={placeholder} />}
    </>
  )
}

export function Field({ value, onCommit, placeholder, className = '', validate, prefix, label, maxLength, normalize }) {
  const [v, setV] = useState(value)
  const [err, setErr] = useState('')
  const ref = useRef(null)
  useEffect(() => { setV(value); setErr('') }, [value])
  const commit = () => {
    const next = normalize ? normalize(v) : v
    if (next === value) { setErr(''); return }
    const msg = validate?.(next)
    if (msg) { setErr(msg); return }
    setErr('')
    onCommit(next)
  }
  const onKey = e => {
    if (e.key === 'Enter') { e.preventDefault(); ref.current?.blur() }
    else if (e.key === 'Escape') { e.stopPropagation(); setV(value); setErr(''); ref.current?.blur() }
  }
  const input = (
    <input ref={ref} className={prefix ? '' : 's-input ' + className + (err ? ' error' : '')} value={v} placeholder={placeholder} aria-label={label} maxLength={maxLength}
      onChange={e => setV(e.target.value)} onBlur={commit} onKeyDown={onKey} spellCheck={false} />
  )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
      {prefix ? <label className={'s-prefixed' + (err ? ' error' : '')}>{prefix}{input}</label> : input}
      {err && <div className="s-err" style={{ padding: '6px 0 0' }}>{err}</div>}
    </div>
  )
}

// A 256px settings text field on the design system PrefixInput. Saves on blur or Enter, Esc restores.
export function TextField({ value, onCommit, validate, normalize, prefix, label, placeholder }) {
  const [v, setV] = useState(value)
  const [err, setErr] = useState('')
  useEffect(() => { setV(value); setErr('') }, [value])
  const commit = () => {
    const next = normalize ? normalize(v) : v
    if (next === value) { setV(value); setErr(''); return }
    const msg = validate?.(next)
    if (msg) { setErr(msg); return }
    setErr('')
    onCommit(next)
  }
  return (
    <div className="s-fieldbox">
      <PrefixInput value={v} prefix={prefix} aria-label={label} placeholder={placeholder} error={err || undefined} spellCheck={false}
        onChange={x => { setV(x); if (err) setErr('') }} onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
          else if (e.key === 'Escape') { e.stopPropagation(); setV(value); setErr(''); e.currentTarget.blur() }
        }} />
    </div>
  )
}

export function RowMenu({ items, label = 'More actions' }) {
  const p = usePopover()
  return (
    <>
      <button ref={p.ref} type="button" className="icon-btn more" aria-label={label} aria-haspopup="menu" aria-expanded={p.open} onClick={e => { e.stopPropagation(); p.toggle() }}><Icon name="more" /></button>
      {p.open && <span style={{ display: 'contents' }} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}><Menu anchor={p.anchor} onClose={p.close} align="end" items={items} width={200} /></span>}
    </>
  )
}

// Focus after the Dialog has moved focus to its first control.
export function AutoInput(props) {
  const r = useRef(null)
  useEffect(() => { const t = setTimeout(() => r.current?.focus(), 0); return () => clearTimeout(t) }, [])
  return <input ref={r} {...props} />
}

export function Bar({ value, full }) {
  return <div className={'s-bar' + (full ? ' full' : '')}><i style={{ width: Math.max(0, Math.min(100, value)) + '%' }} /></div>
}

/* ---------- Dialog helpers ---------- */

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
