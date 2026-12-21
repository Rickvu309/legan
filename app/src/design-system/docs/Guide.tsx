import { useContext, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react'
import { DocsContext } from '@storybook/addon-docs/blocks'
import { SELECT_STORY } from 'storybook/internal/core-events'
import { useDesignSystem } from '../provider/DesignSystemProvider.tsx'
import './Guide.css'

export interface StoryLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  id: string
  children?: ReactNode
}

export function StoryLink({ id, children, ...props }: StoryLinkProps) {
  const context = useContext(DocsContext)
  const { theme } = useDesignSystem()
  const viewMode = id.endsWith('--docs') ? 'docs' : 'story'
  const href = './?path=/' + viewMode + '/' + id + (theme === 'dark' ? '&globals=theme:dark' : '')
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (!context || window === window.parent || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    context.channel.emit(SELECT_STORY, { storyId: id, viewMode })
  }
  return <a href={href} target="_top" onClick={follow} {...props}>{children}</a>
}

export interface GuideProps {
  title: ReactNode
  intro: ReactNode
  children?: ReactNode
}

export function Guide({ title, intro, children }: GuideProps) {
  return (
    <main className="guide sb-unstyled">
      <header className="guide-header">
        <h1>{title}</h1>
        <p>{intro}</p>
      </header>
      {children}
    </main>
  )
}

export type GuideRow = [name: string, ...values: ReactNode[]]

export interface GuideTableProps {
  label: string
  columns: string[]
  rows: GuideRow[]
}

export function GuideTable({ label, columns, rows }: GuideTableProps) {
  return (
    <table className="guide-table" aria-label={label}>
      <thead><tr>{columns.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
      <tbody>
        {rows.map(([name, ...values]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            {values.map((value, i) => (
              <td key={columns[i + 1]}>
                <span aria-hidden="true" className="guide-cell-label">{columns[i + 1]}</span>
                <div>{value}</div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
