import { useDisplayPeople } from '../../lib/presentation.ts'
import { useEffect, useRef } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import type { Person } from '../../../../shared/index.ts'
import { Input, Icon, Avatar, Button } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'

export function Who({ id, size = 18, gap = 8, inset = 0 }: { id: string | null | undefined; size?: number; gap?: number; inset?: number }) {
  const people = useDisplayPeople()
  const p = people.find(x => x.id === id)
  if (!p) return null
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap, marginLeft: inset }}><Avatar person={p} size={size} /><span>{p.name}</span></span>
}

export function Stack({ ids, size = 18 }: { ids: readonly NonNullable<ComponentProps<typeof Avatar>['id']>[]; size?: number }) {
  return <span className="ostack">{ids.map(id => <span key={id}><Avatar id={id} size={size} /></span>)}</span>
}

export const firstName = (p: Pick<Person, 'name'> & Partial<Pick<Person, 'first'>> | null | undefined) => p?.first || p?.name?.split(' ')[0] || ''

export function useMe() {
  const id = useStore(s => s.session.me)
  const people = useDisplayPeople()
  return people.find(p => p.id === id) || people[0]!
}

export function nowLabel() {
  const d = new Date()
  let h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0')
  const ap = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  return `${h}:${m} ${ap}`
}

export function SearchTools({ value, onChange, placeholder, children }: { value: string; onChange: (value: string) => void; placeholder?: string; children?: ReactNode }) {
  return (
    <>
      <label className="otbl-tools-search">
        <Icon name="search" size={12} />
        <Input bare value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      </label>
      {children}
    </>
  )
}

export const PrimaryNew = ({ children, ...rest }: ComponentProps<typeof Button>) => <Button kind="primary" size="md" {...rest}>{children}</Button>

export function useAutoFocus<T extends HTMLElement = HTMLButtonElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus(), 30)
    return () => clearTimeout(t)
  }, [])
  return ref
}

export function downloadCsv(name: string, header: readonly unknown[], rows: readonly (readonly unknown[])[]) {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const text = [header, ...rows].map(r => r.map(cell).join(',')).join('\n')
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {}
}
