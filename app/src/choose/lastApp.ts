type Choice = { app: string; slug: string }
const BEFORE_ACCOUNTS = 'legan.choose.last'
const key = (account: string) => `legan.choose.last.${account}`

export function forgetLastApp(account: string): void {
  try {
    localStorage.removeItem(key(account))
  } catch {}
}

export function readLastApp(account: string): Choice | null {
  try {
    const last = JSON.parse(localStorage.getItem(key(account)) ?? 'null')
    return typeof last?.app === 'string' && typeof last.slug === 'string' ? last : null
  } catch {
    return null
  }
}

export function keepLastApp(account: string, choice: Choice): void {
  try {
    localStorage.setItem(key(account), JSON.stringify(choice))
    localStorage.removeItem(BEFORE_ACCOUNTS)
  } catch {}
}
