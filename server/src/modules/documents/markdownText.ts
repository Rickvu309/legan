import type { AccountId } from '../../platform/index.ts'
import { notOpened } from './agent.ts'
import { ConvertError, readReport, writeReports, type ConvertTurn } from './convert.ts'
import { BUSY, LOST } from './files.ts'
import type { Block, DocumentBody } from './model.ts'
import { heldPictures, holdPictures, saidPictures } from './pictureWords.ts'

export type ReadText = { ok: true; body: Block[] } | { ok: false; problems: string[] }

export async function blocksIn(markdown: string, previous: DocumentBody, turn: ConvertTurn, charts = false): Promise<ReadText> {
  const { held, back } = holdPictures(previous)
  const asked = heldPictures(markdown, held)
  if (asked.problems.length) return { ok: false, problems: asked.problems }
  try {
    const read = await readReport(asked.markdown, held, null, turn, charts)
    if (!read.ok) return { ok: false, problems: read.problems.map(item => item.message) }
    const known = new Map(previous.map(block => [block.id, block]))
    const startsAnew = (block: Block, at: number) => {
      const before = known.get(block.id)
      return block.type === 'ol' && before?.type === 'ol' && read.value[at - 1]?.type !== 'ol' && block.start !== before.start
    }
    return { ok: true, body: read.value.map((block, at) => (startsAnew(block, at) ? block : known.get(block.id) ?? back(block))) }
  } catch (error) {
    if (error instanceof ConvertError && (error.reason === BUSY || error.reason === LOST)) return { ok: false, problems: ['Legan could not read the text just now. Try again.'] }
    if (error instanceof ConvertError) return { ok: false, problems: ['The text is too long or too complex to read. Make it shorter or simpler.'] }
    throw error
  }
}

export const markdownOf = async (accountId: AccountId, bodies: readonly DocumentBody[]): Promise<string[]> =>
  (await writeReports(bodies.map(body => holdPictures(body).held), { line: 'starts', account: accountId }).catch((error: unknown) => { throw notOpened(error) })).map(saidPictures)
