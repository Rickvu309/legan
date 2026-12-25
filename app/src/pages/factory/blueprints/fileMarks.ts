import type { Block, FileMark, FilesRead } from '../../../../../shared/index.ts'
import { repositoryName } from '../kit/repository.ts'
import { namedFiles } from '../namedFiles.ts'

export type MarkedFile = { path: string; mark: FileMark | 'not_looked_up' }

export const MARK_WORDS: Record<MarkedFile['mark'], string> = { there: 'In the repository', new: 'New', not_found: 'Not found', not_looked_up: 'Not looked up' }

export function markedFiles(body: readonly Block[], read: FilesRead | undefined): MarkedFile[] {
  const told = new Map(read?.files.map(file => [file.path, file.mark]))
  return namedFiles(body).flatMap(({ path, isNew, sure }): MarkedFile[] => {
    const mark = told.get(path)
    if (!sure && mark !== 'there') return []
    return [{ path, mark: !mark || (mark !== 'there' && (mark === 'new') !== isNew) ? 'not_looked_up' : mark }]
  })
}

export function filesLine(files: readonly MarkedFile[], read: FilesRead | undefined): string {
  const looked = read && files.some(file => file.mark !== 'not_looked_up')
  return [
    looked && `Looked up in ${repositoryName(read.repository)} at ${read.commit.slice(0, 7)}.`,
    files.some(file => file.mark === 'not_found') && 'Check the names that were not found, or write (new) after a file that this work adds.',
    files.some(file => file.mark === 'not_looked_up') && 'Legan looks names up when a chat that can read the code suggests the text.',
  ].filter(Boolean).join(' ')
}
