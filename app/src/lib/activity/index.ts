import type { HealthLabel, UpdateLink } from '../../../../shared/index.ts'

type Fields = { lines: string[]; links: UpdateLink[]; by: string | null; author: string | null; health?: HealthLabel }

const hasContent = ({ lines, links }: Fields) => links.length > 0 || lines.some(line => line.trim())

export function readUpdate(text: string): Fields | null {
  if (!text) return null
  try {
    const saved = JSON.parse(text) as Partial<Fields> & { version?: number }
    if (saved?.version !== 2) return null
    const { health, lines, links, by, author } = saved
    if (health !== undefined && health !== 'On track' && health !== 'At risk' && health !== 'Off track') return null
    if (by !== null && typeof by !== 'string') return null
    if (author !== null && typeof author !== 'string') return null
    if (!Array.isArray(lines) || !lines.length || !lines.every(line => typeof line === 'string')) return null
    if (!Array.isArray(links) || !links.every(link => (link?.type === 'issue' || link?.type === 'doc') && typeof link.id === 'string' && link.id.trim())) return null
    const fields = { by, author, lines, links: links.map(({ type, id }) => ({ type, id })), ...(health && { health }) }
    return hasContent(fields) ? fields : null
  } catch {
    return null
  }
}

export function writeUpdate(form: Fields): string {
  return hasContent(form) ? JSON.stringify({ version: 2, ...form }) : ''
}
