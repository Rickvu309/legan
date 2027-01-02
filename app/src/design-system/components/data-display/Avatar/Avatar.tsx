import { colorForeground } from '../../../tokens/contrast.ts'
import { useDesignSystem } from '../../../provider/DesignSystemProvider.tsx'
import { LeganLogo } from '../../brand/LeganLogo/LeganLogo.tsx'
import './Avatar.css'

export interface AvatarPerson {
  id?: string
  name?: string
  initials?: string
  color?: string
}

export interface AvatarProps {
  person?: AvatarPerson
  id?: string
  size?: number
  title?: string
}

export function Avatar({ person, id, size = 18, title }: AvatarProps) {
  const { people } = useDesignSystem()
  const p = person || people.find(x => x.id === id)
  if (id === 'legan' || p?.id === 'legan') return <LeganLogo size={size} />
  if (!p) return <span className="avatar" style={{ width: size, height: size, background: 'var(--control-off)' }} />
  return (
    <span className="avatar" title={title ?? p.name} style={{ width: size, height: size, color: colorForeground(p.color), background: p.color || 'var(--external-avatar)', fontSize: Math.max(7, Math.round(size * 0.42)) }}>{p.initials}</span>
  )
}

export interface AvatarStackProps {
  ids?: string[]
  people?: AvatarPerson[]
  size?: number
}

export function AvatarStack({ ids, people: list, size = 18 }: AvatarStackProps) {
  const { people, agent } = useDesignSystem()
  const items: AvatarPerson[] = list || (ids || []).map(id => ({ id }))
  const names = items.map(item => item.name || (item.id === 'legan' ? agent : people.find(p => p.id === item.id))?.name).filter(Boolean).join(', ')
  return (
    <span {...(names && { role: 'img', 'aria-label': names })} style={{ display: 'inline-flex' }}>
      {items.map((item, i) => (
        <span key={item.id ?? i} style={{ marginLeft: i ? -4 : 0, borderRadius: '50%', boxShadow: '0 0 0 1.5px var(--panel)', display: 'inline-flex' }}>
          <Avatar person={item.name || item.initials ? item : undefined} id={item.id} size={size} />
        </span>
      ))}
    </span>
  )
}

export interface WorkspaceAvatarProps {
  size?: number
  label?: string
  color?: string
}

export function WorkspaceAvatar({ size = 24, label = 'KC', color }: WorkspaceAvatarProps) {
  return <span className="avatar ws" style={{ width: size, height: size, fontSize: Math.round(size * 0.45), borderRadius: `var(--avatar-radius, ${Math.round(size / 3)}px)`, ...(color && { background: color, color: colorForeground(color) }) }}>{label}</span>
}

export function usePerson(id?: string) {
  const { people, agent } = useDesignSystem()
  return id === 'legan' ? agent : people.find(p => p.id === id)
}
