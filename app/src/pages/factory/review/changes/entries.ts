import type { ChangedFile } from '../../../../../../shared/index.ts'
import type { Patch, PatchFile, PatchHunk } from './parse.ts'

export const LINE_LIMIT = 500

export type ChangeEntry = {
  key: string
  path: string
  from: string | null
  change: ChangedFile['change']
  added: number | null
  removed: number | null
  shown: 'waiting' | 'whole' | 'part' | 'none'
  notes: string[]
  hunks: PatchHunk[]
  lines: number
  columns: number
  mixedEndings: boolean
  cut: boolean
}

type Body = Pick<ChangeEntry, 'shown' | 'notes' | 'hunks' | 'cut'>

const NOT_HERE = 'The diff was cut short, so this file isn’t shown here.'
const EMPTY: Omit<Body, 'notes'> = { shown: 'none', hunks: [], cut: false }

const NO_TEXT = 'No text to show for this file.'
const signed = (added: number, removed: number) => `+${added.toLocaleString('en-US')} −${removed.toLocaleString('en-US')}`

function modeNotes({ oldMode, newMode, hunks }: PatchFile): string[] {
  if (oldMode && newMode && oldMode !== newMode) {
    return [hunks.length ? `The file mode also changed, from ${oldMode} to ${newMode}.` : `Only the file mode changed, from ${oldMode} to ${newMode}. The text is the same.`]
  }
  const mode = newMode ?? oldMode
  if (mode === '120000') return ['This is a symbolic link.']
  if (mode === '160000') return ['This is a submodule.']
  return !oldMode && mode === '100755' ? ['This new file can be run as a program.'] : []
}

function emptyNotes(section: PatchFile): string[] {
  const mode = modeNotes(section)
  if (section.change === 'renamed' || section.change === 'copied') {
    const same = section.change === 'renamed' ? 'Renamed with no text change.' : 'Copied with no text change.'
    return section.oldMode ? [same, `The file mode changed, from ${section.oldMode} to ${section.newMode}.`] : [same]
  }
  if (section.change === 'added') return ['An empty file was added.', ...mode]
  if (section.change === 'deleted') return ['An empty file was deleted.']
  return mode.length ? mode : ['The diff shows no text change for this file.']
}

function bodyOf(file: ChangedFile, sections: PatchFile[], cutPatch: boolean): Body {
  if (!sections.length) return { ...EMPTY, notes: [cutPatch ? NOT_HERE : 'The diff has no text for this file.'] }
  const hunks = sections.flatMap(section => section.hunks)
  const cut = sections.some(section => section.cut)
  const added = sections.reduce((sum, section) => sum + section.added, 0)
  const removed = sections.reduce((sum, section) => sum + section.removed, 0)
  const differs = file.added != null && file.removed != null && (added !== file.added || removed !== file.removed)
  const binary = sections.some(section => section.binary)
  if (cut && !hunks.length && !binary) return { ...EMPTY, notes: [NOT_HERE] }

  const notes: string[] = []
  if (sections.length > 1) notes.push('The diff lists this file more than once. Every part is shown.')
  if (binary) notes.push(NO_TEXT)
  if (sections.some(section => section.broken)) return { shown: 'part', hunks, cut, notes: [...notes, 'Part of this file’s diff couldn’t be read, so not all of it is shown.'] }
  if (cut && hunks.length && (differs || file.added == null)) return { shown: 'part', hunks, cut, notes: [...notes, 'The diff was cut short, so only the start of this file’s change is shown.'] }
  if (!binary && differs) {
    if (cutPatch && !hunks.length) return { ...EMPTY, notes: [NOT_HERE] }
    return { shown: 'part', hunks, cut: false, notes: [...notes, `The computer reported ${signed(file.added!, file.removed!)}, but this diff has ${signed(added, removed)}.`] }
  }
  for (const section of sections) {
    if (section.hunks.length || section.binary) notes.push(...modeNotes(section))
    else notes.push(...emptyNotes(section))
  }
  return { shown: 'whole', hunks, cut: false, notes }
}

function measure(hunks: PatchHunk[]) {
  let lines = 0, columns = 0, crlf = false, lf = false
  for (const hunk of hunks) {
    lines += hunk.lines.length
    columns = Math.max(columns, Math.min(hunk.header.length, LINE_LIMIT))
    for (const line of hunk.lines) {
      if (line.text.length > columns) columns = Math.min(line.text.length, LINE_LIMIT)
      if (line.ending === 'crlf') crlf = true
      else if (line.ending === 'lf') lf = true
    }
  }
  return { lines, columns, mixedEndings: crlf && lf }
}

function reported(section: PatchFile): ChangedFile {
  return {
    path: section.path,
    ...(section.from ? { from: section.from } : {}),
    change: section.change === 'copied' ? 'added' : section.change,
    added: section.binary ? null : section.added,
    removed: section.binary ? null : section.removed,
  }
}

export function buildEntries(files: readonly ChangedFile[], patch: Patch | null): ChangeEntry[] {
  const sections = new Map<string, PatchFile[]>()
  for (const section of patch?.files ?? []) {
    const same = sections.get(section.path)
    if (same) same.push(section)
    else sections.set(section.path, [section])
  }
  const used = new Map<string, number>()
  const entry = (file: ChangedFile, unlisted: boolean): ChangeEntry => {
    const seen = used.get(file.path) ?? 0
    used.set(file.path, seen + 1)
    const found = sections.get(file.path) ?? []
    const body: Body = patch ? bodyOf(file, found, patch.cut) : { ...EMPTY, shown: 'waiting', notes: [] }
    return {
      key: seen ? `${file.path}\n${seen}` : file.path,
      path: file.path,
      from: file.from ?? found.find(section => section.from)?.from ?? null,
      change: file.change,
      added: file.added,
      removed: file.removed,
      ...body,
      notes: unlisted ? ['The computer didn’t list this file, but the diff changes it.', ...body.notes] : body.notes,
      ...measure(body.hunks),
    }
  }
  const listed = files.map(file => entry(file, false))
  const extra = [...sections].filter(([path, [section]]) => !used.has(path) && !(section!.cut && !section!.hunks.length))
  return [...listed, ...extra.map(([, [section]]) => entry(reported(section!), true))]
}
