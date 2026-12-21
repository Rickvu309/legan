import { useId, useState, type ReactNode } from 'react'
import { Collapse, Icon } from '../../../design-system/index.ts'

type HomeSectionProps = {
  title: ReactNode
  actions?: ReactNode
  children?: ReactNode
  open?: boolean | undefined
  onChange?: ((open: boolean) => void) | undefined
}

export function HomeSection({ title, actions, children, open: expanded, onChange }: HomeSectionProps) {
  const [local, setLocal] = useState(true)
  const open = expanded ?? local
  const id = useId()
  return (
    <section className="home-section" aria-labelledby={id}>
      <header>
        <h2 id={id}>
          <button type="button" aria-expanded={open} onClick={() => (onChange || setLocal)(!open)}>
            {title}<span className={'home-caret' + (open ? '' : ' shut')} aria-hidden="true"><Icon name="caretDown" /></span>
          </button>
        </h2>
        {actions}
      </header>
      <Collapse open={open}>{children}</Collapse>
    </section>
  )
}
