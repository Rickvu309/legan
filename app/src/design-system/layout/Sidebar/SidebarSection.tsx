import { Icon } from '../../icons/Icon.tsx'
import './Sidebar.css'

export interface SidebarSectionProps {
  children: string
  open: boolean
  onToggle: () => void
}

export function SidebarSection({ children, open, onToggle }: SidebarSectionProps) {
  return (
    <button type="button" className="side-section" aria-expanded={open} onClick={onToggle}>
      {children} <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
    </button>
  )
}
