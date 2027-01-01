import type { AccountId, FileId, Tx } from '../../platform/index.ts'
import type { RunFile } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { quoted } from './names.ts'

type Records = Pick<WorkspaceHandle, 'get' | 'closedDocuments'>
export type Named = { files: RunFile[]; byName: string[] }

const SHOWN = 10
const listed = (some: readonly RunFile[]) => some.map(({ path }) => quoted(path)).join(', ')

export function filesNamed(names: readonly string[], all: readonly RunFile[], into: 'task' | 'message'): Named | { refused: string } {
  const files = new Map<FileId, RunFile>()
  const byName: string[] = []
  for (const name of names) {
    const wanted = name.replace(/^\.\//, '')
    const exact = all.filter(file => file.path === wanted || file.fileId === wanted)
    const found = exact.length ? exact.slice(-1) : [...new Map(all.filter(({ path }) => path.split('/').at(-1) === wanted).map(file => [file.path, file])).values()]
    if (found.length > 1) return { refused: `${quoted(name)} fits ${found.length} files. Name one of them: ${listed(found.slice(0, SHOWN))}.` }
    if (!found[0]) return { refused: `This chat has no file named ${quoted(name)} that Legan can give away. ${all.length ? `It has ${listed(all.slice(-SHOWN))}.` : 'It has none.'} You can also write what matters into the ${into}.` }
    files.set(found[0].fileId, found[0])
    if (found[0].fileId !== wanted) byName.push(found[0].path)
  }
  return { files: [...files.values()], byName }
}

export async function openFiles<Given extends { document?: string }>(records: Records, accountId: AccountId, files: readonly Given[], options: { tx?: Tx } = {}): Promise<Given[]> {
  const from = [...new Set(files.flatMap(file => file.document ?? []))]
  const closed = new Set((await records.closedDocuments(accountId, from, options)).keys())
  for (const id of from) if (!(await records.get(accountId, 'documents', id, options))?.data) closed.add(id)
  return files.filter(file => !file.document || !closed.has(file.document))
}
