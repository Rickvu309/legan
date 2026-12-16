import { useId, useState } from 'react'
import { Collapse, Icon } from '../../../design-system'

export function HomeSection({ title, actions, children, open: expanded, onChange }) {
  const [local, setLocal] = useState(true)
  const open = expanded ?? local
  const id = useId()
  return (
    <section className="home-section" aria-labelledby={id}>
      <header>
        <h2 id={id}>
          <button type="button" aria-expanded={open} onClick={() => (onChange || setLocal)(!open)}>
            {title}<Icon name="caretDown" size={7} className={open ? 'chev' : 'chev shut'} />
          </button>
        </h2>
        {actions}
      </header>
      <Collapse open={open}>{children}</Collapse>
    </section>
  )
}
