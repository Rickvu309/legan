import { colorForeground } from '../../../tokens/contrast.js'
import { useDesignSystem } from '../../../provider/DesignSystemProvider.jsx'
import { LeganLogo } from '../../brand/LeganLogo/LeganLogo.jsx'
import './Avatar.css'

export function Avatar({ person, id, size = 18, title }) {
  const { people } = useDesignSystem()
  const p = person || people.find(x => x.id === id)
  if (id === 'legan' || p?.id === 'legan') return <LeganLogo size={size} />
  if (!p) return <span className="avatar" style={{ width: size, height: size, background: 'var(--control-off)' }} />
  return (
    <span className="avatar" title={title ?? p.name} style={{ width: size, height: size, color: colorForeground(p.color), background: p.color || 'var(--external-avatar)', fontSize: Math.max(7, Math.round(size * 0.42)) }}>{p.initials}</span>
  )
}

export function AvatarStack({ ids, people: list, size = 18 }) {
  const items = list || (ids || []).map(id => ({ id }))
  return (
    <span style={{ display: 'inline-flex' }}>
      {items.map((item, i) => (
        <span key={item.id ?? i} style={{ marginLeft: i ? -4 : 0, borderRadius: '50%', boxShadow: '0 0 0 1.5px var(--panel)', display: 'inline-flex' }}>
          <Avatar person={item.name || item.initials ? item : undefined} id={item.id} size={size} />
        </span>
      ))}
    </span>
  )
}

export function WorkspaceAvatar({ size = 24, label = 'MC' }) {
  return <span className="avatar ws" style={{ width: size, height: size, fontSize: Math.round(size * 0.45), borderRadius: Math.round(size / 3) }}>{label}</span>
}

// Read the person or agent behind an id from the nearest DesignSystemProvider.
export function usePerson(id) {
  const { people, agent } = useDesignSystem()
  return id === 'legan' ? agent : people.find(p => p.id === id)
}
