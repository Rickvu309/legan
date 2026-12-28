export type ReadyPicture = { file: File; width: number; height: number }

export class PictureRefused extends Error {}

const MOST_BYTES = 10_000_000
const HEAD_BYTES = 262_144
const NAMED = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic|heif|tiff?)$/i

export const looksLikePicture = ({ type, name }: Pick<File, 'type' | 'name'>): boolean => (type ? type.startsWith('image/') : NAMED.test(name))

export function kindOf(bytes: Uint8Array): 'png' | 'jpg' | 'gif' | null {
  const starts = (...head: number[]) => head.every((byte, at) => bytes[at] === byte)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png'
  if (starts(0xff, 0xd8, 0xff)) return 'jpg'
  return starts(0x47, 0x49, 0x46, 0x38) ? 'gif' : null
}

export function turnedJpeg(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  try {
    for (let at = 2; view.getUint8(at) === 0xff; at += 2 + view.getUint16(at + 2)) {
      if (view.getUint8(at + 1) !== 0xe1 || view.getUint32(at + 4) !== 0x45786966) continue
      const base = at + 10
      const little = view.getUint16(base) === 0x4949
      const table = base + view.getUint32(base + 4, little)
      for (let left = view.getUint16(table, little), entry = table + 2; left > 0; left--, entry += 12) {
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) > 1
      }
      return false
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  return false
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
  const head = new Uint8Array(await source.slice(0, HEAD_BYTES).arrayBuffer())
  const kind = kindOf(head)
  const image = await createImageBitmap(source).catch(() => { throw unreadable() })
  try {
    const { width, height } = image
    const file = !kind ? await redrawn(image, 'image/png', source.name) : kind === 'jpg' && turnedJpeg(head) ? await redrawn(image, 'image/jpeg', source.name) : source
    if (file.size > MOST_BYTES) throw new PictureRefused('This picture is larger than 10 MB. Add a smaller one.')
    return { file, width, height }
  } finally {
    image.close()
  }
}
