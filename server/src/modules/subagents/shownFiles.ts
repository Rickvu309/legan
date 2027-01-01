import { createHash } from 'node:crypto'
import type { SubagentsFile } from '../../../../shared/index.ts'
import type { AskFile, Look } from './askFiles.ts'

export type WishFile = AskFile & { outside: boolean }
export type Going = Pick<WishFile, 'name' | 'outside'>

export const markedFiles = (files: readonly AskFile[], { marked }: Pick<Look, 'marked'>): WishFile[] =>
  files.map(({ id, name, document, kept }) => ({ id, name, ...(document && { document }), ...(kept && { kept }), outside: marked.has(id) }))

export function shownFiles(files: readonly AskFile[], { closed, marked }: Pick<Look, 'closed' | 'marked'>): SubagentsFile[] {
  const away = new Set(closed.map(({ id }) => id))
  return files.map(({ id, name }) => (away.has(id) ? { closed: true } : { id, name, outside: marked.has(id) }))
}

export const valueOf = (shown: readonly SubagentsFile[]): string =>
  createHash('sha256').update(JSON.stringify(shown.map(file => ('closed' in file ? null : [file.id, file.name, file.outside])))).digest('hex').slice(0, 16)

export const coversFiles = (agreed: readonly Going[], going: readonly Going[]): boolean =>
  going.every(({ name, outside }) => agreed.some(file => file.name === name && (file.outside || !outside)))
