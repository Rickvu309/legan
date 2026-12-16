import { Fragment } from 'react'
import { CodeBlock } from '../../design-system'

// Reads the Markdown Legan writes: headings, paragraphs, lists, tables, quotes, rules, fenced code, bold, italic,
// inline code and web links. It builds React elements, so HTML in a file shows as text and never runs.
// breaks keeps each line of a paragraph on its own line, the way a chat reply reads.
export function Markdown({ text, breaks = false }) {
  return <div className="tk-md">{blocks(text.replace(/\r\n?/g, '\n').split('\n'), breaks)}</div>
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBER = /^\s*(\d+)[.)]\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const FENCE = /^\s*```/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())

// The file's top heading is the third level on the page, under the task title and the Outputs heading.
const HEADINGS = ['h3', 'h4', 'h5', 'h5', 'h5', 'h5']

function blocks(lines, breaks) {
  const out = []
  let i = 0
  const take = test => {
    const taken = []
    while (i < lines.length && test(lines[i])) taken.push(lines[i++])
    return taken
  }
  while (i < lines.length) {
    const line = lines[i]
    const key = out.length
    if (!line.trim()) { i++; continue }
    if (FENCE.test(line)) {
      i++
      const code = take(l => !FENCE.test(l))
      i++
      out.push(<CodeBlock key={key} code={code.join('\n')} />)
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      const Tag = HEADINGS[heading[1].length - 1]
      out.push(<Tag key={key}>{inline(heading[2])}</Tag>)
      i++
      continue
    }
    if (RULE.test(line)) { out.push(<hr key={key} />); i++; continue }
    if (line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '') && lines[i + 1].includes('-')) {
      const head = cells(line)
      i += 2
      const rows = take(l => l.includes('|') && l.trim()).map(cells)
      out.push(
        <div key={key} className="tk-md-table">
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, k) => <tr key={k}>{head.map((_, j) => <td key={j}>{inline(r[j] ?? '')}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
      continue
    }
    if (BULLET.test(line)) {
      out.push(<ul key={key}>{take(l => BULLET.test(l)).map((l, k) => <li key={k}>{inline(BULLET.exec(l)[1])}</li>)}</ul>)
      continue
    }
    if (NUMBER.test(line)) {
      const start = Number(NUMBER.exec(line)[1])
      out.push(<ol key={key} start={start === 1 ? undefined : start}>{take(l => NUMBER.test(l)).map((l, k) => <li key={k}>{inline(NUMBER.exec(l)[2])}</li>)}</ol>)
      continue
    }
    if (QUOTE.test(line)) {
      out.push(<blockquote key={key}>{blocks(take(l => QUOTE.test(l)).map(l => QUOTE.exec(l)[1]), breaks)}</blockquote>)
      continue
    }
    const para = take(l => l.trim() && !FENCE.test(l) && !HEADING.test(l) && !BULLET.test(l) && !NUMBER.test(l) && !QUOTE.test(l) && !RULE.test(l))
    out.push(<p key={key}>{breaks ? para.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l)}</Fragment>) : inline(para.join(' '))}</p>)
  }
  return out
}

// Inline marks, first match wins: code, bold, italic, then a link to a web page.
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\*([^*\s](?:[^*]*[^*\s])?)\*|(?<![\w])_([^_\s](?:[^_]*[^_\s])?)_(?![\w])|\[([^\]]+)\]\(([^)\s]+)\)/

function inline(text) {
  const out = []
  let rest = text
  while (rest) {
    const m = INLINE.exec(rest)
    if (!m) { out.push(rest); break }
    if (m.index) out.push(rest.slice(0, m.index))
    const [whole, code, bold, bold2, em, em2, label, href] = m
    const key = out.length
    if (code != null) out.push(<code key={key} className="cblock-inline">{code}</code>)
    else if (bold ?? bold2) out.push(<strong key={key}>{inline(bold ?? bold2)}</strong>)
    else if (em ?? em2) out.push(<em key={key}>{inline(em ?? em2)}</em>)
    else out.push(/^https?:\/\//i.test(href)
      ? <a key={key} href={href} target="_blank" rel="noreferrer">{inline(label)}</a>
      : label)
    rest = rest.slice(m.index + whole.length)
  }
  return out
}
