import type { AccountId, FileId, Tx } from '../../platform/index.ts'
import type { RunFile } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { quoted } from './names.ts'

type Records = Pick<WorkspaceHandle, 'get' | 'closedDocuments'>
export type Named = { files: RunFile[]; byName: string[]; said: ReadonlyMap<FileId, string> }

const SHOWN = 10
const listed = (some: readonly RunFile[]) => some.map(({ path }) => quoted(path)).join(', ')
const newestOf = (files: readonly RunFile[]): RunFile[] => [...new Map(files.map(file => [file.path, file])).values()]

export async function filesNamed(names: readonly string[], all: readonly RunFile[], into: 'task' | 'message', stillOpen: (files: readonly RunFile[]) => Promise<readonly RunFile[]>): Promise<Named | { refused: string }> {
  const files = new Map<string, RunFile>()
  const byName: string[] = []
  const said = new Map<FileId, string>()
  for (const name of names) {
    const wanted = name.replace(/^\.\//, '')
    const matches = [newestOf(all.filter(({ path }) => path === wanted)), newestOf(all.filter(({ path }) => path.split('/').at(-1) === wanted)), all.filter(({ fileId }) => fileId === wanted)]
    const fitting = matches.find(some => some.length > 0) ?? []
    const found = fitting.length > 1 ? await stillOpen(fitting) : fitting
    if (found.length > 1) return { refused: `${quoted(name)} fits ${found.length} files. Name one of them: ${listed(found.slice(0, SHOWN))}.` }
    if (!found[0]) {
      const open = newestOf(await stillOpen(all))
      return { refused: `This chat has no file named ${quoted(name)} that Legan can give away. ${open.length ? `It has ${listed(open.slice(-SHOWN))}.` : 'It has none.'} You can also write what matters into the ${into}.` }
    }
    const { fileId, path } = found[0]
    if ((files.get(path)?.fileId ?? fileId) !== fileId) return { refused: `${quoted(name)} is another version of a file in this list. Name each file once.` }
    files.set(path, found[0])
    said.set(fileId, name)
    if (fileId !== wanted && !byName.includes(path)) byName.push(path)
  }
  return { files: [...files.values()], byName, said }
}

export async function openFiles<Given extends { document?: string }>(records: Records, accountId: AccountId, files: readonly Given[], options: { tx?: Tx } = {}): Promise<Given[]> {
  const from = [...new Set(files.flatMap(file => file.document ?? []))]
  const closed = new Set((await records.closedDocuments(accountId, from, options)).keys())
  for (const id of from) if (!(await records.get(accountId, 'documents', id, options))?.data) closed.add(id)
  return files.filter(file => !file.document || !closed.has(file.document))
}
