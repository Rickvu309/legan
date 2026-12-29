import { Fragment, createContext, memo, useContext, type ReactElement, type ReactNode } from 'react'
import { Checkbox, CodeBlock } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { RecordText } from './RecordText.tsx'
import './thread.css'

const Links = createContext(true)

export function Markdown({ text, breaks = false, links = true }: { text: string; breaks?: boolean; links?: boolean }) {
  return <Links value={links}><Parsed key={hrefTo('/')} text={text} breaks={breaks} /></Links>
}

const Parsed = memo(function Parsed({ text, breaks }: { text: string; breaks: boolean }) {
  return <div className="as-md">{blocks(text.replace(/\r\n?/g, '\n').split('\n'), breaks)}</div>
})

function Address({ to, words, children }: { to: string; words: string; children: ReactNode }) {
  if (!useContext(Links)) return <>{children}{!to.startsWith('/') && to !== words && ` (${to})`}</>
  return to.startsWith('/') ? <a href={hrefTo(to)}>{children}</a> : <a href={to} target="_blank" rel="noreferrer">{children}</a>
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBER = /^\s*(\d+)[.)]\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const FENCE = /^\s*```/
const FENCE_LANGUAGE = /^\s*```\s*([\w+#.-]+)/
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const TASK = /^\[([ xX])\]\s+(.*)$/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const cells = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())

const HEADINGS: ('h3' | 'h4' | 'h5')[] = ['h3', 'h4', 'h5', 'h5', 'h5', 'h5']

type Item = { depth: number; ordered: boolean; start: number; body: string }

function blocks(lines: string[], breaks: boolean): ReactElement[] {
  const out: ReactElement[] = []
  let i = 0
  const take = (test: (line: string) => unknown): string[] => {
    const taken: string[] = []
    while (i < lines.length && test(lines[i]!)) taken.push(lines[i++]!)
    return taken
  }
  while (i < lines.length) {
    const line = lines[i]!
    const key = out.length
    if (!line.trim()) { i++; continue }
    if (FENCE.test(line)) {
      const language = FENCE_LANGUAGE.exec(line)?.[1]
      i++
      const code = take(l => !FENCE.test(l))
      i++
      out.push(<CodeBlock key={key} code={code.join('\n')} language={language} />)
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      const Tag = HEADINGS[heading[1]!.length - 1]!
      out.push(<Tag key={key}>{inline(heading[2]!)}</Tag>)
      i++
      continue
    }
    if (RULE.test(line)) { out.push(<hr key={key} />); i++; continue }
    if (line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '') && lines[i + 1]!.includes('-')) {
      const head = cells(line)
      i += 2
      const rows = take(l => l.includes('|') && l.trim()).map(cells)
      out.push(
        <div key={key} className="as-md-table table-fade" tabIndex={0} role="region" aria-label="Table">
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, k) => <tr key={k}>{head.map((_, j) => <td key={j}>{inline(r[j] ?? '')}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
      continue
    }
    if (BULLET.test(line) || NUMBER.test(line)) {
      const items = take(l => ITEM.test(l)).map(l => {
        const [, indent, mark, body] = ITEM.exec(l)!
        return { depth: indent!.replace(/\t/g, '  ').length, ordered: /\d/.test(mark!), start: parseInt(mark!, 10), body: body! }
      })
      out.push(<Fragment key={key}>{list(items)}</Fragment>)
      continue
    }
    if (QUOTE.test(line)) {
      out.push(<blockquote key={key}>{blocks(take(l => QUOTE.test(l)).map(l => QUOTE.exec(l)![1]!), breaks)}</blockquote>)
      continue
    }
    const para = take(l => l.trim() && !FENCE.test(l) && !HEADING.test(l) && !BULLET.test(l) && !NUMBER.test(l) && !QUOTE.test(l) && !RULE.test(l))
    out.push(<p key={key}>{breaks ? para.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l)}</Fragment>) : inline(para.join(' '))}</p>)
  }
  return out
}

function list(items: Item[], nested = false): ReactElement {
  const base = items[0]!.depth
  const entries: { item: Item; children: Item[] }[] = []
  for (let k = 0; k < items.length; k++) {
    const children: Item[] = []
    while (k + 1 < items.length && items[k + 1]!.depth >= base + 2) children.push(items[++k]!)
    entries.push({ item: items[k - children.length]!, children })
  }
  const { ordered, start } = items[0]!
  const Tag = ordered ? 'ol' : 'ul'
  return (
    <Tag className={nested ? 'as-md-sub' : undefined} start={ordered && start !== 1 ? start : undefined}>
      {entries.map(({ item, children }, k) => {
        const task = TASK.exec(item.body)
        return (
          <li key={k} className={task ? 'as-md-task' : undefined}>
            {task && <Checkbox checked={task[1] !== ' '} disabled label={task[2]} />}
            {inline(task ? task[2]! : item.body)}
            {children.length > 0 && list(children, true)}
          </li>
        )
      })}
    </Tag>
  )
}

const INLINE = /!\[([^\]]*)\]\(([^)\s]+)\)|`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\*([^*\s](?:[^*]*[^*\s])?)\*|(?<![\w])_([^_\s](?:[^_]*[^_\s])?)_(?![\w])|\[([^\]]+)\]\(([^)\s]+)\)/

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let rest = text
  while (rest) {
    const m = INLINE.exec(rest)
    if (!m) { out.push(<RecordText key={out.length} text={rest} />); break }
    if (m.index) out.push(<RecordText key={out.length} text={rest.slice(0, m.index)} />)
    const [whole, alt, src, code, bold, bold2, em, em2, label, href] = m
    const key = out.length
    if (src != null) out.push(/^https:\/\//i.test(src) ? <Address key={key} to={src} words={alt || 'Picture'}>{alt || 'Picture'}</Address> : alt)
    else if (code != null) out.push(<code key={key} className="cblock-inline">{code}</code>)
    else if (bold ?? bold2) out.push(<strong key={key}>{inline((bold ?? bold2)!)}</strong>)
    else if (em ?? em2) out.push(<em key={key}>{inline((em ?? em2)!)}</em>)
    else if (/^(?:https?:\/\/|\/[^/])/i.test(href!)) out.push(<Address key={key} to={href!} words={label!}>{inline(label!)}</Address>)
    else out.push(<Fragment key={key}>{inline(label!)}</Fragment>)
    rest = rest.slice(m.index + whole.length)
  }
  return out
}
