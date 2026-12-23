const KEY = 'legan.choose.last'

export function readLastApp(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function keepLastApp(app: string): void {
  try {
    localStorage.setItem(KEY, app)
  } catch {}
}
