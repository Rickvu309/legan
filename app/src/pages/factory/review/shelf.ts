import { api, remote } from '../../../lib/remote/index.ts'

const isHere = (id: string): boolean => /^(?:data:image|blob:)/.test(id)

async function decoded(id: string): Promise<string> {
  if (!isHere(id) && !remote()) throw new Error('This picture is not here.')
  const url = isHere(id) ? id : URL.createObjectURL(await api().files.read(id))
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch (error) {
    if (url !== id) URL.revokeObjectURL(url)
    throw error
  }
  return url
}

export type Shelf = { load: (id: string) => Promise<string>; clear: () => void }

export function shelf(): Shelf {
  const held = new Map<string, Promise<string>>()
  return {
    load(id) {
      const known = held.get(id)
      if (known) return known
      const made = decoded(id)
      held.set(id, made)
      made.catch(() => { if (held.get(id) === made) held.delete(id) })
      return made
    },
    clear() {
      for (const [id, made] of held) if (!isHere(id)) made.then(url => URL.revokeObjectURL(url), () => {})
      held.clear()
    },
  }
}
