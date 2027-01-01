import { ToolRefused, type Db } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Asking } from './ask.ts'
import type { AskFile, AskFiles } from './askFiles.ts'
import { filesNamed } from './givenFiles.ts'
import type { Holding } from './keys.ts'
import type { ToSend } from './several.ts'

export type Along = { files: readonly AskFile[]; byName: readonly string[] }
export type NamesFiles = (held: Holding, messages: readonly ToSend[]) => Promise<ReadonlyMap<ToSend, Along>>
type Deps = { db: Db; runs: Pick<RunsHandle, 'chats' | 'search'>; askFiles: AskFiles; asking: Pick<Asking, 'wasAsked'> }

const ONLY_ASKED = 'Files go along only with a question or a review for another chat, so with the kind “ask” or “review”. Nothing was sent. Write what matters into the message.'
export const NO_YES_FOR_FILES = 'The person has to agree before you write to that chat, and files can’t go along with such a message. Nothing was sent to it. Write what matters into the message and send it without files.'

export function createFilesAlong({ db, runs: { chats, search }, askFiles, asking }: Deps): NamesFiles {
  async function wereAsked(held: Holding, along: ReadonlyMap<ToSend, Along>): Promise<boolean> {
    const reader = { workspace: held.workspace, person: held.person }
    for (const [{ chat, message, kind }, { files }] of along) {
      const name = chat.replace('@', '').toLowerCase()
      const [id] = (await db.tx(tx => search.named(tx, reader, [name]))).get(name) ?? []
      if (!id || (kind !== 'ask' && kind !== 'review') || !await asking.wasAsked(held, id, message, kind, files)) return false
    }
    return true
  }

  return async (held, messages) => {
    const withFiles = messages.filter(({ files }) => files?.length)
    if (!withFiles.length) return new Map()
    if (withFiles.some(({ chat, kind }) => !/^@?chat-/i.test(chat) || (kind !== 'ask' && kind !== 'review'))) throw new ToolRefused(ONLY_ASKED)
    const all = await chats.files(db, held.workspace, held.runId)
    const along = new Map(withFiles.map(one => {
      const named = filesNamed(one.files!, all, 'message')
      if ('refused' in named) throw new ToolRefused(`${named.refused} Nothing was sent.`)
      return [one, { files: named.files.map(({ fileId: id, path: name, document }) => ({ id, name, ...(document && { document }) })), byName: named.byName }] as const
    }))
    const checks = await Promise.allSettled([...along.values()].map(({ files }) => askFiles.check({ accountId: held.workspace, person: held.person, main: held.session }, files)))
    const failed = checks.find(check => check.status === 'rejected')
    if (failed && !await wereAsked(held, along)) throw failed.reason
    return along
  }
}
