import type { MaxPictureBytes } from '../../../../../shared/index.ts'
import { pictureData } from './pictureData.ts'

export { turnedJpeg } from './pictureData.ts'

export type ReadyPicture = { file: File; width: number; height: number }

export class PictureRefused extends Error {}

const MOST_BYTES: MaxPictureBytes = 10_000_000
const tooLarge = () => new PictureRefused('This picture is larger than 10 MB. Add a smaller one.')
const NAMED = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic|heif|tiff?)$/i

export const looksLikePicture = ({ type, name }: Pick<File, 'type' | 'name'>): boolean => (type ? type.startsWith('image/') : NAMED.test(name))

export function kindOf(bytes: Uint8Array): 'png' | 'jpg' | 'gif' | null {
  const starts = (...head: number[]) => head.every((byte, at) => bytes[at] === byte)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png'
  if (starts(0xff, 0xd8, 0xff)) return 'jpg'
  return starts(0x47, 0x49, 0x46, 0x38) ? 'gif' : null
}

const unreadable = () => new PictureRefused('This file can’t be read as a picture. Add a PNG, JPEG, GIF or WebP.')

async function redrawn(image: ImageBitmap, type: 'image/png' | 'image/jpeg', name: string): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const pen = canvas.getContext('2d')
  if (!pen) throw unreadable()
  pen.drawImage(image, 0, 0)
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, type, 0.92))
  if (!blob) throw unreadable()
  return new File([blob], name.replace(/\.[^.]*$/, '') + (type === 'image/png' ? '.png' : '.jpg'), { type })
}

export async function readyPicture(source: File): Promise<ReadyPicture> {
  if (source.type === 'image/svg+xml' || /\.svg$/i.test(source.name)) throw new PictureRefused('An SVG picture can’t be added. Save it as a PNG, then add that.')
  const kind = kindOf(new Uint8Array(await source.slice(0, 4).arrayBuffer()))
  const image = await createImageBitmap(source).catch(() => { throw unreadable() })
  try {
    const { width, height } = image
    let prepared
    if (kind) {
      const bytes = new Uint8Array(await source.arrayBuffer())
      try {
        prepared = pictureData[kind](bytes)
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
      }
    }
    const file = prepared && !prepared.rotate
      ? new File([prepared.data], source.name, { type: source.type })
      : await redrawn(image, kind === 'jpg' ? 'image/jpeg' : 'image/png', source.name)
    if (file.size > MOST_BYTES) throw tooLarge()
    return { file, width, height }
  } finally {
    image.close()
  }
}
