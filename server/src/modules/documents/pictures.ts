import type { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { HttpError, parseId, type AccountId, type FileId } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { LIMITS, PICTURE_LIMITS } from './limits.ts'
import type { Block, DocumentBody } from './model.ts'
import { measure, type Measured, type Unmeasured } from './pictureSize.ts'
import type { VersionContent } from './versions.ts'

type Picture = Extract<Block, { type: 'picture' }>

export type DrawnPicture = Picture & { image?: { type: Measured['type']; bytes: Uint8Array }; left?: 'missing' | 'damaged' | 'limit' }

export type Pictures = {
  settle(accountId: AccountId, next: VersionContent, had: VersionContent): Promise<{ content: VersionContent; outside: boolean }>
  outside(accountId: AccountId, content: VersionContent): Promise<boolean>
  draw(accountId: AccountId, body: DocumentBody): Promise<DocumentBody>
  read(accountId: AccountId, file: string): Promise<{ fileId: FileId; type: Measured['type']; size: number; sha256: string } | null>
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

export function createPictures(stored: Pick<FilesHandle, 'origins' | 'open' | 'meta'>): Pictures {
  const sizes = new Map<string, Measured | Unmeasured>()

  const originsOf = async (accountId: AccountId, pictures: readonly Picture[]): Promise<Map<string, boolean>> => {
    const ids = new Set(pictures.flatMap(picture => parseId('file', picture.file) ?? []))
    if (!ids.size) return new Map()
    return new Map((await stored.origins(accountId, [...ids])).map(file => [file.id, file.outside !== false]))
  }

  const sizeOf = async (accountId: AccountId, id: FileId): Promise<Measured | Unmeasured> => {
    const known = sizes.get(id)
    if (known !== undefined) return known
    const opened = await stored.open(accountId, id)
    if (!opened) return 'broken'
    const size = await headOf(opened.stream)
    if (sizes.size >= REMEMBERED) sizes.clear()
    sizes.set(id, size)
    return size
  }

  return {
    async settle(accountId, next, had) {
      const pictures = picturesIn(next)
      if (!pictures.length || !('body' in next)) return { content: next, outside: false }
      const origins = await originsOf(accountId, pictures)
      const kept = new Map(picturesIn(had).map(picture => [picture.file, picture]))
      const settled = new Map<string, Pick<Picture, 'width' | 'height'>>()
      for (const { file } of pictures) {
        if (settled.has(file)) continue
        const before = kept.get(file)
        const id = parseId('file', file)
        if (id && origins.has(id)) {
          const size = await sizeOf(accountId, id)
          if (typeof size === 'string' || !size) throw refusal(size)
          settled.set(file, size)
        } else if (before) settled.set(file, before)
        else throw unknown()
      }
      const body = next.body.map((block): Block => {
        const size = isPicture(block) ? settled.get(block.file) : undefined
        return size ? { ...block, width: size.width, height: size.height } as Picture : block
      })
      return { content: { body }, outside: [...origins.values()].includes(true) }
    },

    async outside(accountId, content) {
      return [...(await originsOf(accountId, picturesIn(content))).values()].includes(true)
    },

    async read(accountId, file) {
      const id = parseId('file', file)
      const meta = id && (await stored.meta(accountId, id))
      if (!meta) return null
      const size = await sizeOf(accountId, meta.id).catch(() => null)
      return size && typeof size !== 'string' ? { fileId: meta.id, type: size.type, size: meta.size, sha256: meta.sha256 } : null
    },

    async draw(accountId, body) {
      let count = 0
      let bytes = 0
      const drawn: DocumentBody = []
      for (const block of body) {
        if (!isPicture(block)) {
          drawn.push(block)
          continue
        }
        const leave = (left: DrawnPicture['left']) => drawn.push({ ...block, left } as DrawnPicture)
        const id = parseId('file', block.file)
        const opened = id && (await stored.open(accountId, id))
        if (!opened) {
          leave('missing')
          continue
        }
        if (count >= PICTURE_LIMITS.count || bytes + opened.meta.size > PICTURE_LIMITS.bytes) {
          opened.stream.destroy()
          leave('limit')
          continue
        }
        const image = await buffer(opened.stream).catch(() => null)
        const size = image && measure(image)
        if (!image || !size || typeof size === 'string') {
          leave(image ? 'damaged' : 'missing')
          continue
        }
        count++
        bytes += image.length
        const picture: DrawnPicture = { ...block, width: size.width, height: size.height, image: { type: size.type, bytes: new Uint8Array(image) } }
        drawn.push(picture)
      }
      return drawn
    },
  }
}
