import { ToolRefused, type AccountId, type FileId, type Platform, type Tx } from '../../platform/index.ts'
import type { FilesHandle, TextLine } from '../files/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { openFiles } from './givenFiles.ts'
import { FILE_CHARS, FILES_AT_ONCE } from './limits.ts'
import { quoted } from './names.ts'

export type AskFile = { id: FileId; name: string; document?: string; kept?: true }
export type NamedFile = AskFile & { said?: string }
export type Look = { open: NamedFile[]; closed: NamedFile[]; marked: ReadonlySet<FileId>; outside: boolean }
export type AskFiles = ReturnType<typeof createAskFiles>

type Deps = { platform: Pick<Platform, 'db'>; files: Pick<FilesHandle, 'origins' | 'openIn' | 'text' | 'readLimitMs'>; records: Pick<WorkspaceHandle, 'get' | 'closedDocuments' | 'list' | 'isOutside'>; runs: { chats: Pick<RunsHandle['chats'], 'madeIn'> } }
type Asker = { accountId: AccountId; person: AccountId; main: string }

const NOTHING: Look = { open: [], closed: [], marked: new Set(), outside: false }
const INSTEAD = 'Write what matters from it into your message, or save that as a text file and name this file.'
const no = (why: string, instead = INSTEAD) => new ToolRefused(`${why} Nothing was sent. ${instead}`)
const count = (chars: number): string => chars.toLocaleString('en-US')

export const closedFile = (files: readonly NamedFile[]): string => `${files.map(({ said }) => (said ? quoted(said) : 'A file from an earlier round')).join(', ')} ${files.length === 1 ? 'was' : 'were'} deleted or ${files.length === 1 ? 'is' : 'are'} private now.`

function lineOf({ text, page, slide, sheet, row }: TextLine): string {
  const where = page ? `page ${page}` : slide ? `slide ${slide}` : sheet ? `${sheet}, row ${row ?? ''}`.trim() : null
  return where ? `[${where}] ${text}` : text
}

export function checkSizes(files: readonly AskFile[], texts: ReadonlyMap<FileId, string>): void {
  if (files.length > FILES_AT_ONCE) throw no(`This would be ${files.length} files with those of the earlier rounds, and the limit is ${FILES_AT_ONCE}.`, 'Put texts that belong together into one file, under a name that you sent before.')
  const sizes = files.map(({ id, name }) => ({ name, chars: texts.get(id)?.length ?? 0 }))
  const all = sizes.reduce((sum, { chars }) => sum + chars, 0)
  if (all <= FILE_CHARS) return
  const [largest] = sizes.toSorted((a, b) => b.chars - a.chars)
  throw no(files.length === 1
    ? `${quoted(largest!.name)} holds ${count(all)} characters of text, and the limit for one message is ${count(FILE_CHARS)}.`
    : `The ${files.length} files hold ${count(all)} characters of text, and the limit for one message is ${count(FILE_CHARS)}. The largest is ${quoted(largest!.name)} with ${count(largest!.chars)}.`, 'Save the parts that matter as a smaller file and name that one.')
}

export function createAskFiles({ platform: { db }, files, records, runs: { chats } }: Deps) {
  async function look(tx: Tx, { accountId, person, main }: Asker, asked: readonly NamedFile[]): Promise<Look> {
    if (!asked.length) return NOTHING
    const ids = asked.map(({ id }) => id)
    const there = new Map((await files.origins(accountId, ids, { tx })).map(file => [file.id, file]))
    const allowed = new Set([...await files.openIn(tx, { workspace: accountId, person }, ids), ...await chats.madeIn(tx, accountId, person, main, ids)])
    const open = (await openFiles(records, accountId, asked, { tx })).filter(({ id }) => there.has(id) && allowed.has(id))
    const pages = [...new Set(open.flatMap(({ document }) => document ?? []))]
    const outsidePages = new Set((pages.length ? await records.list(accountId, 'documents', { ids: pages, fields: ['outside', 'source'], tx }) : []).flatMap(({ id, data }) => (data && records.isOutside(data) ? [id] : [])))
    const marked = new Set(open.flatMap(({ id, document }) => (there.get(id)!.outside || (document && outsidePages.has(document)) ? [id] : [])))
    return { open, closed: asked.filter(file => !open.includes(file)), marked, outside: marked.size > 0 }
  }

  async function textOf(accountId: AccountId, file: NamedFile, until: AbortSignal): Promise<string> {
    const found = await files.text(accountId, file.id, { until })
    const its = quoted(file.name)
    if (!found) throw no(closedFile([file]), 'Go on without it.')
    const { status, lines, truncated, damaged } = found
    if (status === 'waiting' || status === 'unread') throw no(`Legan hasn’t read ${its} yet.`, `Send it again in a moment. If that doesn’t help, write what matters from it into your message.`)
    if (status === 'unsupported') throw no(`Legan can’t get text out of ${its}, such as from a picture or a video.`)
    if (status === 'failed' || damaged) throw no(`${its} is broken, or Legan can’t read all of it.`)
    if (truncated) throw no(`${its} is too long for Legan to read all of it.`)
    const text = lines.map(lineOf).join('\n')
    if (status === 'none' || !text.trim()) throw no(`${its} holds no text that Legan can read.`)
    return text
  }

  async function texts(accountId: AccountId, asked: readonly NamedFile[]): Promise<ReadonlyMap<FileId, string>> {
    const until = AbortSignal.timeout(files.readLimitMs())
    return new Map(await Promise.all(asked.map(async file => [file.id, await textOf(accountId, file, until)] as const)))
  }

  return {
    look, texts,
    seen: (asker: Asker, asked: readonly NamedFile[]): Promise<Look> => (asked.length ? db.tx(tx => look(tx, asker, asked)) : Promise.resolve(NOTHING)),
    async check(asker: Asker, asked: readonly NamedFile[]): Promise<void> {
      const { closed } = await db.tx(tx => look(tx, asker, asked))
      if (closed.length) throw no(closedFile(closed), 'Go on without it.')
      checkSizes(asked, await texts(asker.accountId, asked))
    },
  }
}
