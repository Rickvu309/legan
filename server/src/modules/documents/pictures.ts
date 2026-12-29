import { addAbortSignal, type Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { HttpError, parseId, type AccountId, type FileId, type Tx } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { KEPT_PICTURES_MS, LIMITS, PICTURE_LIMITS } from './limits.ts'
import type { Block, DocumentBody } from './model.ts'
import { measure, type Measured, type Unmeasured } from './pictureSize.ts'
import { pixels } from './schemas.ts'
import type { VersionContent } from './versions.ts'

type Picture = Extract<Block, { type: 'picture' }>

export type DrawnPicture = Picture & { image?: { type: Measured['type']; bytes: Uint8Array }; left?: 'missing' | 'damaged' | 'limit' }

type Drawing = Pick<DrawnPicture, 'left'> & Partial<Pick<DrawnPicture, 'width' | 'height' | 'image'>>

export const LEFT = 'left'

export class PicturesNotRead extends Error {
  constructor(cause: unknown) {
    super('The file store did not send the pictures.', { cause })
    this.name = 'PicturesNotRead'
  }
}

export type Pictures = {
  settle(accountId: AccountId, next: VersionContent, had: VersionContent): Promise<{ content: VersionContent; outside: boolean }>
  outside(accountId: AccountId, content: VersionContent): Promise<boolean>
  draw(accountId: AccountId, body: DocumentBody, turn?: AbortSignal): Promise<DocumentBody>
}

const HEAD_MOST = 4_000_000
const REMEMBERED = 5_000

const unknown = () => new HttpError(400, 'picture_unknown', 'A picture in this text can’t be opened. Remove it, or add it again from your device.')
const wrongType = () => new HttpError(400, 'picture_type', 'A picture in this text is not a PNG, JPEG or GIF. Remove it, or add it again as one of these.')
const tooLarge = () => new HttpError(400, 'picture_large', `A picture in this text is too large. It can be up to ${LIMITS.pictureSide.toLocaleString('en-US')} pixels wide and ${LIMITS.pictureSide.toLocaleString('en-US')} pixels tall. Remove it, or add a smaller one.`)
const unread = () => new HttpError(400, 'picture_unread', 'A picture in this text can’t be read. Remove it, or add it again from your device.')
const refusal = (size: Unmeasured) => (size === null ? wrongType() : size === 'large' ? tooLarge() : unread())

const isPicture = (block: Block): block is Picture => block.type === 'picture'
const picturesIn = (content: VersionContent): Picture[] => ('body' in content ? content.body.filter(isPicture) : [])

export async function checkPictures(tx: Tx, files: FilesHandle, reader: Reader, next: VersionContent, had: VersionContent) {
  const kept = new Set(picturesIn(had).map(block => block.file))
  const added = new Set<FileId>()
  for (const { file } of picturesIn(next)) {
    if (kept.has(file)) continue
    const id = parseId('file', file)
    if (!id) throw unknown()
    added.add(id)
  }
  if (added.size && (await files.openIn(tx, reader, [...added])).size !== added.size) throw unknown()
}

async function headOf(stream: Readable): Promise<Measured | Unmeasured> {
  let head: Buffer = Buffer.alloc(0)
  let read = 0
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      head = Buffer.concat([head, chunk])
      if (head.length < read * 2 && head.length < HEAD_MOST) continue
      read = head.length
      const found = measure(head)
      if (found !== 'more') return found
      if (head.length >= HEAD_MOST) return found
    }
    return measure(head)
  } finally {
    stream.destroy()
  }
}

export function createPictures(stored: Pick<FilesHandle, 'origins' | 'open' | 'readLimitMs' | 'isGone'>): Pictures {
  const sizes = new Map<string, Measured | Unmeasured>()

  const originsOf = async (accountId: AccountId, pictures: readonly Picture[]): Promise<Map<string, boolean>> => {
    const ids = new Set(pictures.flatMap(picture => parseId('file', picture.file) ?? []))
    if (!ids.size) return new Map()
    return new Map((await stored.origins(accountId, [...ids])).map(file => [file.id, file.outside !== false]))
  }

  async function inTime<T>(work: (signal: AbortSignal) => Promise<T>, ms = stored.readLimitMs(), turn?: AbortSignal): Promise<T> {
    const late = Promise.withResolvers<never>()
    const reading = new AbortController()
    const end = (why: string) => {
      const error = new PicturesNotRead(why)
      late.reject(error)
      reading.abort(error)
    }
    const left = () => end(LEFT)
    const timer = setTimeout(end, ms, 'too late')
    turn?.addEventListener('abort', left, { once: true })
    if (turn?.aborted) left()
    try {
      return await Promise.race([work(reading.signal), late.promise])
    } finally {
      clearTimeout(timer)
      turn?.removeEventListener('abort', left)
    }
  }

  const opening = async (accountId: AccountId, id: FileId, signal: AbortSignal): ReturnType<FilesHandle['open']> => {
    signal.throwIfAborted()
    const opened = await stored.open(accountId, id)
    if (signal.aborted) opened?.stream.destroy()
    signal.throwIfAborted()
    if (opened) addAbortSignal(signal, opened.stream)
    return opened
  }

  const sizeOf = async (accountId: AccountId, id: FileId, signal: AbortSignal): Promise<Measured | Unmeasured> => {
    const known = sizes.get(id)
    if (known !== undefined) return known
    const opened = await opening(accountId, id, signal)
    if (!opened) return 'broken'
    const size = await headOf(opened.stream).catch((error: unknown) => {
      if (stored.isGone(error)) return 'gone' as const
      throw new PicturesNotRead(error)
    })
    if (size === 'gone') return 'broken'
    if (sizes.size >= REMEMBERED) sizes.clear()
    sizes.set(id, size)
    return size
  }

  return {
    async settle(accountId, next, had) {
      const pictures = picturesIn(next)
      if (!pictures.length || !('body' in next)) return { content: next, outside: false }
      const origins = await originsOf(accountId, pictures)
      const settled = new Map(picturesIn(had).map(({ file, width, height }) => [file, { width: pixels.parse(width), height: pixels.parse(height) }]))
      const files = new Set(pictures.map(({ file }) => file))
      const [added, kept] = [[...files].filter(file => !settled.has(file)), [...files].filter(file => settled.has(file))]
      const measured = async (file: string, signal: AbortSignal) => {
        const id = parseId('file', file)
        if (!id || !origins.has(id)) throw unknown()
        const size = await sizeOf(accountId, id, signal)
        if (typeof size === 'string' || !size) throw refusal(size)
        settled.set(file, size)
      }
      await inTime(async signal => {
        for (const file of added) await measured(file, signal)
      })
      await inTime(async signal => {
        for (const file of kept) await measured(file, signal).catch(() => undefined)
      }, KEPT_PICTURES_MS).catch(() => undefined)
      const body = next.body.map((block): Block => {
        const size = isPicture(block) ? settled.get(block.file) : undefined
        return size ? { ...block, width: size.width, height: size.height } as Picture : block
      })
      return { content: { body }, outside: [...origins.values()].includes(true) }
    },

    async outside(accountId, content) {
      return [...(await originsOf(accountId, picturesIn(content))).values()].includes(true)
    },

    draw: (accountId, body, turn) => inTime(async signal => {
      const read = new Map<string, Drawing>()
      let count = 0
      let bytes = 0
      const drawingOf = async (file: string): Promise<Drawing> => {
        const id = parseId('file', file)
        const opened = id && (await opening(accountId, id, signal))
        if (!opened) return { left: 'missing' }
        if (count >= PICTURE_LIMITS.count || bytes + opened.meta.size > PICTURE_LIMITS.bytes) {
          opened.stream.destroy()
          return { left: 'limit' }
        }
        const image = await buffer(opened.stream).catch((error: unknown) => {
          if (stored.isGone(error)) return null
          throw new PicturesNotRead(error)
        })
        if (!image) return { left: 'missing' }
        const size = measure(image)
        if (!size || typeof size === 'string') return { left: 'damaged' }
        bytes += image.length
        return { width: size.width, height: size.height, image: { type: size.type, bytes: new Uint8Array(image) } }
      }
      const drawn: DocumentBody = []
      for (const block of body) {
        if (!isPicture(block)) {
          drawn.push(block)
          continue
        }
        const known = read.get(block.file) ?? (await drawingOf(block.file))
        read.set(block.file, known)
        const isDrawn = known.image && count < PICTURE_LIMITS.count
        if (isDrawn) count++
        const picture: DrawnPicture = { ...block, ...(known.image && !isDrawn ? { left: 'limit' } : known) }
        drawn.push(picture)
      }
      return drawn
    }, undefined, turn),
  }
}
