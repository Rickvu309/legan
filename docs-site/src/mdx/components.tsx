import { Children, isValidElement, useId, type ReactElement, type ReactNode } from 'react'
import { Callout as DsCallout, CodeBlock, InlineCode, Kbd as DsKbd, Icon } from '../../../app/src/design-system/index.ts'
import { slugify } from './remark-outline.mjs'
import { useBuild } from '../context.ts'

type Tone = 'neutral' | 'accent' | 'pending' | 'error'

export function Callout({ tone = 'neutral', title, children }: { tone?: Tone; title?: string; children?: ReactNode }) {
  return <DsCallout tone={tone} title={title} className="docs-callout">{children}</DsCallout>
}

export function Steps({ children }: { children?: ReactNode }) {
  return <ol className="docs-steps">{children}</ol>
}

export function Step({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <li className="docs-step">
      <p className="docs-step-title">{title}</p>
      <div className="docs-step-body">{children}</div>
    </li>
  )
}

export function Cards({ children }: { children?: ReactNode }) {
  return <div className="docs-cards">{children}</div>
}

export function Card({ title, href, icon, children }: { title: string; href: string; icon?: string; children?: ReactNode }) {
  return (
    <a className="docs-card" href={href}>
      {icon && <span className="docs-card-icon"><Icon name={icon} /></span>}
      <span className="docs-card-title">{title}</span>
      {children && <span className="docs-card-text">{children}</span>}
    </a>
  )
}

export function Kbd({ children }: { children?: ReactNode }) {
  return <DsKbd><>{children}</></DsKbd>
}

export function Tabs({ items, children }: { items: string[]; children?: ReactNode }) {
  const group = 'docs-tabs-' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const panels = Children.toArray(children).filter(isValidElement) as ReactElement<{ value: string; children?: ReactNode }>[]
  return (
    <div className="docs-tabs" data-docs-tabs>
      <div role="tablist" className="tabs default docs-tabs-list">
        {items.map((item, i) => (
          <button key={item} type="button" role="tab" className="tab" id={`${group}-tab-${slugify(item)}`} aria-controls={`${group}-panel-${slugify(item)}`} aria-selected={i === 0} tabIndex={i === 0 ? 0 : -1}>
            {item}
          </button>
        ))}
      </div>
      {panels.map((panel, i) => (
        <div key={panel.props.value} role="tabpanel" className="docs-tab-panel" id={`${group}-panel-${slugify(panel.props.value)}`} aria-labelledby={`${group}-tab-${slugify(panel.props.value)}`} hidden={i !== 0}>
          {panel.props.children}
        </div>
      ))}
    </div>
  )
}

export function Tab({ children }: { value: string; children?: ReactNode }) {
  return <>{children}</>
}

export function Accordion({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <details className="docs-accordion">
      <summary className="docs-accordion-title">{title}</summary>
      <div className="docs-accordion-body">{children}</div>
    </details>
  )
}

export function Screenshot({ story, alt }: { story: string; alt: string }) {
  const build = useBuild()
  const light = `/shots/${story}-light.webp`
  const dark = `/shots/${story}-dark.webp`
  if (!build.hasPublicFile(light) || !build.hasPublicFile(dark)) {
    build.warn(`screenshot ${story} has no ${light} and ${dark} yet`)
    return null
  }
  return (
    <figure className="docs-shot">
      <picture>
        <source srcSet={dark} media="(prefers-color-scheme: dark)" data-theme-source />
        <img src={light} alt={alt} loading="lazy" decoding="async" data-light={light} data-dark={dark} />
      </picture>
    </figure>
  )
}

function Heading({ as: Tag, id, children }: { as: 'h2' | 'h3'; id?: string; children?: ReactNode }) {
  return (
    <Tag id={id} className="docs-heading">
      <a className="docs-heading-link" href={`#${id}`} data-copy-link>{children}</a>
    </Tag>
  )
}

function Pre({ children }: { children?: ReactNode }) {
  const code = isValidElement(children) ? (children.props as { children?: ReactNode; className?: string }) : {}
  const text = typeof code.children === 'string' ? code.children : Children.toArray(code.children).join('')
  const language = (code.className ?? '').replace(/^language-/, '') || undefined
  return <CodeBlock code={text} language={language} className="docs-code" />
}

export const components = {
  Callout,
  Steps,
  Step,
  Cards,
  Card,
  Kbd,
  Tabs,
  Tab,
  Accordion,
  Screenshot,
  h2: (props: { id?: string; children?: ReactNode }) => <Heading as="h2" {...props} />,
  h3: (props: { id?: string; children?: ReactNode }) => <Heading as="h3" {...props} />,
  pre: Pre,
  code: ({ children }: { children?: ReactNode }) => <InlineCode>{children}</InlineCode>,
  table: ({ children }: { children?: ReactNode }) => <div className="docs-table"><table>{children}</table></div>,
}
