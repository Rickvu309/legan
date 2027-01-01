import { ToolRefused, type Db } from '../../platform/index.ts'
import type { RunFile, RunsHandle } from '../runs/index.ts'
import type { Asking } from './ask.ts'
import type { AskFile, AskFiles, NamedFile } from './askFiles.ts'
import { messagePart, type Made } from './calls.ts'
import { filesNamed } from './givenFiles.ts'
import type { Holding } from './keys.ts'
import type { ToSend } from './several.ts'

export type Along = { files: readonly NamedFile[]; byName: readonly string[]; made?: Made }
export type NamesFiles = (held: Holding, messages: readonly ToSend[]) => Promise<ReadonlyMap<ToSend, Along>>
export type OpenFiles = (held: Holding, files: readonly RunFile[]) => Promise<readonly RunFile[]>
type Deps = { db: Db; runs: Pick<RunsHandle, 'chats' | 'search'>; askFiles: AskFiles; asking: Pick<Asking, 'allowed' | 'effective' | 'made' | 'wasAsked'> }

const ONLY_ASKED = 'Files go along only with a question or a review for another chat, so with the kind “ask” or “review”. Nothing was sent. Write what matters into the message.'

const asAskFile = ({ fileId: id, path: name, document }: RunFile): AskFile => ({ id, name, ...(document && { document }) })

export function createFilesAlong({ db, runs: { chats, search }, askFiles, asking }: Deps): { open: OpenFiles; files: NamesFiles } {
  const openTo: OpenFiles = async ({ workspace: accountId, person, session: main }, files) => {
    const open = new Set((await askFiles.seen({ accountId, person, main }, files.map(asAskFile))).open.map(({ id }) => id))
    return files.filter(({ fileId }) => open.has(fileId))
  }

  async function checkOne(held: Holding, { chat, message, kind }: ToSend, files: readonly NamedFile[]): Promise<void> {
    const reader = { workspace: held.workspace, person: held.person }
    const name = chat.replace('@', '').toLowerCase()
    const [id] = (await db.tx(tx => search.named(tx, reader, [name]))).get(name) ?? []
    const isOfReview = kind === 'review' && !!id
    try {
      await askFiles.check({ accountId: held.workspace, person: held.person, main: held.session }, isOfReview ? await asking.effective(held, id, kind, files) : files)
    } catch (error) {
      if (!id || (kind !== 'ask' && kind !== 'review') || !await asking.wasAsked(held, id, message, kind, files)) throw error
    }
  }

  return { open: openTo, files: async (held, messages) => {
    const withFiles = messages.filter(({ files }) => files?.length)
    if (!withFiles.length) return new Map()
    if (withFiles.some(({ chat, kind }) => !/^@?chat-/i.test(chat) || (kind !== 'ask' && kind !== 'review'))) throw new ToolRefused(ONLY_ASKED)
    await db.tx(tx => asking.allowed(tx, held))
    const along = new Map<ToSend, Along>()
    await Promise.all(withFiles.map(async one => {
      const made = await asking.made(messagePart(held, one))
      if (made) along.set(one, { files: [], byName: [], made })
    }))
    const fresh = withFiles.filter(one => !along.has(one))
    if (!fresh.length) return along
    const all = await chats.files(db, held.workspace, held.runId)
    for (const one of fresh) {
      const named = await filesNamed(one.files!, all, 'message', files => openTo(held, files))
      if ('refused' in named) throw new ToolRefused(`${named.refused} Nothing was sent.`)
      along.set(one, { files: named.files.map(file => ({ ...asAskFile(file), said: named.said.get(file.fileId)! })), byName: named.byName })
    }
    const checks = await Promise.allSettled(fresh.map(one => checkOne(held, one, along.get(one)!.files)))
    const failed = checks.find(check => check.status === 'rejected')
    if (failed) throw failed.reason
    return along
  } }
}
