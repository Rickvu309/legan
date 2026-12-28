export type RefusedChange = { op: 'put' | 'patch' | 'delete'; collection: string; id: string; data?: Record<string, unknown> | null }

export type RefusingClient = { onRefused(fn: (change: RefusedChange, reason?: string) => void): () => void }

export type Naming = (collection: string, id: string) => string | null

export function tellNotSaved(client: RefusingClient, _nameOf: Naming, _say: (text: string) => void): () => void {
  return client.onRefused(() => {})
}
