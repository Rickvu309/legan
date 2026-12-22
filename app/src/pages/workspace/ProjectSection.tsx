import { useId, type ComponentProps, type HTMLAttributes, type ReactNode } from 'react'
import { Icon, Menu, usePopover } from '../../design-system/index.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type ProjectSectionProps = Omit<HTMLAttributes<HTMLElement>, 'title'> & {
  title: string
  open: boolean
  onToggle: () => void
  count?: string | null | undefined
  addLabel: string
  onAdd?: () => void
  addItems?: MenuItem[]
  more?: ReactNode
  after?: ReactNode
  children: ReactNode
}

type ShowAllProps = { total: number; limit: number; all: boolean; onToggle: () => void }

export function ShowAll({ total, limit, all, onToggle }: ShowAllProps) {
  if (total <= limit) return null
  // oxlint-disable-next-line outtrue/no-rebuilt-primitives
  return <button type="button" className="ws-psec-toggle" aria-expanded={all} onClick={onToggle}>{all ? 'Show fewer' : `Show all ${total}`}</button>
}

export function ProjectSection({ title, open, onToggle, count, addLabel, onAdd, addItems, more, after, children, className = '', ...props }: ProjectSectionProps) {
  const id = useId()
  const add = usePopover<HTMLButtonElement>()
  return (
    <section className={'ws-psec ' + className} aria-labelledby={id} {...props}>
      <div className="ws-psec-head">
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        <button type="button" id={id} className="ws-psec-title" aria-expanded={open} onClick={onToggle}>{title}<Icon name="caretDown" className={open ? '' : 'wx-shut'} /></button>
        {count && <span className="ws-psec-count">{count}</span>}
        {addItems
          // oxlint-disable-next-line outtrue/no-rebuilt-primitives
          ? <button type="button" ref={add.ref} className="ws-psec-add" aria-label={addLabel} aria-haspopup="menu" aria-expanded={add.open} onClick={add.toggle}><Icon name="plus" /></button>
          // oxlint-disable-next-line outtrue/no-rebuilt-primitives
          : <button type="button" className="ws-psec-add" aria-label={addLabel} onClick={onAdd}><Icon name="plus" /></button>}
        {addItems && add.open && <Menu anchor={add.anchor} onClose={add.close} width={264} label={addLabel} items={addItems} />}
        {more && <span className="ws-psec-more">{more}</span>}
      </div>
      {open && children}
      {after}
    </section>
  )
}
