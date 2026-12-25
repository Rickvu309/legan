import { cut as upTo } from '../../platform/index.ts'

const MAX = 140

const SECRETS: readonly RegExp[] = [
  /\b(?:sk|pk|rk|ghp|gho|ghs|xox[abp]|lease)[-_][A-Za-z0-9_-]{8,}/g,
  /\bBearer\s+\S+/gi,
  /\b((?:api[_-]?key|token|secret|password|passwd|authorization|cookie)\s*[:=]\s*)\S+/gi,
  /\b[A-Za-z0-9+_-]{32,}={0,2}/g,
]

const PATH = /(?<![^\s'"`(=])(?:~|[A-Za-z]:)?(?:[\\/][^\\/\s:'"`()]+)*[\\/]([^\\/\s:'"`()]+)/g
const TRACE = /^\s*(?:at\s|File\s"|Traceback\b|\^)/

function firstLine(text: string): string {
  return text.split(/\r?\n/).map(line => line.trim()).find(line => line && !TRACE.test(line)) ?? ''
}

function cut(text: string): string {
  if (text.length <= MAX) return text
  const head = text.slice(0, MAX)
  const space = head.lastIndexOf(' ')
  return (space > MAX / 2 ? head.slice(0, space) : upTo(head, MAX - 1)).replace(/[\s,.;:–—-]+$/, '') + '…'
}

export function shortReason(error: string | null): string | null {
  if (!error) return null
  let line = firstLine(error)
  line = line.replace(PATH, (_match, name: string) => name)
  for (const secret of SECRETS) line = line.replace(secret, (match, keep) => (typeof keep === 'string' && match.startsWith(keep) ? `${keep}[hidden]` : '[hidden]'))
  line = line.replace(/\s+/g, ' ').trim()
  return line ? cut(line) : null
}
