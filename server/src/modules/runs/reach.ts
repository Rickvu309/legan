import { can, namesOf } from '../../platform/agents/agentList.ts'
import type { FileId, RunId } from '../../platform/index.ts'
import type { FileMeta } from '../files/index.ts'
import type { RunFile } from './context.ts'

export type RunMode = 'chat' | 'outside' | 'work'

export type FileOrigin = Pick<FileMeta, 'source' | 'outside'>

export type HeldText = { named(runId: RunId, inputs: readonly RunFile[]): Promise<RunFile[]>; clean(documentId: string): Promise<boolean> }

export type Given = { chat: boolean; factory: boolean; outside: boolean; allowed: boolean }

export type Reach = { mode: RunMode; web: boolean; projectFiles: 'all' | 'own' }

export function reachOf({ chat, factory, outside, allowed }: Given): Reach {
  if (chat) return { mode: 'chat', web: false, projectFiles: 'own' }
  if (factory) return { mode: 'work', web: false, projectFiles: 'all' }
  return outside ? { mode: 'outside', web: allowed, projectFiles: 'all' } : { mode: 'work', web: true, projectFiles: 'own' }
}

export const outsideRules = { on: true }

const AS_BEFORE: Reach = { mode: 'work', web: true, projectFiles: 'all' }

export const heldReach = (reach: Reach): Reach => (outsideRules.on || reach.mode === 'chat' ? reach : AS_BEFORE)

export const needsClaude = (run: { work: unknown; mode: RunMode | null }): boolean =>
  outsideRules.on && !run.work && (run.mode ?? 'outside') === 'outside'

export const refusesOutside = (run: { work: unknown; mode: RunMode | null; agent: string }): boolean =>
  needsClaude(run) && !can(run.agent, 'outsideText')

export const needsModes = (run: { work: unknown; mode: RunMode | null }): boolean =>
  !run.work && (run.mode === 'chat' || (outsideRules.on && run.mode !== 'work'))

export function cleanRuns(session: ReadonlyArray<{ id: RunId; mode: RunMode | null; factory: unknown }>): Set<string> {
  const first = session.findIndex(run => run.mode !== 'work' || run.factory !== null)
  return new Set(session.slice(0, first < 0 ? undefined : first).map(run => run.id))
}

export function isOutsideFile(file: RunFile, files: readonly RunFile[], origins: ReadonlyMap<string, FileOrigin>, kept: ReadonlySet<string>): boolean {
  const origin = origins.get(file.fileId)
  if (origin?.outside) return true
  if (file.document) return false
  if (origin?.source === 'upload') return !kept.has(file.fileId)
  if (origin?.outside === false) return false
  if (origin?.source === 'export' && file.path.endsWith('.txt')) {
    const read = files.find(other => `${other.path}.txt` === file.path)
    if (read) return isOutsideFile(read, files, origins, kept)
  }
  return true
}

export function outsideAmong(files: readonly RunFile[], origins: ReadonlyMap<string, FileOrigin>): Set<FileId> {
  const own = new Set<string>(files.map(file => file.fileId))
  return new Set(files.filter(file => isOutsideFile(file, files, origins, own)).map(file => file.fileId))
}

const NAMED = 5

export const inWords = (parts: readonly string[]): string => new Intl.ListFormat('en-GB').format(parts)

export function leftOutNote(names: readonly string[], issueId: string | null): string | null {
  if (!names.length) return null
  const shown = names.slice(0, NAMED).map(name => `“${name}”`)
  const more = names.length - shown.length
  const [them, theyCome] = names.length === 1 ? ['it', 'it comes'] : ['them', 'they come']
  return `Legan did not use ${shown.join(', ')}${more ? ` and ${more} more` : ''} from this project, because ${theyCome} from someone else and this work can use the web. To use ${them}, attach ${them} to ${issueId ?? 'an issue'} and ask again.`
}

const UNREAD = 'Legan left one or more documents out of this work, because there was too much text.'
const UNREAD_END = ', because there was too much text for this work.'

export function unreadWithoutNames(note: string | null): string | null {
  return note?.split('\n\n').some(line => line === UNREAD || (line.startsWith('Legan didn’t read “') && line.endsWith(UNREAD_END))) ? UNREAD : null
}

export function notReadNote(names: readonly string[]): string | null {
  if (!names.length) return null
  const more = names.length - NAMED
  return `Legan didn’t read ${inWords([...names.slice(0, NAMED).map(name => `“${name}”`), ...(more > 0 ? [`${more} more`] : [])])}${UNREAD_END}`
}

export const CHAT_NOTE = 'Legan did not use the web, because this chat includes a file or text from someone else.'

const HELD_BY = namesOf('outsideText')

export const NOT_HELD = {
  reason: 'not_held',
  error: `This work includes a file or text from someone else, and Legan gives such work only to ${HELD_BY} for now. Choose ${HELD_BY} for this work, then run it again.`,
}
