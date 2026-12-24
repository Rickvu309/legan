import { useId, useState, type ReactNode, type Ref } from 'react'
import { Collapse, Icon } from '../../../design-system/index.ts'

type HomeSectionProps = {
  title: ReactNode
  actions?: ReactNode
  children?: ReactNode
  open?: boolean | undefined
  onChange?: ((open: boolean) => void) | undefined
  headingRef?: Ref<HTMLButtonElement>
}

export function HomeSection({ title, actions, children, open: expanded, onChange, headingRef }: HomeSectionProps) {
  const [local, setLocal] = useState(true)
  const open = expanded ?? local
  const id = useId()
  return (
    <section className="home-section" aria-labelledby={id}>
      <header>
        <h2 id={id}>
          <button ref={headingRef} type="button" aria-expanded={open} onClick={() => (onChange || setLocal)(!open)}>
            {title}<span className={'home-caret' + (open ? '' : ' shut')} aria-hidden="true"><Icon name="caretDown" /></span>
          </button>
        </h2>
        {actions}
      </header>
      <Collapse open={open}>{children}</Collapse>
    </section>
  )
}
