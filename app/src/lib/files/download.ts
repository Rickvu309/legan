import { api } from '../remote/index.ts'
import { besideOthers } from '../rights/rights.ts'

type Asked = { fileId: string; href: string }
type Hands = { save: (href: string) => void; missing: () => void }

const KEEP_MS = 30_000

export async function startDownload({ fileId, href }: Asked, { save, missing }: Hands, isBeside = besideOthers(), read = (id: string): Promise<Blob> => api().files.read(id)): Promise<void> {
  if (!isBeside) return save(href)
  let blob: Blob
  try {
    blob = await read(fileId)
  } catch (error) {
    return (error as { status?: number } | null)?.status === 404 ? missing() : save(href)
  }
  const url = URL.createObjectURL(blob)
  save(url)
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS)
}
