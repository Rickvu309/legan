import type { ChangedFile } from '../../../../../../shared/index.ts'
import type { Patch, PatchFile, PatchHunk } from './parse.ts'

export const LINE_LIMIT = 500
export const FILE_ROWS = 50_000
export const ALL_ROWS = 1_000_000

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
  mayGoOn: boolean
  whole: boolean
}

type Body = Pick<ChangeEntry, 'shown' | 'notes' | 'hunks' | 'cut' | 'mayGoOn'>

const NOT_HERE = 'The diff was cut short, so this file isn’t shown here.'
const EMPTY: Omit<Body, 'notes'> = { shown: 'none', hunks: [], cut: false, mayGoOn: false }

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

function bodyOf(file: ChangedFile, sections: PatchFile[], cutPatch: boolean, isListed: boolean): Body {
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
  if (sections.some(section => section.broken)) return { shown: 'part', hunks, cut, mayGoOn: false, notes: [...notes, 'Part of this file’s diff couldn’t be read, so not all of it is shown.'] }
  const uncounted = file.added == null || !isListed
  if (cut && hunks.length && uncounted && !sections.some(section => section.midway)) return { shown: 'part', hunks, cut: false, mayGoOn: true, notes: [...notes, 'The diff was cut after this, so this file’s change may go on.'] }
  if (cut && hunks.length && (differs || uncounted)) return { shown: 'part', hunks, cut, mayGoOn: false, notes: [...notes, 'The diff was cut short, so only the start of this file’s change is shown.'] }
  if (!binary && differs) {
    if (cutPatch && !hunks.length) return { ...EMPTY, notes: [NOT_HERE] }
    return { shown: 'part', hunks, cut: false, mayGoOn: false, notes: [...notes, `The computer reported ${signed(file.added!, file.removed!)}, but this diff has ${signed(added, removed)}.`] }
  }
  for (const section of sections) {
    if (section.hunks.length || section.binary) notes.push(...modeNotes(section))
    else notes.push(...emptyNotes(section))
  }
  return { shown: 'whole', hunks, cut: false, mayGoOn: false, notes }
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

type Capped = { hunks: PatchHunk[]; rows: number; hidden: number }

function capped(hunks: PatchHunk[], room: number): Capped {
  let rows = 0
  const total = hunks.reduce((sum, hunk) => sum + hunk.lines.length + 1, 0)
  if (total <= room) return { hunks, rows: total, hidden: 0 }
  const kept: PatchHunk[] = []
  for (const hunk of hunks) {
    if (rows + 1 >= room) break
    const lines = hunk.lines.length < room - rows ? hunk.lines : hunk.lines.slice(0, room - rows - 1)
    kept.push(lines === hunk.lines ? hunk : { ...hunk, lines })
    rows += lines.length + 1
  }
  return { hunks: kept, rows, hidden: total - rows }
}

const count = (n: number) => n.toLocaleString('en-US')

export function buildEntries(files: readonly ChangedFile[], patch: Patch | null, left = 0): ChangeEntry[] {
  const sections = new Map<string, PatchFile[]>()
  for (const section of patch?.files ?? []) {
    const same = sections.get(section.path)
    if (same) same.push(section)
    else sections.set(section.path, [section])
  }
  const listed = new Map<string, { file: ChangedFile; times: number }>()
  for (const file of files) {
    const known = listed.get(file.path)
    if (known) known.times++
    else listed.set(file.path, { file, times: 1 })
  }
  let room = ALL_ROWS
  const entry = (file: ChangedFile, times: number): ChangeEntry => {
    const found = sections.get(file.path) ?? []
    const body: Body = patch ? bodyOf(file, found, patch.cut, times > 0) : { ...EMPTY, shown: 'waiting', notes: [] }
    const { hunks, rows, hidden } = capped(body.hunks, Math.min(FILE_ROWS, room))
    room -= rows
    const notes = [
      ...(times || left ? [] : ['The computer didn’t list this file, but the diff changes it.']),
      ...(times > 1 ? [`The computer listed this file ${count(times)} times.`] : []),
      ...(hidden ? [rows ? `Only the first ${count(rows)} rows of this file’s change are shown. ${count(hidden)} more are on the computer.` : `This file’s ${count(hidden)} rows are not shown, because the whole change is too long for this page.`] : []),
      ...body.notes,
    ]
    const unreported = found.some(section => section.binary) && file.added !== null
    return {
      key: file.path,
      path: file.path,
      from: file.from ?? found.find(section => section.from)?.from ?? null,
      change: file.change,
      added: file.added,
      removed: file.removed,
      ...body,
      hunks,
      shown: !hidden ? body.shown : rows ? 'part' : 'none',
      notes,
      ...measure(hunks),
      whole: body.shown === 'whole' && !hidden && (times === 1 || (!times && left > 0)) && !unreported,
    }
  }
  const all = [...listed.values()].map(({ file, times }) => entry(file, times))
  const extra = [...sections].filter(([path, [section]]) => !listed.has(path) && !(section!.cut && !section!.hunks.length))
  return [...all, ...extra.map(([, [section]]) => entry(reported(section!), 0))]
}

export const totalOf = (entries: readonly ChangeEntry[], files: readonly ChangedFile[], left = 0): number => Math.max(entries.length, new Set(files.map(file => file.path)).size + left)

export function cutText(entries: readonly ChangeEntry[], total: number): string {
  const inFull = entries.filter(entry => entry.shown === 'whole').length
  const unsure = entries.some(entry => entry.mayGoOn)
  const here = inFull + (unsure ? 1 : 0)
  const files = `${count(here)} of ${count(total)} ${total === 1 ? 'file' : 'files'} ${here === 1 ? 'is' : 'are'} shown`
  return `${files} ${unsure ? `here, ${here === 1 ? '' : 'the last one '}maybe not in full` : 'in full here'}.`
}

export const allShown = (patch: Patch | null, entries: readonly ChangeEntry[], total: number): boolean => !!patch && !patch.cut && entries.length === total && entries.every(entry => entry.whole)
