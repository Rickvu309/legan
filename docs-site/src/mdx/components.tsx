import { Children, isValidElement, useId, type ReactElement, type ReactNode } from 'react'
import { Badge, Button, Callout as DsCallout, Card as DsCard, Cards as DsCards, Collapse, InlineCode, Icon, Step as DsStep, Steps as DsSteps } from '../../../app/src/design-system/index.ts'
import { slugify } from './remark-outline.mjs'
import { imageSize } from './image-size.mjs'
import { useBuild } from '../context.ts'
import { addressRows, productFact, productRows } from './product-rows.mjs'
import { SITE, STEPS } from '../products.mjs'

export type Tone = 'neutral' | 'accent' | 'pending' | 'error'
const TONES = new Set<Tone>(['neutral', 'accent', 'pending', 'error'])

const DOCS_HOSTS = new Set(['docs.legan.app'])
export const isExternal = (href = '') => /^https?:\/\//i.test(href) && !DOCS_HOSTS.has(new URL(href).host)

const blockId = (prefix: string, id: string) => prefix + id.replace(/[^a-zA-Z0-9]/g, '')

export function Callout({ tone = 'neutral', title, children }: { tone?: Tone; title?: string; children?: ReactNode }) {
  const build = useBuild()
  if (!TONES.has(tone)) build.warn(`Callout tone "${tone}" is not one of neutral, accent, pending, error`)
  return <DsCallout tone={TONES.has(tone) ? tone : 'neutral'} title={title} className="mdx-callout">{children}</DsCallout>
}

export function Steps({ children }: { children?: ReactNode }) {
  return <DsSteps className="mdx-steps">{children}</DsSteps>
}

const LEVELS = [2, 3, 4] as const

export function Step({ title, level, children }: { title: string; level?: number | string; children?: ReactNode }) {
  const depth = LEVELS.find(value => value === Number(level)) ?? 3
  return <DsStep title={title} level={depth} className="mdx-step">{children}</DsStep>
}

export function Cards({ children }: { children?: ReactNode }) {
  return <DsCards className="mdx-cards">{children}</DsCards>
}

export function Card({ title, href, icon, children }: { title: string; href: string; icon?: string; children?: ReactNode }) {
  const external = isExternal(href)
  const heading = (
    <>
      {title}
      <span className="mdx-card-arrow" aria-hidden="true"><Icon name="arrowRight" /></span>
      {external && <span className="docs-visually-hidden"> (opens in a new tab)</span>}
    </>
  )
  return (
    <DsCard className="mdx-card" title={heading} href={href} icon={icon} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
      {children}
    </DsCard>
  )
}

export function Products() {
  return (
    <ul className="mdx-products">
      {productRows().map(({ key, name, stage, line, note, link, parts }) => (
        <li key={key} className="mdx-product">
          <span className="mdx-product-head">
            {link ? <Link href={link}>{name}</Link> : <strong>{name}</strong>}
            <Badge>{stage}</Badge>
          </span>
          <span className="mdx-product-line">
            {line}
            {note && <span className="mdx-product-note">{note}</span>}
            {parts.map(part => <span key={part.key} className="mdx-product-part">{part.name} <Badge size="sm">{part.stage}</Badge></span>)}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function Product({ of, part, show }: { of: string; part?: string; show: 'name' | 'line' | 'stage' | 'note' }) {
  const fact = productFact({ of, part, show })
  return show === 'stage' ? <Badge size="sm">{fact}</Badge> : <>{fact}</>
}

export function ProductAddresses({ site }: { site: string }) {
  return (
    <Table>
      <thead>
        <tr><th>Address</th><th>What you find there</th></tr>
      </thead>
      <tbody>
        <tr><td><InlineCode className="mdx-inline-code">{new URL(SITE).host}</InlineCode></td><td>{site}</td></tr>
        {addressRows().map(({ key, host, name, line }) => (
          <tr key={key}><td><InlineCode className="mdx-inline-code">{host}</InlineCode></td><td><strong>{name}</strong>: {line}</td></tr>
        ))}
      </tbody>
    </Table>
  )
}

export function ProductSteps() {
  return (
    <ol>
      {STEPS.map(({ who, text }) => <li key={text}><strong>{who}</strong> {text}</li>)}
    </ol>
  )
}

export function Kbd({ children }: { children?: ReactNode }) {
  return <kbd className="kbd mdx-kbd">{children}</kbd>
}

type TabElement = ReactElement<{ value: string; children?: ReactNode }>

export function Tabs({ items, children }: { items: string[]; children?: ReactNode }) {
  const build = useBuild()
  const group = blockId('mdx-tabs-', useId())
  const panels = Children.toArray(children).filter(isValidElement) as TabElement[]
  const byValue = new Map(panels.map(panel => [panel.props.value, panel]))
  for (const panel of panels) if (!items.includes(panel.props.value)) build.warn(`Tab "${panel.props.value}" is not in Tabs items ${JSON.stringify(items)}`)
  for (const item of items) if (!byValue.has(item)) build.warn(`Tabs item "${item}" has no <Tab value="${item}">`)
  return (
    <div className="mdx-tabs" data-mdx-tabs>
      <div role="tablist" className="mdx-tabs-list">
        {items.map((item, i) => (
          <button key={item} type="button" role="tab" className="mdx-tab" data-value={item} id={`${group}-tab-${slugify(item)}`} aria-controls={`${group}-panel-${slugify(item)}`} aria-selected={i === 0} tabIndex={i === 0 ? 0 : -1}>
            {item}
          </button>
        ))}
      </div>
      {items.map((item, i) => (
        <div key={item} role="tabpanel" className="mdx-tab-panel" data-value={item} id={`${group}-panel-${slugify(item)}`} aria-labelledby={`${group}-tab-${slugify(item)}`} tabIndex={0} hidden={i !== 0}>
          {byValue.get(item)?.props.children}
        </div>
      ))}
    </div>
  )
}

export function Tab({ children }: { value: string; children?: ReactNode }) {
  return <>{children}</>
}

export function Accordion({ title, children }: { title: string; children?: ReactNode }) {
  const id = blockId('mdx-accordion-', useId())
  return (
    <div className="mdx-accordion" data-mdx-accordion>
      <button type="button" className="mdx-accordion-trigger" id={`${id}-trigger`} aria-expanded="false" aria-controls={`${id}-panel`}>
        <span className="mdx-accordion-title">{title}</span>
        <span className="mdx-accordion-chev chev shut" aria-hidden="true"><Icon name="chevronDown" /></span>
      </button>
      <div className="mdx-accordion-panel" id={`${id}-panel`} role="region" aria-labelledby={`${id}-trigger`}>
        <Collapse open={false}>
          <div className="mdx-accordion-body">{children}</div>
        </Collapse>
      </div>
    </div>
  )
}

export function Screenshot({ story, alt }: { story: string; alt: string }) {
  const build = useBuild()
  const light = `/shots/${story}-light.webp`
  const dark = `/shots/${story}-dark.webp`
  const lightBytes = build.readPublicFile(light)
  if (!lightBytes || !build.readPublicFile(dark)) {
    build.warn(`screenshot ${story} has no ${light} and ${dark} yet`)
    return null
  }
  if (!alt) build.warn(`screenshot ${story} has no alt text`)
  const size = imageSize(lightBytes)
  if (!size) build.warn(`screenshot ${light} is not a WebP or PNG image`)
  return (
    <figure className="mdx-shot">
      <button type="button" className="mdx-shot-zoom" data-mdx-zoom aria-label={`Enlarge screenshot: ${alt}`}>
        <picture>
          <source srcSet={dark} media="(prefers-color-scheme: dark)" data-theme-source />
          <img src={light} alt={alt} width={size?.width} height={size?.height} loading="lazy" decoding="async" />
        </picture>
      </button>
    </figure>
  )
}

function ExternalIcon() {
  return (
    <svg className="mdx-external" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
      <path d="M4.5 2.5h5v5M9.25 2.75 3 9" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Link({ href = '', children, ...rest }: { href?: string; children?: ReactNode }) {
  if (!isExternal(href)) return <a href={href} {...rest}>{children}</a>
  return (
    <a href={href} target="_blank" rel="noreferrer" className="mdx-link-external" {...rest}>
      {children}
      <ExternalIcon />
      <span className="docs-visually-hidden"> (opens in a new tab)</span>
    </a>
  )
}

function Heading({ as: Tag, id, children }: { as: 'h2' | 'h3'; id?: string; children?: ReactNode }) {
  return (
    <Tag id={id} className="docs-heading">
      <a className="docs-heading-link" href={`#${id}`} data-copy-link>{children}</a>
    </Tag>
  )
}

interface PreProps {
  children?: ReactNode
  'data-language'?: string
  'data-label'?: string
  'data-filename'?: string
  'data-wrap'?: string
}

function Pre({ children, 'data-language': language, 'data-label': label, 'data-filename': filename, 'data-wrap': wrap }: PreProps) {
  const lines = isValidElement(children) ? (children.props as { children?: ReactNode }).children : children
  const head = filename || label
  return (
    <figure className={`cblock mdx-code${head ? ' has-head' : ''}`} data-language={language} data-wrap={wrap}>
      {head && (
        <figcaption className="cblock-head">
          {filename && <span className="cblock-file">{filename}</span>}
          {label && <span className="cblock-lang">{label}</span>}
        </figcaption>
      )}
      <Button type="button" kind="ghost" size="sm" icon="copy" className="cblock-copy" aria-label="Copy code">
        <span aria-live="polite">Copy</span>
      </Button>
      <pre className="cblock-pre" tabIndex={0} role="group" aria-label={['Code', label, filename].filter(Boolean).join(', ')}>
        <code className="cblock-code">{lines}</code>
      </pre>
    </figure>
  )
}

function Table({ children }: { children?: ReactNode }) {
  return (
    <div className="mdx-table" role="group" aria-label="Table" tabIndex={0}>
      <table>{children}</table>
    </div>
  )
}

export const components = {
  Callout,
  Steps,
  Step,
  Cards,
  Card,
  Products,
  Product,
  ProductAddresses,
  ProductSteps,
  Kbd,
  Tabs,
  Tab,
  Accordion,
  Screenshot,
  a: Link,
  h2: (props: { id?: string; children?: ReactNode }) => <Heading as="h2" {...props} />,
  h3: (props: { id?: string; children?: ReactNode }) => <Heading as="h3" {...props} />,
  pre: Pre,
  code: ({ children }: { children?: ReactNode }) => <InlineCode className="mdx-inline-code">{children}</InlineCode>,
  table: Table,
}
