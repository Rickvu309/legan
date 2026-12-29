import type { ApiError } from '../../lib/remote/index.ts'

type PairingCode = { expiresAt: string; commands: Record<string, string> }

export type Pairing = PairingCode & { until: number }

const CODE_LIFE = 600_000

export function watchPairing(
  page: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>,
  request: () => Promise<unknown>,
  setPairing: (pairing: Pairing | null) => void,
  setError: (error: ApiError | null) => void,
) {
  let live = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let gone: ReturnType<typeof setTimeout> | undefined
  let due = true
  const ask = () => {
    if (!due || page.visibilityState !== 'visible') return
    due = false
    void request().then(got, (failure: ApiError) => { if (live) setError(failure) })
  }
  const got = (fields: unknown) => {
    if (!live) return
    const next: PairingCode = fields as PairingCode
    const left = Date.parse(next.expiresAt) - Date.now()
    const life = left > 0 && left <= CODE_LIFE ? left : CODE_LIFE
    setPairing({ ...next, until: Date.now() + life })
    setError(null)
    timer = setTimeout(() => { due = true; ask() }, life)
    clearTimeout(gone)
    gone = setTimeout(() => setPairing(null), CODE_LIFE)
  }
  ask()
  page.addEventListener('visibilitychange', ask)
  return () => { live = false; clearTimeout(timer); clearTimeout(gone); page.removeEventListener('visibilitychange', ask) }
}
