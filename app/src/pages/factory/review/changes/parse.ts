export type LineKind = 'context' | 'add' | 'remove'

export type LineEnding = 'lf' | 'crlf' | 'none'

export type PatchLine = { kind: LineKind; old: number | null; new: number | null; text: string; ending: LineEnding }

export type PatchHunk = { header: string; lines: PatchLine[] }

export type PatchChange = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied'

export type PatchFile = {
  path: string
  from: string | null
  change: PatchChange
  oldMode: string | null
  newMode: string | null
  binary: boolean
  hunks: PatchHunk[]
  added: number
  removed: number
  broken: boolean
  cut: boolean
  midway: boolean
}

export type Patch = { files: PatchFile[]; cut: boolean }

export type TextPart = { text: string; hidden: boolean }

const HUNK = /^@@ -(\d{1,10})(?:,(\d{1,10}))? \+(\d{1,10})(?:,(\d{1,10}))? @@/
const MODE = /^[0-7]{6}$/
const HIDDEN = /(?<=\p{Extended_Pictographic})\uFE0F|(?<=[0-9#*])\uFE0F(?=\u20E3)|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})|([\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800])/gu
const ESCAPES: Partial<Record<string, number>> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 }
const SPACE = 32, PLUS = 43, MINUS = 45, BACKSLASH = 92, QUOTE = 34, CR = 13

function escaped(char: string) {
  if (char === '\r') return '\\r'
  const code = char.codePointAt(0)!
  if (code < 256) return '\\x' + code.toString(16).toUpperCase().padStart(2, '0')
  const hex = code.toString(16).toUpperCase().padStart(4, '0')
  return code > 0xffff ? `\\u{${hex}}` : '\\u' + hex
}

export function visibleParts(text: string, { lines = false }: { lines?: boolean } = {}): TextPart[] {
  const parts: TextPart[] = []
  let from = 0
  for (const match of text.matchAll(HIDDEN)) {
    const char = match[1]
    if (!char || char === '\t' || (lines && char === '\n')) continue
    if (match.index > from) parts.push({ text: text.slice(from, match.index), hidden: false })
    const last = parts.at(-1)
    if (last?.hidden) last.text += escaped(char)
    else parts.push({ text: escaped(char), hidden: true })
    from = match.index + char.length
  }
  if (from < text.length) parts.push({ text: text.slice(from), hidden: false })
  return parts
}

export const visibleText = (text: string): string => visibleParts(text).map(part => part.text).join('')

const SPACES = 60
const isSpace = (code: number) => code === 32 || code === 9 || code === 0xa0 || code === 0x3000 || (code >= 0x2000 && code <= 0x200a) || code === 0x202f || code === 0x205f || code === 0x1680

export function squeezed(text: string, limit: number): { parts: (string | number)[]; more: boolean } {
  const parts: (string | number)[] = []
  let from = 0, shown = 0, at = 0
  while (at < text.length && shown < limit) {
    let end = at
    while (end < text.length && isSpace(text.charCodeAt(end))) end++
    if (end - at >= SPACES && end < text.length) {
      if (at > from) parts.push(text.slice(from, at))
      parts.push(end - at)
      from = end
      at = end
      shown += 10
      continue
    }
    const next = Math.min(Math.max(end, at + 1), at + limit - shown)
    shown += next - at
    at = next
  }
  const last = safeEnd(text, at)
  if (last > from) parts.push(text.slice(from, last))
  return { parts, more: last < text.length }
}

export function safeEnd(text: string, end: number): number {
  if (end >= text.length) return text.length
  const code = text.charCodeAt(end - 1)
  return code >= 0xd800 && code <= 0xdbff ? end - 1 : end
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
const scratch = new Uint8Array(4096)

function readQuoted(source: string, start: number): { value: string; end: number } | null {
  if (source.indexOf('"', start + 1) < 0) return null
  const capacity = source.length * 3
  const bytes = capacity <= scratch.length ? scratch : new Uint8Array(capacity)
  let size = 0
  let at = start + 1
  while (at < source.length) {
    const char = source.charCodeAt(at)
    if (char === QUOTE) return { value: decoder.decode(bytes.subarray(0, size)), end: at + 1 }
    if (char >= 128) {
      const begin = at++
      while (at < source.length && source.charCodeAt(at) !== QUOTE && source.charCodeAt(at) !== BACKSLASH) at++
      size += encoder.encodeInto(source.slice(begin, at), bytes.subarray(size)).written
      continue
    }
    if (char !== BACKSLASH) { bytes[size++] = char; at++; continue }
    const a = source.charCodeAt(at + 1) - 48
    const b = source.charCodeAt(at + 2) - 48
    const c = source.charCodeAt(at + 3) - 48
    if (a >= 0 && a < 4 && b >= 0 && b < 8 && c >= 0 && c < 8) {
      bytes[size++] = a * 64 + b * 8 + c
      at += 4
    } else {
      const code = ESCAPES[source[at + 1] ?? '']
      if (code == null) return null
      bytes[size++] = code
      at += 2
    }
  }
  return null
}

function plainName(source: string): string {
  if (source.startsWith('"')) return readQuoted(source, 0)?.value ?? source
  return source.endsWith('\t') ? source.slice(0, -1) : source
}

const withoutPrefix = (name: string) => name[1] === '/' ? name.slice(2) : name

function headerPath(names: string): string | null {
  let left: string | undefined, right: string | undefined
  if (names.startsWith('"')) {
    const first = readQuoted(names, 0)
    if (first && names[first.end] === ' ') {
      left = first.value
      right = plainName(names.slice(first.end + 1))
    }
  } else if (names.endsWith('"')) {
    const at = names.indexOf(' "')
    if (at > 0) {
      left = names.slice(0, at)
      right = plainName(names.slice(at + 1))
    }
  } else {
    const middle = (names.length - 1) / 2
    if (names[middle] === ' ') {
      left = names.slice(0, middle)
      right = names.slice(middle + 1)
    }
  }
  if (left == null || right == null) return null
  if (left === right) return right
  return left[1] === '/' && right[1] === '/' && left.slice(2) === right.slice(2) ? right.slice(2) : null
}

function guessedPath(names: string): string {
  const at = names.indexOf(' b/')
  return at < 0 ? names : names.slice(at + 3)
}

type Open = {
  file: PatchFile
  names: string
  path: string | null
  renamedTo: string | null
  renamed: 'renamed' | 'copied' | null
  before: string | null
  after: string | null
  data: boolean
}

function open(names: string, path: string | null): Open {
  return {
    file: { path: '', from: null, change: 'modified', oldMode: null, newMode: null, binary: false, hunks: [], added: 0, removed: 0, broken: false, cut: false, midway: false },
    names, path, renamedTo: null, renamed: null, before: null, after: null, data: false,
  }
}

function close({ file, names, path, renamedTo, renamed, before, after }: Open): PatchFile {
  const written = [after, before].find(name => name != null && name !== '/dev/null')
  file.path = renamedTo ?? path ?? (written == null ? guessedPath(names) : withoutPrefix(written))
  if (renamed && renamedTo != null) file.change = renamed
  else file.from = null
  if (!file.hunks.length && !file.binary && (before != null || after != null)) file.broken = true
  return file
}

function readHeader(at: Open, line: string): boolean {
  const { file } = at
  const after = (prefix: string) => line.startsWith(prefix) ? line.slice(prefix.length) : null
  const mode = (prefix: string) => {
    const value = after(prefix)
    return value != null && MODE.test(value) ? value : null
  }
  let value: string | null
  if (line === '' || line.startsWith('index ') || line.startsWith('similarity index ') || line.startsWith('dissimilarity index ')) return true
  if ((value = mode('old mode ')) != null) file.oldMode = value
  else if ((value = mode('new mode ')) != null) file.newMode = value
  else if ((value = mode('new file mode ')) != null) { file.newMode = value; file.change = 'added' }
  else if ((value = mode('deleted file mode ')) != null) { file.oldMode = value; file.change = 'deleted' }
  else if ((value = after('rename from ')) != null) { file.from = plainName(value); at.renamed = 'renamed' }
  else if ((value = after('rename to ')) != null) { at.renamedTo = plainName(value); at.renamed = 'renamed' }
  else if ((value = after('copy from ')) != null) { file.from = plainName(value); at.renamed = 'copied' }
  else if ((value = after('copy to ')) != null) { at.renamedTo = plainName(value); at.renamed = 'copied' }
  else if ((value = after('--- ')) != null && !file.hunks.length) at.before = at.path == null ? plainName(value) : value
  else if ((value = after('+++ ')) != null && !file.hunks.length) at.after = at.path == null ? plainName(value) : value
  else if (line === 'GIT binary patch') file.binary = at.data = true
  else if (line.startsWith('Binary files ') && line.endsWith(' differ')) file.binary = true
  else return false
  return true
}

export function parsePatch(text: string, truncated = false): Patch {
  const files: PatchFile[] = []
  let current: Open | null = null
  let lines: PatchLine[] | null = null
  let oldLeft = 0, newLeft = 0, oldAt = 0, newAt = 0
  let cut = truncated
  let next = 0

  while (next < text.length) {
    const start = next
    const newline = text.indexOf('\n', start)
    const whole = newline >= 0
    const end = whole ? newline : text.length
    next = whole ? end + 1 : end
    if (!whole) cut = true
    const crlf = end > start && text.charCodeAt(end - 1) === CR
    const stop = crlf ? end - 1 : end

    if (current && lines) {
      const code = start === stop ? SPACE : text.charCodeAt(start)
      const kind = code === SPACE ? 'context' : code === PLUS ? 'add' : code === MINUS ? 'remove' : null
      const inOld = kind === 'context' || kind === 'remove'
      const inNew = kind === 'context' || kind === 'add'
      const last: PatchLine | undefined = lines.at(-1)
      if (code === BACKSLASH) {
        if (last) {
          if (last.ending === 'crlf') last.text += '\r'
          last.ending = 'none'
        }
        continue
      }
      if (oldLeft || newLeft) {
        if (kind && !(inOld && !oldLeft) && !(inNew && !newLeft)) {
          lines.push({ kind, old: inOld ? oldAt++ : null, new: inNew ? newAt++ : null, text: text.slice(start + 1, stop), ending: crlf ? 'crlf' : 'lf' })
          if (inOld) oldLeft--
          if (inNew) newLeft--
          if (whole && kind === 'add') current.file.added++
          else if (whole && kind === 'remove') current.file.removed++
          continue
        }
        current.file.broken = true
        oldLeft = newLeft = 0
      }
      lines = null
    }

    if (current?.data && !text.startsWith('diff --git ', start)) continue
    const line = text.slice(start, stop)
    const combined = /^diff --(?:cc|combined) /.exec(line)?.[0]
    if (combined || line.startsWith('diff --git ')) {
      if (current) files.push(close(current))
      current = null
      if (!whole) break
      const names = line.slice(combined?.length ?? 11)
      current = open(names, combined ? plainName(names) : headerPath(names))
      if (combined) current.file.broken = true
      continue
    }
    if (!current || !whole) continue
    const hunk = HUNK.exec(line)
    if (hunk) {
      lines = []
      current.file.hunks.push({ header: line, lines })
      oldAt = Number(hunk[1])
      oldLeft = Number(hunk[2] ?? 1)
      newAt = Number(hunk[3])
      newLeft = Number(hunk[4] ?? 1)
    } else if (!readHeader(current, line)) current.file.broken = true
  }

  if (oldLeft || newLeft) cut = true
  if (current) {
    const file = close(current)
    if (cut) {
      file.cut = true
      file.midway = oldLeft > 0 || newLeft > 0 || !text.endsWith('\n')
      file.broken = false
    }
    files.push(file)
  }
  return { files, cut }
}
