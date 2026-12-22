import { limits } from '@airdesign/doom'
import { createCanvas, loadImage } from '@napi-rs/canvas'

export type Decoded = { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

export async function decodePicture(bytes: Uint8Array, size: { readonly w: number; readonly h: number } | undefined): Promise<Decoded | undefined> {
  try {
    const image = await loadImage(bytes)
    const asked = size ?? { w: image.width, h: image.height }
    const shrink = Math.min(1, Math.sqrt(limits.pixels / (asked.w * asked.h)))
    const width = Math.max(1, Math.floor(asked.w * shrink))
    const height = Math.max(1, Math.floor(asked.h * shrink))
    const context = createCanvas(width, height).getContext('2d')
    context.drawImage(image, 0, 0, width, height)
    return { width, height, rgba: new Uint8Array(context.getImageData(0, 0, width, height).data) }
  } catch {
    return undefined
  }
}
