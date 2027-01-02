import { createContext, Fragment, use, useEffect, useRef, useState, type ComponentProps, type ComponentType, type ReactNode, type Ref } from 'react'
import type { Settings } from '../../../../shared/index.ts'
import { ActionMenu, DataTable, SettingsCard, SettingsPage, SettingsRow, Icon, Button, Menu, PrefixInput, confirmDialog as confirmWithDesignSystem, usePopover, toast } from '../../design-system/index.ts'
import { officeOpen } from '../../lib/available.ts'
import { update, getState, useStore } from '../../lib/store.ts'
import { downloadText } from '../../lib/csv/csv.ts'
import { hrefTo } from '../../lib/router.ts'
import { docsUrl, type DocsPage } from '../../lib/docs/docs.ts'


type Refusal = { message: string; suggestion?: string | null | undefined }
type CommitResult = Refusal | null | undefined | void

export function setIn<K extends keyof Settings>(group: K, changes: Partial<NonNullable<Settings[K]>>) {
  update(s => ({ settings: { ...s.settings, [group]: { ...s.settings[group], ...changes } } }))
}

export { logAudit } from '../../lib/audit.ts'

export const initialsOf = (n: string) => {
  const w = n.split(/\s+/).filter(Boolean)
  if (!w.length) return 'ME'
  return (w.length === 1 ? [...w[0]!].slice(0, 2).join('') : [...w[0]!][0]! + [...w[w.length - 1]!][0]!).toUpperCase()
}
export const me = () => getState().people.find(p => p.id === getState().session.me) || getState().people[0]!
export const nameOf = (id: string, people = getState().people) => id === 'legan' ? 'Legan' : id === 'gmail' ? 'Gmail' : people.find(p => p.id === id)?.name ?? id

export function download(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([downloadText(text, type)], { type }))
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export { csvCell } from '../../lib/csv/csv.ts'

export const LICENCES = '/assets/app/licences.txt'

type Crumbs = { to: string; label: ReactNode; icon?: string; current?: string }

type PageProps = { title?: ReactNode; sub?: ReactNode; about?: ReactNode; docs?: DocsPage; icon?: ReactNode; crumbs?: Crumbs | undefined; actions?: ReactNode; children?: ReactNode }

function LearnMore({ page }: { page: DocsPage }) {
  return <a className="s-learn" href={docsUrl(page)} target="_blank" rel="noreferrer">Learn more</a>
}

export const Card = (props: ComponentProps<typeof SettingsCard>) => <SettingsCard flush={!useStore(officeOpen)} {...props} />

export const CrumbsAbove = createContext(false)

export function Page({ title, sub, about, docs, icon, crumbs, actions, children }: PageProps) {
  const office = useStore(officeOpen)
  const isAbove = use(CrumbsAbove)
  const says = office ? sub : about ?? sub
  const description = docs ? <>{says}{says ? ' ' : null}<LearnMore page={docs} /></> : says
  return (
    <SettingsPage className="s-page" title={title || undefined} description={description ?? undefined}
      icon={icon} actions={actions} above={!isAbove && crumbs && (
        <a className="s-backlink" href={hrefTo(crumbs.to)}><Icon name="sBack" />{crumbs.label}</a>
      )}>
      {children}
    </SettingsPage>
  )
}

type PrefixInputProps = ComponentProps<typeof PrefixInput>

export function FilterSearch({ value, onChange, placeholder }: { value: string; onChange: PrefixInputProps['onChange']; placeholder: string }) {
  return (
    <div className="s-searchfield">
      <PrefixInput icon="search16" value={value} onChange={onChange} placeholder={placeholder} aria-label={placeholder} clearable spellCheck={false} />
    </div>
  )
}

export const MetaGap = () => <span className="s-meta-gap" aria-hidden="true"> </span>

export const Go = () => <Icon name="sChev" />
export const Val = ({ children, strong }: { children?: ReactNode; strong?: boolean }) => <span className={'s-val' + (strong ? ' strong' : '')}>{children}</span>

export const FieldError = ({ id, children }: { id: string; children: string }) => <div id={id} role="alert" className="s-err" style={{ padding: '6px 0 0' }}>{children}</div>

type MenuProps = ComponentProps<typeof Menu>

type MenuRowProps = {
  label: ReactNode
  help?: ReactNode
  value?: ReactNode
  items: MenuProps['items']
  icon?: ComponentProps<typeof SettingsRow>['icon']
  width?: MenuProps['width']
  size?: ComponentProps<typeof SettingsRow>['size']
  chevron?: boolean
  search?: boolean
  placeholder?: string
}

const AnchoredRow: ComponentType<ComponentProps<typeof SettingsRow> & { ref: Ref<HTMLElement> }> = SettingsRow

export function MenuRow({ label, help, value, items, icon, width = 200, size, chevron = true, search, placeholder }: MenuRowProps) {
  const p = usePopover()
  return (
    <>
      <AnchoredRow ref={p.ref} icon={icon} label={label} description={help} size={size}
        aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        <Val>{value}</Val>{chevron && <Go />}
      </AnchoredRow>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} align="end" width={width} items={items} search={search} placeholder={placeholder} />}
    </>
  )
}

type TextFieldProps = {
  value: string
  onCommit: (value: string) => CommitResult | Promise<CommitResult>
  validate?: (value: string) => string
  normalize?: (value: string) => string
  prefix?: ReactNode
  label?: string
  placeholder?: string
  width?: number
}

export function TextField({ value, onCommit, validate, normalize, prefix, label, placeholder, width }: TextFieldProps) {
  const [v, setV] = useState(value)
  const [err, setErr] = useState('')
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const refused = useRef<string | null>(null)
  const latest = useRef(0)
  const clear = () => { setErr(''); setSuggestion(null); refused.current = null }
  useEffect(() => { setV(value); setErr(''); setSuggestion(null); refused.current = null }, [value])
  const cancel = useRef(false)
  const save = async (next: string) => {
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
  const takeSuggestion = (next: string) => { setV(next); save(next) }
  const error = err && suggestion
    ? <>{err} <Button kind="ghost" size="sm" onMouseDown={e => e.preventDefault()} onClick={() => takeSuggestion(suggestion)}>Use {suggestion}</Button></>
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

export function SettingsTable<T extends object>({ className = '', ...props }: ComponentProps<typeof DataTable<T>>) {
  return <DataTable minWidth={700} showActions stackOnNarrow className={'s-table ' + className} {...props} />
}

export const RowMenu = (props: ComponentProps<typeof ActionMenu>) => <ActionMenu className="more" {...props} />

export function Bar({ value, full }: { value: number; full?: boolean }) {
  return <div className={'s-bar' + (full ? ' full' : '')}><i style={{ transform: `translateX(${Math.max(0, Math.min(100, value)) - 100}%)` }} /></div>
}

export const confirmDialog = (options: Parameters<typeof confirmWithDesignSystem>[0]) => confirmWithDesignSystem({ width: 520, className: 's-dlg', ...options })

export { toast, Fragment }
