import type { AccountId } from '../../platform/index.ts'
import { notOpened } from './agent.ts'
import { ConvertError, readReport, writeReports, type ConvertTurn } from './convert.ts'
import { BUSY, LOST } from './files.ts'
import type { Dropped, ReadBody } from './markdown.ts'
import type { Block, DocumentBody } from './model.ts'
import { heldPictures, holdPictures, saidPictures } from './pictureWords.ts'

export type ReadText = { ok: true; body: Block[]; dropped: readonly Dropped[]; lost: readonly string[] } | { ok: false; problems: string[] }

export async function readBack(markdown: string, previous: DocumentBody, readIn: (markdown: string, held: DocumentBody) => ReadBody | Promise<ReadBody>): Promise<ReadText> {
  const { held, back } = holdPictures(previous)
  const asked = heldPictures(markdown, held)
  if (asked.problems.length) return { ok: false, problems: asked.problems }
  const read = await readIn(asked.markdown, held)
  if (!read.ok) return { ok: false, problems: read.problems.map(item => item.message) }
  const known = new Map(previous.map(block => [block.id, block]))
  const startsAnew = (block: Block) => {
    const before = known.get(block.id)
    return block.type === 'ol' && before?.type === 'ol' && block.start !== before.start
  }
  return { ok: true, body: read.value.map(block => (startsAnew(block) && !block.id ? block : known.get(block.id) ?? back(block))), dropped: read.dropped ?? [], lost: read.lost ?? [] }
}

export async function blocksIn(markdown: string, previous: DocumentBody, turn: ConvertTurn, charts = false): Promise<ReadText> {
  try {
    return await readBack(markdown, previous, (text, held) => readReport(text, held, null, turn, charts))
  } catch (error) {
    if (error instanceof ConvertError && (error.reason === BUSY || error.reason === LOST)) return { ok: false, problems: ['Legan could not read the text just now. Try again.'] }
    if (error instanceof ConvertError) return { ok: false, problems: ['The text is too long or too complex to read. Make it shorter or simpler.'] }
    throw error
  }
}

export const markdownOf = async (accountId: AccountId, bodies: readonly DocumentBody[]): Promise<string[]> =>
  (await writeReports(bodies.map(body => holdPictures(body).held), { line: 'starts', account: accountId }).catch((error: unknown) => { throw notOpened(error) })).map(saidPictures)
